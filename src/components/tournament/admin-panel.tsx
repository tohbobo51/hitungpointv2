'use client'

import { useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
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
  Calculator,
  Camera,
  ImagePlus,
  Plus,
  RefreshCcw,
  Save,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react'
import { placementPoint, type MatchWithResults } from '@/lib/tournament'

interface DraftRow {
  rank: string
  teamName: string
  kills: string
}

interface AdminPanelProps {
  matches: MatchWithResults[]
  tournamentName: string
  onDataChanged: () => Promise<void> | void
  onSaveTournamentName: (name: string) => Promise<void>
}

const emptyRow = (rank: number): DraftRow => ({
  rank: String(rank),
  teamName: '',
  kills: '0',
})

export function AdminPanel({
  matches,
  tournamentName,
  onDataChanged,
  onSaveTournamentName,
}: AdminPanelProps) {
  const { toast } = useToast()

  const nextMatchNumber =
    matches.length > 0 ? Math.max(...matches.map((m) => m.matchNumber)) + 1 : 1

  const [matchNumber, setMatchNumber] = useState<string>(String(nextMatchNumber))
  const [images, setImages] = useState<[string | null, string | null]>([null, null])
  const [rows, setRows] = useState<DraftRow[]>([])
  const [parsing, setParsing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [nameInput, setNameInput] = useState(tournamentName)
  const [savingName, setSavingName] = useState(false)

  const file1Ref = useRef<HTMLInputElement>(null)
  const file2Ref = useRef<HTMLInputElement>(null)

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
        body: JSON.stringify({ images: active }),
      })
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
      toast({
        title: 'AI selesai membaca papan skor',
        description: `${results.length} tim terdeteksi. Periksa dan edit bila perlu sebelum menyimpan.`,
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
    setSaving(true)
    try {
      const res = await fetch('/api/matches', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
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
      const res = await fetch(`/api/matches/${num}`, { method: 'DELETE' })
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

  // ---------------- Save tournament name ----------------
  const saveName = async () => {
    if (!nameInput.trim()) return
    setSavingName(true)
    try {
      await onSaveTournamentName(nameInput.trim())
      toast({ title: 'Nama turnamen disimpan' })
    } finally {
      setSavingName(false)
    }
  }

  const existingNumbers = matches.map((m) => m.matchNumber)

  return (
    <div className="grid gap-4 lg:grid-cols-5">
      {/* ---------- Kolom kiri: input match ---------- */}
      <div className="space-y-4 lg:col-span-3">
        <Card className="glass rounded-2xl border-white/10">
          <CardHeader className="pb-4">
            <CardTitle className="flex items-center gap-2 text-lg">
              <Camera className="h-5 w-5 text-amber-300" />
              Input Hasil Match
            </CardTitle>
            <CardDescription className="text-zinc-400">
              Upload 1–2 screenshot papan skor (screenshot 1: rank atas, screenshot 2:
              rank sisanya). AI menggabungkan keduanya otomatis.
            </CardDescription>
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
              <CardTitle className="flex items-center gap-2 text-lg">
                <Calculator className="h-5 w-5 text-amber-300" />
                Review Hasil Match {matchNumber}
                <Badge variant="secondary" className="border border-amber-300/25 bg-amber-400/10 text-amber-200">
                  {rows.length} tim
                </Badge>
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
                              className="w-full"
                              placeholder="Nama tim..."
                              aria-label={`Nama tim baris ${i + 1}`}
                            />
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
      </div>

      {/* ---------- Kolom kanan: pengaturan & kelola match ---------- */}
      <div className="space-y-4 lg:col-span-2">
        <Card className="glass rounded-2xl border-white/10">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Nama Turnamen</CardTitle>
            <CardDescription className="text-zinc-400">
              Tampil di header klasemen publik & poster rekap.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex gap-2">
            <Input
              value={nameInput}
              onChange={(e) => setNameInput(e.target.value)}
              placeholder="Contoh: FF ESPORT CHAMPIONSHIP"
              className="border-white/10 bg-black/40 text-zinc-100 placeholder:text-zinc-600 focus-visible:ring-amber-300/40"
            />
            <Button
              onClick={saveName}
              disabled={savingName || nameInput.trim() === tournamentName}
              size="sm"
              className="btn-gold rounded-full border-0 font-black"
            >
              Simpan
            </Button>
          </CardContent>
        </Card>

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
                Belum ada match tersimpan.
              </p>
            ) : (
              <div className="space-y-2">
                {matches.map((m) => (
                  <div
                    key={m.matchNumber}
                    className="rounded-lg border border-white/10 bg-black/30 px-3 py-2"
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
