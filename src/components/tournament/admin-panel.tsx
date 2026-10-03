'use client'

import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Textarea } from '@/components/ui/textarea'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Separator } from '@/components/ui/separator'
import { useToast } from '@/hooks/use-toast'
import {
  AlertTriangle,
  Calculator,
  Camera,
  Check,
  ImagePlus,
  Layers,
  Pencil,
  Plus,
  RefreshCcw,
  Save,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react'
import { placementPoint, type MatchWithResults } from '@/lib/tournament'
import { matchRoster } from '@/lib/roster'
import type { TournamentInfo } from '@/app/page'

interface DraftRow {
  rank: string
  teamName: string
  kills: string
}

interface AdminPanelProps {
  matches: MatchWithResults[]
  tournamentId: string
  tournaments: TournamentInfo[]
  tournamentName: string
  onSelectTournament: (id: string) => void
  onDataChanged: () => Promise<void> | void
}

const emptyRow = (rank: number): DraftRow => ({
  rank: String(rank),
  teamName: '',
  kills: '0',
})

export function AdminPanel({
  matches,
  tournamentId,
  tournaments,
  tournamentName,
  onSelectTournament,
  onDataChanged,
}: AdminPanelProps) {
  const { toast } = useToast()

  const nextMatchNumber =
    matches.length > 0 ? Math.max(...matches.map((m) => m.matchNumber)) + 1 : 1

  const [matchNumber, setMatchNumber] = useState<string>(String(nextMatchNumber))
  const [images, setImages] = useState<[string | null, string | null]>([null, null])
  const [rows, setRows] = useState<DraftRow[]>([])
  const [parsing, setParsing] = useState(false)
  const [saving, setSaving] = useState(false)

  // Daftar tim resmi (roster) seri aktif
  const [roster, setRoster] = useState<string[]>([])
  const [rosterDraft, setRosterDraft] = useState('')
  const [rosterLoading, setRosterLoading] = useState(false)
  const [savingRoster, setSavingRoster] = useState(false)
  const [confirmSaveOpen, setConfirmSaveOpen] = useState(false)

  // Kelola turnamen
  const [baseName, setBaseName] = useState('')
  const [seriesCount, setSeriesCount] = useState('4')
  const [manualNames, setManualNames] = useState('')
  const [creating, setCreating] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [renameValue, setRenameValue] = useState('')

  const file1Ref = useRef<HTMLInputElement>(null)
  const file2Ref = useRef<HTMLInputElement>(null)

  // ---------------- Muat roster saat seri berganti ----------------
  useEffect(() => {
    if (!tournamentId) {
      setRoster([])
      setRosterDraft('')
      return
    }
    let cancelled = false
    setRosterLoading(true)
    fetch(`/api/tournaments/${tournamentId}/teams`)
      .then((r) => r.json())
      .then((data) => {
        if (cancelled) return
        const teams: Array<{ name: string }> = data?.teams ?? []
        setRoster(teams.map((t) => t.name))
        setRosterDraft(teams.map((t) => t.name).join('\n'))
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setRosterLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [tournamentId])

  // ---------------- Validasi roster ----------------
  const flagFor = (name: string) => {
    if (roster.length === 0 || !name.trim()) return null
    return matchRoster(name, roster)
  }
  const unknownTeams = rows
    .filter((r) => flagFor(r.teamName)?.status === 'unknown')
    .map((r) => r.teamName.trim())
  const unknownCount = unknownTeams.length

  // ---------------- Image handling ----------------
  const readImage = (file: File): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.onerror = () => reject(new Error('Gagal membaca file'))
      reader.readAsDataURL(file)
    })

  const handleFile = async (slot: 0 | 1, file: File | undefined) => {
    if (!file) return
    if (!file.type.startsWith('image/')) {
      toast({
        title: 'File bukan gambar',
        description: 'Upload file screenshot dalam format PNG atau JPG.',
        variant: 'destructive',
      })
      return
    }
    if (file.size > 8 * 1024 * 1024) {
      toast({
        title: 'Ukuran gambar terlalu besar',
        description: 'Maksimal 8MB per screenshot.',
        variant: 'destructive',
      })
      return
    }
    try {
      const dataUrl = await readImage(file)
      setImages((prev) => {
        const next: [string | null, string | null] = [...prev]
        next[slot] = dataUrl
        return next
      })
    } catch {
      toast({
        title: 'Gagal membaca gambar',
        variant: 'destructive',
      })
    }
  }

  const clearImage = (slot: 0 | 1) => {
    setImages((prev) => {
      const next: [string | null, string | null] = [...prev]
      next[slot] = null
      return next
    })
    if (slot === 0 && file1Ref.current) file1Ref.current.value = ''
    if (slot === 1 && file2Ref.current) file2Ref.current.value = ''
  }

  // ---------------- AI parsing ----------------
  const parseWithAI = async () => {
    const active = images.filter(Boolean) as string[]
    if (active.length === 0) {
      toast({
        title: 'Belum ada screenshot',
        description: 'Upload minimal 1 screenshot papan skor terlebih dahulu.',
        variant: 'destructive',
      })
      return
    }
    setParsing(true)
    try {
      const res = await fetch('/api/parse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ images: active, roster }),
      })
      if (res.status === 401) {
        throw new Error('Sesi admin habis. Muat ulang halaman lalu login kembali.')
      }
      const data = await res.json()
      if (!res.ok) {
        throw new Error(data?.error || 'Gagal memproses screenshot.')
      }
      const results = (data.results as Array<{ rank: number; teamName: string; kills: number }>).map(
        (r) => ({
          rank: String(r.rank),
          teamName: r.teamName,
          kills: String(r.kills),
        })
      )
      setRows(results)
      const foreign = Number(data?.unknownCount ?? 0)
      toast({
        title: 'AI selesai membaca papan skor',
        description:
          foreign > 0
            ? `${results.length} tim terdeteksi — ${foreign} tim TIDAK ada di daftar resmi seri ini (tanda merah).`
            : `${results.length} tim terdeteksi. Periksa dan edit bila perlu sebelum menyimpan.`,
      })
    } catch (e) {
      toast({
        title: 'Parsing AI gagal',
        description: e instanceof Error ? e.message : 'Terjadi kesalahan.',
        variant: 'destructive',
      })
    } finally {
      setParsing(false)
    }
  }

  // ---------------- Rows editing ----------------
  const updateRow = (idx: number, patch: Partial<DraftRow>) => {
    setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, ...patch } : r)))
  }
  const removeRow = (idx: number) => setRows((prev) => prev.filter((_, i) => i !== idx))
  const addRow = () => {
    setRows((prev) => {
      const nextRank =
        prev.length > 0
          ? Math.max(...prev.map((p) => Number(p.rank) || 0)) + 1
          : 1
      return [...prev, emptyRow(nextRank)]
    })
  }
  const startManual = () => {
    setRows(Array.from({ length: 12 }, (_, i) => emptyRow(i + 1)))
  }
  const resetDraft = () => {
    setRows([])
    setImages([null, null])
    if (file1Ref.current) file1Ref.current.value = ''
    if (file2Ref.current) file2Ref.current.value = ''
  }

  // ---------------- Save match ----------------
  const saveMatch = async () => {
    if (!tournamentId) {
      toast({
        title: 'Pilih turnamen dulu',
        description: 'Klik salah satu seri di daftar turnamen sebelum menyimpan.',
        variant: 'destructive',
      })
      return
    }
    const num = Number(matchNumber)
    if (!Number.isFinite(num) || num < 1) {
      toast({
        title: 'Nomor match tidak valid',
        variant: 'destructive',
      })
      return
    }
    if (rows.length === 0) {
      toast({
        title: 'Belum ada data tim',
        description: 'Proses screenshot dengan AI atau input manual terlebih dahulu.',
        variant: 'destructive',
      })
      return
    }
    // Pengaman: ada tim yang tidak terdaftar di roster seri ini → minta konfirmasi
    if (unknownCount > 0) {
      setConfirmSaveOpen(true)
      return
    }
    await persistMatch(num)
  }

  const persistMatch = async (num: number) => {
    setSaving(true)
    try {
      const res = await fetch('/api/matches', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tournamentId,
          matchNumber: num,
          results: rows.map((r) => ({
            rank: Number(r.rank),
            teamName: r.teamName,
            kills: Number(r.kills),
          })),
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data?.error || 'Gagal menyimpan match.')

      toast({
        title: `Match ${num} tersimpan`,
        description:
          'Klasemen publik sudah diperbarui otomatis dan bisa dilihat penonton.',
      })
      resetDraft()
      setMatchNumber(String(num + 1))
      await onDataChanged()
    } catch (e) {
      toast({
        title: 'Gagal menyimpan',
        description: e instanceof Error ? e.message : 'Terjadi kesalahan.',
        variant: 'destructive',
      })
    } finally {
      setSaving(false)
    }
  }

  // ---------------- Delete match ----------------
  const deleteMatch = async (num: number) => {
    try {
      const res = await fetch(
        `/api/matches/${num}?tournamentId=${encodeURIComponent(tournamentId)}`,
        { method: 'DELETE' }
      )
      const data = await res.json()
      if (!res.ok) throw new Error(data?.error || 'Gagal menghapus match.')
      toast({
        title: `Match ${num} dihapus`,
        description: 'Klasemen dihitung ulang otomatis.',
      })
      await onDataChanged()
    } catch (e) {
      toast({
        title: 'Gagal menghapus',
        description: e instanceof Error ? e.message : 'Terjadi kesalahan.',
        variant: 'destructive',
      })
    }
  }

  // ---------------- Kelola turnamen ----------------
  const createTournaments = async (names: string[]) => {
    if (names.length === 0) {
      toast({
        title: 'Nama masih kosong',
        description: 'Isi nama dasar + jumlah seri, atau tulis nama manual.',
        variant: 'destructive',
      })
      return
    }
    setCreating(true)
    try {
      const res = await fetch('/api/tournaments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ names }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data?.error || 'Gagal membuat turnamen.')

      const created: TournamentInfo[] = data.created ?? []
      const skipped: string[] = data.skipped ?? []

      toast({
        title: `${created.length} turnamen dibuat`,
        description:
          skipped.length > 0
            ? `Dilewati (nama sudah ada): ${skipped.slice(0, 3).join(', ')}${skipped.length > 3 ? '…' : ''}`
            : 'Chip seri baru sudah tampil di halaman klasemen.',
      })
      setBaseName('')
      setManualNames('')
      await onDataChanged()
      if (created.length > 0) {
        onSelectTournament(created[0].id)
      }
    } catch (e) {
      toast({
        title: 'Gagal membuat turnamen',
        description: e instanceof Error ? e.message : 'Terjadi kesalahan.',
        variant: 'destructive',
      })
    } finally {
      setCreating(false)
    }
  }

  const createSeries = () => {
    const base = baseName.trim().replace(/\s+/g, ' ')
    const count = Math.round(Number(seriesCount))
    if (!base) {
      toast({
        title: 'Nama dasar kosong',
        description: 'Contoh: tulis "Jam 18.00" lalu jumlah 4 → menghasilkan Jam 18.00 C1 s.d. C4.',
        variant: 'destructive',
      })
      return
    }
    if (!Number.isFinite(count) || count < 1 || count > 30) {
      toast({
        title: 'Jumlah seri tidak valid',
        description: 'Isi antara 1 sampai 30.',
        variant: 'destructive',
      })
      return
    }
    const names = Array.from({ length: count }, (_, i) => `${base} C${i + 1}`)
    createTournaments(names)
  }

  const createManual = () => {
    const names = manualNames
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean)
    createTournaments(names)
  }

  const deleteTournament = async (id: string, name: string) => {
    try {
      const res = await fetch(`/api/tournaments/${id}`, { method: 'DELETE' })
      const data = await res.json()
      if (!res.ok) throw new Error(data?.error || 'Gagal menghapus turnamen.')
      toast({
        title: `Seri "${name}" dihapus`,
        description: 'Seluruh match di dalamnya ikut terhapus.',
      })
      await onDataChanged()
    } catch (e) {
      toast({
        title: 'Gagal menghapus',
        description: e instanceof Error ? e.message : 'Terjadi kesalahan.',
        variant: 'destructive',
      })
    }
  }

  const startRename = () => {
    setRenameValue(tournamentName)
    setRenaming(true)
  }

  const saveRename = async () => {
    const name = renameValue.trim()
    if (!name || !tournamentId) return
    try {
      const res = await fetch(`/api/tournaments/${tournamentId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data?.error || 'Gagal mengganti nama.')
      toast({ title: 'Nama turnamen diperbarui' })
      setRenaming(false)
      await onDataChanged()
    } catch (e) {
      toast({
        title: 'Gagal mengganti nama',
        description: e instanceof Error ? e.message : 'Terjadi kesalahan.',
        variant: 'destructive',
      })
    }
  }

  // ---------------- Daftar tim resmi ----------------
  const saveRoster = async () => {
    if (!tournamentId) {
      toast({
        title: 'Pilih seri dulu',
        description: 'Klik salah satu chip seri sebelum mengisi daftar tim.',
        variant: 'destructive',
      })
      return
    }
    const names = rosterDraft
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean)
    setSavingRoster(true)
    try {
      const res = await fetch(`/api/tournaments/${tournamentId}/teams`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ names }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data?.error || 'Gagal menyimpan daftar tim.')
      const teams: Array<{ name: string }> = data?.teams ?? []
      setRoster(teams.map((t) => t.name))
      setRosterDraft(teams.map((t) => t.name).join('\n'))
      toast({
        title: 'Daftar tim resmi tersimpan',
        description: `${teams.length} tim terdaftar untuk ${tournamentName}. AI hanya menerima tim dari daftar ini.`,
      })
    } catch (e) {
      toast({
        title: 'Gagal menyimpan daftar tim',
        description: e instanceof Error ? e.message : 'Terjadi kesalahan.',
        variant: 'destructive',
      })
    } finally {
      setSavingRoster(false)
    }
  }

  const existingNumbers = matches.map((m) => m.matchNumber)

  return (
    <div className="grid gap-4 lg:grid-cols-5">
      {/* ---------- Kolom kiri: input match ---------- */}
      <div className="space-y-4 lg:col-span-3">
        <Card className="glass rounded-2xl border-white/10">
          <CardHeader className="pb-4">
            <CardTitle className="flex flex-wrap items-center gap-2 text-lg">
              <Camera className="h-5 w-5 text-amber-300" />
              Input Hasil Match
              <Badge variant="secondary" className="border border-amber-300/25 bg-amber-400/10 text-amber-200">
                {tournamentName || 'Belum ada seri'}
              </Badge>
            </CardTitle>
            <CardDescription className="text-zinc-400">
              Upload 1–2 screenshot papan skor (screenshot 1: rank atas, screenshot 2:
              rank sisanya). AI menggabungkan keduanya otomatis.
            </CardDescription>
            {roster.length > 0 ? (
              <p className="mt-2 flex items-start gap-1.5 text-xs leading-relaxed text-emerald-300">
                <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>
                  <span className="font-semibold">{roster.length} tim resmi</span> terdaftar
                  di seri ini — AI hanya menerima tim dari daftar; tim lain otomatis
                  ditandai merah sebelum disimpan.
                </span>
              </p>
            ) : (
              <p className="mt-2 flex items-start gap-1.5 text-xs leading-relaxed text-amber-300">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>
                  Daftar tim belum diisi — isi di kartu <b>Daftar Tim Resmi</b> (panel
                  kanan) supaya tim dari seri lain (mis. C2) tidak ikut terhitung di sini.
                </span>
              </p>
            )}
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-[140px_1fr]">
              <div className="space-y-1.5">
                <Label htmlFor="match-number" className="text-zinc-300">
                  Nomor Match
                </Label>
                <Input
                  id="match-number"
                  type="number"
                  min={1}
                  max={50}
                  value={matchNumber}
                  onChange={(e) => setMatchNumber(e.target.value)}
                  className="border-white/10 bg-black/40 text-center text-lg font-bold text-amber-100 focus-visible:ring-amber-300/40"
                />
                {existingNumbers.includes(Number(matchNumber)) && (
                  <p className="text-xs text-amber-300">
                    Match {matchNumber} sudah ada — akan ditimpa saat disimpan.
                  </p>
                )}
              </div>
              <div className="flex items-end">
                <div className="grid w-full grid-cols-2 gap-3">
                  <ImageSlot
                    label="Screenshot 1"
                    required
                    preview={images[0]}
                    fileRef={file1Ref}
                    onPick={(f) => handleFile(0, f)}
                    onClear={() => clearImage(0)}
                  />
                  <ImageSlot
                    label="Screenshot 2"
                    preview={images[1]}
                    fileRef={file2Ref}
                    onPick={(f) => handleFile(1, f)}
                    onClear={() => clearImage(1)}
                  />
                </div>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <Button
                onClick={parseWithAI}
                disabled={parsing}
                className="btn-gold flex-1 rounded-full border-0 font-black sm:flex-none"
              >
                {parsing ? (
                  <>
                    <RefreshCcw className="mr-2 h-4 w-4 animate-spin" />
                    AI sedang membaca...
                  </>
                ) : (
                  <>
                    <Sparkles className="mr-2 h-4 w-4" />
                    Proses dengan AI
                  </>
                )}
              </Button>
              <Button
                variant="outline"
                onClick={startManual}
                className="rounded-full border-white/15 bg-white/[0.03] text-zinc-200 hover:bg-white/10 hover:text-white"
              >
                Input Manual (12 Tim)
              </Button>
              <Button
                variant="ghost"
                onClick={resetDraft}
                className="rounded-full text-zinc-400 hover:bg-white/5 hover:text-zinc-100"
              >
                Reset
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* ---------- Tabel draft hasil ---------- */}
        {rows.length > 0 && (
          <Card className="glass rounded-2xl border-white/10">
            <CardHeader className="pb-3">
              <CardTitle className="flex flex-wrap items-center gap-2 text-lg">
                <Calculator className="h-5 w-5 text-amber-300" />
                Review Hasil Match {matchNumber}
                <Badge variant="secondary" className="border border-amber-300/25 bg-amber-400/10 text-amber-200">
                  {rows.length} tim
                </Badge>
                {unknownCount > 0 && (
                  <Badge className="gap-1 border border-red-400/30 bg-red-500/15 text-red-300 hover:bg-red-500/15">
                    <AlertTriangle className="h-3 w-3" />
                    {unknownCount} tim asing
                  </Badge>
                )}
              </CardTitle>
              <CardDescription className="text-zinc-400">
                Poin dihitung otomatis: PP sesuai rank + 1 poin per kill. Perbaiki data
                bila AI salah baca.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="lux-scroll max-h-96 overflow-y-auto rounded-xl border border-white/10 bg-black/20">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-[#0b0d14] text-xs uppercase tracking-wide text-zinc-400">
                    <tr>
                      <th className="w-16 px-2 py-2 text-center font-semibold">Rank</th>
                      <th className="px-2 py-2 text-left font-semibold">Nama Tim</th>
                      <th className="w-20 px-2 py-2 text-center font-semibold">Kill</th>
                      <th className="w-14 px-2 py-2 text-center font-semibold">PP</th>
                      <th className="w-14 px-2 py-2 text-center font-semibold">KP</th>
                      <th className="w-16 px-2 py-2 text-center font-semibold text-amber-300">TP</th>
                      <th className="w-10 px-2 py-2" />
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row, i) => {
                      const rank = Number(row.rank) || 0
                      const kills = Math.max(0, Number(row.kills) || 0)
                      const pp = placementPoint(rank)
                      const tp = pp + kills
                      return (
                        <tr
                          key={i}
                          className="border-t border-white/5 [&_input]:h-8 [&_input]:rounded-md [&_input]:border [&_input]:border-white/10 [&_input]:bg-black/40 [&_input]:px-2 [&_input]:text-sm [&_input]:text-zinc-100"
                        >
                          <td className="px-2 py-1.5 text-center">
                            <input
                              type="number"
                              min={1}
                              value={row.rank}
                              onChange={(e) =>
                                updateRow(i, { rank: e.target.value })
                              }
                              className="w-12 text-center"
                              aria-label={`Rank tim baris ${i + 1}`}
                            />
                          </td>
                          <td className="px-2 py-1.5">
                            <input
                              value={row.teamName}
                              onChange={(e) =>
                                updateRow(i, { teamName: e.target.value })
                              }
                              className={`w-full ${
                                flagFor(row.teamName)?.status === 'unknown'
                                  ? 'border-red-400/60'
                                  : ''
                              }`}
                              placeholder="Nama tim..."
                              aria-label={`Nama tim baris ${i + 1}`}
                            />
                            {(() => {
                              const f = flagFor(row.teamName)
                              if (!f) return null
                              if (f.status === 'unknown') {
                                return (
                                  <span className="mt-1 flex items-start gap-1 text-[10px] font-semibold leading-tight text-red-400">
                                    <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                                    Tidak ada di daftar {tournamentName}
                                  </span>
                                )
                              }
                              if (f.status === 'similar' && f.officialName) {
                                const suggestion = f.officialName
                                return (
                                  <button
                                    type="button"
                                    onClick={() => updateRow(i, { teamName: suggestion })}
                                    className="mt-1 block text-left text-[10px] font-semibold leading-tight text-amber-300 underline decoration-dotted underline-offset-2"
                                  >
                                    Mirip &quot;{suggestion}&quot;? Klik untuk ganti
                                  </button>
                                )
                              }
                              return null
                            })()}
                          </td>
                          <td className="px-2 py-1.5 text-center">
                            <input
                              type="number"
                              min={0}
                              value={row.kills}
                              onChange={(e) =>
                                updateRow(i, { kills: e.target.value })
                              }
                              className="w-14 text-center"
                              aria-label={`Kill tim baris ${i + 1}`}
                            />
                          </td>
                          <td className="px-2 py-1.5 text-center tabular-nums text-zinc-400">
                            {rank > 0 ? pp : '–'}
                          </td>
                          <td className="px-2 py-1.5 text-center tabular-nums text-zinc-400">
                            {kills}
                          </td>
                          <td className="px-2 py-1.5 text-center font-bold tabular-nums text-amber-300">
                            {tp}
                          </td>
                          <td className="px-2 py-1.5 text-center">
                            <button
                              type="button"
                              onClick={() => removeRow(i)}
                              className="rounded p-1 text-zinc-500 hover:bg-white/5 hover:text-red-400"
                              aria-label={`Hapus baris ${i + 1}`}
                            >
                              <X className="h-4 w-4" />
                            </button>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={addRow}
                  className="rounded-full border-white/15 bg-white/[0.03] text-zinc-200 hover:bg-white/10 hover:text-white"
                >
                  <Plus className="mr-1 h-4 w-4" /> Tambah Tim
                </Button>
                <div className="flex-1" />
                <Button
                  onClick={saveMatch}
                  disabled={saving}
                  className="btn-gold rounded-full border-0 font-black"
                >
                  {saving ? (
                    <>
                      <RefreshCcw className="mr-2 h-4 w-4 animate-spin" />
                      Menyimpan...
                    </>
                  ) : (
                    <>
                      <Save className="mr-2 h-4 w-4" />
                      Simpan Match {matchNumber}
                    </>
                  )}
                </Button>
              </div>
            </CardContent>
          </Card>
        )}

        {/* ---------- Konfirmasi simpan saat ada tim asing ---------- */}
        <AlertDialog open={confirmSaveOpen} onOpenChange={setConfirmSaveOpen}>
          <AlertDialogContent className="border-white/10 bg-[#0d0f16] backdrop-blur-xl">
            <AlertDialogHeader>
              <AlertDialogTitle className="flex items-center gap-2">
                <AlertTriangle className="h-5 w-5 text-amber-300" />
                {unknownCount} tim tidak ada di daftar resmi
              </AlertDialogTitle>
              <AlertDialogDescription asChild>
                <div className="space-y-2 text-sm leading-relaxed text-zinc-300">
                  <p>
                    Tim berikut tidak ditemukan di Daftar Tim Resmi{' '}
                    <span className="font-semibold text-amber-200">{tournamentName}</span>:
                  </p>
                  <p className="font-semibold text-amber-200">{unknownTeams.join(', ')}</p>
                  <p>
                    Kemungkinan ini tim dari seri lain (mis. C2) atau namanya belum
                    didaftarkan. Periksa dulu, atau tetap simpan jika datanya memang benar.
                  </p>
                </div>
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel className="border-white/15 bg-transparent text-zinc-300 hover:bg-white/10 hover:text-white">
                Periksa Dulu
              </AlertDialogCancel>
              <AlertDialogAction
                className="btn-gold border-0 font-black"
                onClick={() => persistMatch(Number(matchNumber))}
              >
                Tetap Simpan
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>

      {/* ---------- Kolom kanan: kelola seri & match ---------- */}
      <div className="space-y-4 lg:col-span-2">
        {/* Kelola seri turnamen */}
        <Card className="glass rounded-2xl border-white/10">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <Layers className="h-5 w-5 text-amber-300" />
              Kelola Seri Turnamen
            </CardTitle>
            <CardDescription className="text-zinc-400">
              Buat banyak seri sekaligus. Klik seri untuk membuka poinnya — chip seri
              juga tampil di halaman publik.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {/* Daftar seri */}
            <div className="lux-scroll max-h-52 space-y-2 overflow-y-auto pr-1">
              {tournaments.length === 0 && (
                <p className="py-4 text-center text-sm text-zinc-500">
                  Belum ada seri turnamen.
                </p>
              )}
              {tournaments.map((t) => {
                const active = t.id === tournamentId
                return (
                  <div
                    key={t.id}
                    className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 transition-colors ${
                      active
                        ? 'border-amber-300/50 bg-amber-400/10'
                        : 'border-white/10 bg-black/30'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onSelectTournament(t.id)}
                      className="min-w-0 flex-1 text-left"
                      aria-pressed={active}
                    >
                      <p
                        className={`truncate text-sm font-bold ${active ? 'text-amber-200' : 'text-zinc-100'}`}
                        title={t.name}
                      >
                        {active && <Check className="mr-1 inline h-3.5 w-3.5" />}
                        {t.name}
                      </p>
                      <p className="text-xs text-zinc-500">
                        {t._count.matches} match
                      </p>
                    </button>
                    <AlertDialog>
                      <AlertDialogTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 shrink-0 text-zinc-500 hover:bg-red-950 hover:text-red-400"
                          aria-label={`Hapus seri ${t.name}`}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </AlertDialogTrigger>
                      <AlertDialogContent className="border-white/10 bg-[#0d0f16] backdrop-blur-xl">
                        <AlertDialogHeader>
                          <AlertDialogTitle>
                            Hapus seri "{t.name}"?
                          </AlertDialogTitle>
                          <AlertDialogDescription>
                            Seluruh match dan poin di seri ini akan dihapus permanen
                            dan klasemen akan dihitung ulang. Tindakan ini tidak bisa
                            dibatalkan.
                          </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                          <AlertDialogCancel className="border-white/15 bg-transparent text-zinc-300 hover:bg-white/10 hover:text-white">
                            Batal
                          </AlertDialogCancel>
                          <AlertDialogAction
                            className="bg-red-600 text-white hover:bg-red-500"
                            onClick={() => deleteTournament(t.id, t.name)}
                          >
                            Ya, Hapus Seri
                          </AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                  </div>
                )
              })}
            </div>

            <Separator className="bg-white/10" />

            {/* Buat seri cepat */}
            <div className="space-y-2">
              <Label className="text-zinc-300">Buat Seri Cepat</Label>
              <div className="flex gap-2">
                <Input
                  value={baseName}
                  onChange={(e) => setBaseName(e.target.value)}
                  placeholder="Nama dasar, mis. Jam 18.00"
                  className="border-white/10 bg-black/40 text-zinc-100 placeholder:text-zinc-600 focus-visible:ring-amber-300/40"
                />
                <Input
                  type="number"
                  min={1}
                  max={30}
                  value={seriesCount}
                  onChange={(e) => setSeriesCount(e.target.value)}
                  className="w-20 border-white/10 bg-black/40 text-center text-zinc-100 focus-visible:ring-amber-300/40"
                  aria-label="Jumlah seri"
                />
                <Button
                  onClick={createSeries}
                  disabled={creating}
                  size="sm"
                  className="btn-gold shrink-0 rounded-full border-0 font-black"
                >
                  <Plus className="mr-1 h-4 w-4" />
                  Buat
                </Button>
              </div>
              <p className="text-xs leading-relaxed text-zinc-500">
                Contoh: nama dasar <span className="text-amber-200">Jam 18.00</span> +
                jumlah <span className="text-amber-200">4</span> → membuat Jam 18.00 C1,
                C2, C3, C4 sekaligus.
              </p>
            </div>

            {/* Buat manual multi-baris */}
            <div className="space-y-2">
              <Label htmlFor="manual-names" className="text-zinc-300">
                Atau Tulis Manual (satu nama per baris)
              </Label>
              <Textarea
                id="manual-names"
                value={manualNames}
                onChange={(e) => setManualNames(e.target.value)}
                placeholder={'Jam 19.00 C1\nJam 19.00 C2\nFinal Grand'}
                rows={3}
                className="border-white/10 bg-black/40 text-zinc-100 placeholder:text-zinc-600 focus-visible:ring-amber-300/40"
              />
              <Button
                onClick={createManual}
                disabled={creating || manualNames.trim() === ''}
                size="sm"
                variant="outline"
                className="w-full rounded-full border-white/15 bg-white/[0.03] text-zinc-200 hover:bg-white/10 hover:text-white"
              >
                <Plus className="mr-1 h-4 w-4" />
                Buat dari Daftar
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* Ganti nama seri aktif */}
        <Card className="glass rounded-2xl border-white/10">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <Pencil className="h-5 w-5 text-amber-300" />
              Nama Seri Aktif
            </CardTitle>
            <CardDescription className="text-zinc-400">
              Tampil di header klasemen publik & poster rekap.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex gap-2">
            <Input
              value={renaming ? renameValue : tournamentName}
              onChange={(e) => setRenameValue(e.target.value)}
              onFocus={startRename}
              placeholder="Contoh: Jam 18.00 C1"
              className="border-white/10 bg-black/40 text-zinc-100 placeholder:text-zinc-600 focus-visible:ring-amber-300/40"
            />
            <Button
              onClick={saveRename}
              disabled={
                !renaming ||
                !renameValue.trim() ||
                renameValue.trim() === tournamentName ||
                !tournamentId
              }
              size="sm"
              className="btn-gold rounded-full border-0 font-black"
            >
              Simpan
            </Button>
          </CardContent>
        </Card>

        {/* Daftar tim resmi */}
        <Card className="glass rounded-2xl border-white/10">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <ShieldCheck className="h-5 w-5 text-amber-300" />
              Daftar Tim Resmi
              <Badge variant="secondary" className="border border-amber-300/25 bg-amber-400/10 text-amber-200">
                {roster.length} tim
              </Badge>
            </CardTitle>
            <CardDescription className="text-zinc-400">
              Tulis nama tim asli{' '}
              <span className="font-semibold text-amber-200">
                {tournamentName || 'seri ini'}
              </span>
              , satu nama per baris. Saat screenshot diproses AI, tim yang tidak ada di
              daftar ini (mis. tim dari C2) otomatis ditandai dan tidak langsung tersimpan.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            <Textarea
              value={rosterDraft}
              onChange={(e) => setRosterDraft(e.target.value)}
              placeholder={'TIM ALFA ESPORTS\nTIM BRAVO\nTIM CHARLIE\n...'}
              rows={7}
              className="border-white/10 bg-black/40 font-mono text-sm text-zinc-100 placeholder:text-zinc-600 focus-visible:ring-amber-300/40"
              aria-label="Daftar tim resmi"
            />
            <Button
              onClick={saveRoster}
              disabled={savingRoster || rosterLoading || !tournamentId}
              size="sm"
              className="btn-gold w-full rounded-full border-0 font-black"
            >
              {savingRoster ? (
                <>
                  <RefreshCcw className="mr-2 h-4 w-4 animate-spin" />
                  Menyimpan...
                </>
              ) : (
                <>
                  <Check className="mr-2 h-4 w-4" />
                  Simpan Daftar Tim
                </>
              )}
            </Button>
            <p className="text-xs leading-relaxed text-zinc-500">
              Cukup diisi sekali per seri. Nama di daftar ini juga dipakai AI sebagai
              ejaan baku, jadi klasemen tidak terpecah karena beda ejaan/typo.
            </p>
          </CardContent>
        </Card>

        {/* Match tersimpan */}
        <Card className="glass rounded-2xl border-white/10">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Match Tersimpan</CardTitle>
            <CardDescription className="text-zinc-400">
              Hapus match jika ada salah input — klasemen dihitung ulang otomatis.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {matches.length === 0 ? (
              <p className="py-4 text-center text-sm text-zinc-500">
                Belum ada match tersimpan di seri ini.
              </p>
            ) : (
              <div className="space-y-2">
                {matches.map((m) => (
                  <div
                    key={m.id}
                    className="flex items-center justify-between rounded-lg border border-white/10 bg-black/30 px-3 py-2"
                  >
                    <div>
                      <p className="text-sm font-bold text-zinc-100">
                        Match {m.matchNumber}
                      </p>
                      <p className="text-xs text-zinc-500">
                        {m.results.length} tim ·{' '}
                        {m.results.reduce((acc, r) => acc + r.kills, 0)} kill
                      </p>
                    </div>
                    <AlertDialog>
                      <AlertDialogTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 text-zinc-500 hover:bg-red-950 hover:text-red-400"
                          aria-label={`Hapus match ${m.matchNumber}`}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </AlertDialogTrigger>
                      <AlertDialogContent className="border-white/10 bg-[#0d0f16] backdrop-blur-xl">
                        <AlertDialogHeader>
                          <AlertDialogTitle>
                            Hapus Match {m.matchNumber}?
                          </AlertDialogTitle>
                          <AlertDialogDescription>
                            Seluruh hasil match ini akan dihapus dan klasemen akan
                            dihitung ulang tanpa match ini. Tindakan ini tidak bisa
                            dibatalkan.
                          </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                          <AlertDialogCancel className="border-white/15 bg-transparent text-zinc-300 hover:bg-white/10 hover:text-white">
                            Batal
                          </AlertDialogCancel>
                          <AlertDialogAction
                            className="bg-red-600 text-white hover:bg-red-500"
                            onClick={() => deleteMatch(m.matchNumber)}
                          >
                            Ya, Hapus
                          </AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                  </div>
                ))}
              </div>
            )}
            <Separator className="my-4 bg-white/10" />
            <p className="text-xs leading-relaxed text-zinc-500">
              <span className="font-semibold text-zinc-400">Tips:</span> Screenshot
              paling jelas diambil dari layar hasil match (peringkat 1–12). Jika hanya
              10 tim terlihat di gambar pertama, screenshot kedua memperlihatkan rank
              11–12.
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}

// ---------------- Slot upload gambar ----------------
function ImageSlot({
  label,
  required,
  preview,
  fileRef,
  onPick,
  onClear,
}: {
  label: string
  required?: boolean
  preview: string | null
  fileRef: React.RefObject<HTMLInputElement | null>
  onPick: (file: File | undefined) => void
  onClear: () => void
}) {
  const id = `file-${label.replace(/\s+/g, '-').toLowerCase()}`
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="text-zinc-300">
        {label} {required && <span className="text-amber-300">*</span>}
      </Label>
      {preview ? (
        <div className="relative overflow-hidden rounded-lg border border-amber-300/50">
          <img
            src={preview}
            alt={label}
            className="h-20 w-full object-cover"
          />
          <button
            type="button"
            onClick={onClear}
            className="absolute right-1 top-1 rounded-full bg-black/70 p-1 text-white hover:bg-red-600"
            aria-label={`Hapus ${label}`}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className="flex h-20 w-full flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-white/15 bg-black/30 text-zinc-500 transition-colors hover:border-amber-300/50 hover:text-amber-300"
        >
          <ImagePlus className="h-5 w-5" />
          <span className="text-xs">Pilih gambar</span>
        </button>
      )}
      <input
        ref={fileRef}
        id={id}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={(e) => onPick(e.target.files?.[0])}
      />
    </div>
  )
}
