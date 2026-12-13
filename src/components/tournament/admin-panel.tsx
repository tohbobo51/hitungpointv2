'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { compressToDataUrl } from '@/lib/compress-image'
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
  Copy,
  FileDown,
  ImagePlus,
  KeyRound,
  Layers,
  Link2,
  MessageSquare,
  Pencil,
  Plus,
  RefreshCcw,
  Save,
  ShieldCheck,
  Sparkles,
  Trash2,
  Undo2,
  X,
} from 'lucide-react'
import { placementPoint, type MatchWithResults } from '@/lib/tournament'
import {
  matchRosterEntry,
  parseRosterLines,
  formatRosterLine,
  type RosterTeam,
} from '@/lib/roster'
import type { TournamentInfo } from '@/app/page'
import { SlotAdmin } from '@/components/tournament/slot-admin'

interface DraftRow {
  rank: string
  teamName: string
  kills: string
}

export interface MatchLogEntry {
  id: string
  matchNumber: number
  action: string
  actor: string
  before: string | null
  after: string | null
  createdAt: string
}

interface DeletedMatch {
  matchNumber: number
  deletedAt: string | null
  deletedBy: string | null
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

  // Daftar tim resmi (roster) seri aktif: nama tim + nama pemain/perwakilan
  const [roster, setRoster] = useState<RosterTeam[]>([])
  const [rosterDraft, setRosterDraft] = useState('')
  const [rosterLoading, setRosterLoading] = useState(false)
  const [savingRoster, setSavingRoster] = useState(false)
  const [buildingRoster, setBuildingRoster] = useState(false)
  const rosterImageRef = useRef<HTMLInputElement>(null)
  const [confirmSaveOpen, setConfirmSaveOpen] = useState(false)

  // Match terhapus (soft delete) + pulihkan
  const [deletedMatches, setDeletedMatches] = useState<DeletedMatch[]>([])
  const [restoring, setRestoring] = useState<number | null>(null)

  // Bot WhatsApp/Telegram
  const [botCode, setBotCode] = useState('')
  const [botExpiry, setBotExpiry] = useState<string | null>(null)
  const [botLoading, setBotLoading] = useState(false)
  const [, setBotTick] = useState(0)
  // Pasang webhook Telegram (setWebhook + secret + menu perintah)
  const [webhookLoading, setWebhookLoading] = useState(false)
  const [webhookInfo, setWebhookInfo] = useState<string | null>(null)

  // Kode akses panitia (/scorer)
  const [scorerCodeDraft, setScorerCodeDraft] = useState('')
  const [savingCode, setSavingCode] = useState(false)

  // Riwayat versi match
  const [logs, setLogs] = useState<MatchLogEntry[]>([])

  // Kelola turnamen
  const [baseName, setBaseName] = useState('')
  const [seriesCount, setSeriesCount] = useState('4')
  const [manualNames, setManualNames] = useState('')
  const [creating, setCreating] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [renameValue, setRenameValue] = useState('')
  // Sistem seri: Biasa / Champion Rush (kolom Tournament.rushPoint & rushMaxMatch)
  const [rushSystem, setRushSystem] = useState<'biasa' | 'rush'>('biasa')
  const [rushPoint, setRushPoint] = useState('80')
  const [rushMaxMatch, setRushMaxMatch] = useState('8')
  const [rushSaving, setRushSaving] = useState(false)
  const [changingStatus, setChangingStatus] = useState(false)
  const selectedSession = tournaments.find((t) => t.id === tournamentId)
  const locked = selectedSession?.status === 'SELESAI'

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
        const teams: Array<{ name: string; players?: string[] }> = data?.teams ?? []
        const next: RosterTeam[] = teams.map((t) => ({ name: t.name, players: t.players ?? [] }))
        setRoster(next)
        setRosterDraft(next.map(formatRosterLine).join('\n'))
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setRosterLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [tournamentId])

  // ---------------- Muat match terhapus (soft delete) ----------------
  useEffect(() => {
    if (!tournamentId) {
      setDeletedMatches([])
      return
    }
    let cancelled = false
    fetch(`/api/matches?tournamentId=${encodeURIComponent(tournamentId)}&includeDeleted=1`)
      .then((r) => (r.ok ? r.json() : { matches: [] }))
      .then((data) => {
        if (cancelled) return
        const all = (data?.matches ?? []) as DeletedMatch[]
        setDeletedMatches(all.filter((m) => m.deletedAt))
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [tournamentId, matches.length])

  // ---------------- Kode pairing bot aktif ----------------
  useEffect(() => {
    if (!tournamentId) {
      setBotCode('')
      setBotExpiry(null)
      return
    }
    let cancelled = false
    fetch(`/api/bot/pairing?tournamentId=${encodeURIComponent(tournamentId)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (cancelled) return
        setBotCode(data?.code ?? '')
        setBotExpiry(data?.expiresAt ?? null)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [tournamentId, matches.length])

  // Detik kedaluwarsa kode bot
  useEffect(() => {
    if (!botExpiry) return
    const t = setInterval(() => setBotTick((v) => v + 1), 1000)
    return () => clearInterval(t)
  }, [botExpiry])

  // ---------------- Validasi roster ----------------
  const flagFor = (name: string) => {
    if (roster.length === 0 || !name.trim()) return null
    return matchRosterEntry(name, roster)
  }
  const rosterPlayerCount = useMemo(
    () => roster.reduce((total, team) => total + (team.players?.length ?? 0), 0),
    [roster]
  )
  const unknownTeams = rows
    .filter((r) => flagFor(r.teamName)?.status === 'unknown')
    .map((r) => r.teamName.trim())
  const unknownCount = unknownTeams.length

  // ---------------- Muat riwayat versi ----------------
  const refreshLogs = useCallback((tid: string) => {
    if (!tid) return
    fetch(`/api/logs?tournamentId=${encodeURIComponent(tid)}`)
      .then((r) => (r.ok ? r.json() : { logs: [] }))
      .then((data) => setLogs(data?.logs ?? []))
      .catch(() => {})
  }, [])

  useEffect(() => {
    if (!tournamentId) {
      setLogs([])
      return
    }
    refreshLogs(tournamentId)
  }, [tournamentId, matches.length, refreshLogs])

  // Muat kode akses panitia (hanya dikirim server ke admin)
  useEffect(() => {
    fetch('/api/settings')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.scorerCode) setScorerCodeDraft(data.scorerCode)
      })
      .catch(() => {})
  }, [])

  // ---------------- Image handling ----------------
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
      const dataUrl = await compressToDataUrl(file)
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
        body: JSON.stringify({
          images: active,
          rosterTeams: roster,
          tournamentId,
          matchNumber: Number(matchNumber) || null,
        }),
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
      const duplicates = (data?.duplicates ?? []) as Array<{ matchNumber: number | null }>
      if (duplicates.length > 0) {
        const nums = duplicates
          .map((d) => (d.matchNumber ? `Match ${d.matchNumber}` : 'match tanpa nomor'))
          .join(', ')
        toast({
          title: '⚠️ Screenshot sudah pernah dipakai',
          description: `Gambar ini tercatat sebelumnya (${nums}). Cek nomor match agar tidak tersimpan dua kali.`,
          variant: 'destructive',
        })
      }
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
      refreshLogs(tournamentId)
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
      refreshLogs(tournamentId)
      await onDataChanged()
    } catch (e) {
      toast({
        title: 'Gagal menghapus',
        description: e instanceof Error ? e.message : 'Terjadi kesalahan.',
        variant: 'destructive',
      })
    }
  }

  // ---------------- Pulihkan match terhapus ----------------
  const restoreMatch = async (num: number) => {
    setRestoring(num)
    try {
      const res = await fetch(
        `/api/matches/${num}/restore?tournamentId=${encodeURIComponent(tournamentId)}`,
        { method: 'POST' }
      )
      const data = await res.json()
      if (!res.ok) throw new Error(data?.error || 'Gagal memulihkan match.')
      toast({
        title: `Match ${num} dipulihkan`,
        description: 'Hasil match kembali masuk ke klasemen.',
      })
      refreshLogs(tournamentId)
      await onDataChanged()
    } catch (e) {
      toast({
        title: 'Gagal memulihkan',
        description: e instanceof Error ? e.message : 'Terjadi kesalahan.',
        variant: 'destructive',
      })
    } finally {
      setRestoring(null)
    }
  }

  // ---------------- Bot WhatsApp/Telegram ----------------
  const createBotPairing = async () => {
    if (!tournamentId) return
    setBotLoading(true)
    try {
      const res = await fetch('/api/bot/pairing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tournamentId }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data?.error || 'Gagal membuat kode pairing.')
      setBotCode(data.code)
      setBotExpiry(data.expiresAt)
      toast({
        title: 'Kode pairing dibuat',
        description: 'Kode berlaku 15 menit — kirim BIND <KODE> ke bot dari chat panitia.',
      })
    } catch (e) {
      toast({
        title: 'Gagal membuat kode',
        description: e instanceof Error ? e.message : 'Terjadi kesalahan.',
        variant: 'destructive',
      })
    } finally {
      setBotLoading(false)
    }
  }

  // Pasang webhook Telegram: setWebhook (dengan secret token) + menu perintah
  const installTelegramWebhook = async () => {
    setWebhookLoading(true)
    try {
      const res = await fetch('/api/bot/telegram/webhook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data?.error || 'Gagal memasang webhook.')
      const info = data?.info as { pending_update_count?: number; last_error_message?: string } | null
      setWebhookInfo(
        info && !info.last_error_message
          ? `Webhook aktif${typeof info.pending_update_count === 'number' ? ` · ${info.pending_update_count} update menunggu` : ''}`
          : 'Webhook terpasang'
      )
      toast({
        title: 'Webhook terpasang',
        description: 'setWebhook + secret token + menu perintah sudah diset ke Telegram.',
      })
    } catch (e) {
      toast({
        title: 'Gagal memasang webhook',
        description: e instanceof Error ? e.message : 'Terjadi kesalahan.',
        variant: 'destructive',
      })
    } finally {
      setWebhookLoading(false)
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
            : 'Sesi baru sudah tampil di Daftar Sesi.',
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

  // ---------------- Muat sistem seri saat seri berganti ----------------
  useEffect(() => {
    if (!tournamentId) return
    let cancelled = false
    fetch(`/api/tournaments/${encodeURIComponent(tournamentId)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (cancelled || !data?.tournament) return
        const rp = Number(data.tournament.rushPoint) || 0
        const rm = Number(data.tournament.rushMaxMatch) || 0
        setRushSystem(rp >= 10 ? 'rush' : 'biasa')
        setRushPoint(rp >= 10 ? String(rp) : '80')
        setRushMaxMatch(rm > 0 ? String(rm) : '0')
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [tournamentId])

  const saveRush = async () => {
    if (!tournamentId) return
    const point = rushSystem === 'rush' ? Math.round(Number(rushPoint)) : 0
    const cap = rushSystem === 'rush' ? Math.round(Number(rushMaxMatch)) : 0
    if (rushSystem === 'rush') {
      if (!Number.isFinite(point) || point < 10 || point > 500) {
        toast({ title: 'Target poin tidak valid', description: 'Isi antara 10 sampai 500 (umumnya 80 atau 90).', variant: 'destructive' })
        return
      }
      if (!Number.isFinite(cap) || cap < 0 || cap > 30) {
        toast({ title: 'Batas match tidak valid', description: 'Isi antara 0 (unlimited) sampai 30.', variant: 'destructive' })
        return
      }
    }
    setRushSaving(true)
    try {
      const res = await fetch(`/api/tournaments/${tournamentId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rushPoint: point, rushMaxMatch: cap }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data?.error || 'Gagal menyimpan sistem seri.')
      toast({
        title: rushSystem === 'rush' ? `Champion Rush aktif — target ${point} poin` : 'Sistem seri: Biasa',
        description:
          rushSystem === 'rush'
            ? cap > 0
              ? `Batas ${cap} match — bila tak ada Booyah setelah lolos target, juara = poin terbanyak.`
              : 'Unlimited match — main terus sampai ada tim lolos target meraih Booyah.'
            : 'Klasemen dihitung seperti biasa tanpa aturan Champion Rush.',
      })
      await onDataChanged()
    } catch (e) {
      toast({
        title: 'Gagal menyimpan sistem seri',
        description: e instanceof Error ? e.message : 'Terjadi kesalahan.',
        variant: 'destructive',
      })
    } finally {
      setRushSaving(false)
    }
  }

  // ---------------- Daftar tim resmi ----------------
  const applyRoster = (teams: Array<{ name: string; players?: string[] }>) => {
    const next: RosterTeam[] = teams.map((t) => ({ name: t.name, players: t.players ?? [] }))
    setRoster(next)
    setRosterDraft(next.map(formatRosterLine).join('\n'))
    return next
  }

  const persistRoster = async (parsed: RosterTeam[]): Promise<boolean> => {
    if (!tournamentId) {
      toast({
        title: 'Pilih seri dulu',
        description: 'Klik salah satu chip seri sebelum mengisi daftar tim.',
        variant: 'destructive',
      })
      return false
    }
    setSavingRoster(true)
    try {
      const res = await fetch(`/api/tournaments/${tournamentId}/teams`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          teams: parsed.map((t) => ({ name: t.name, players: t.players ?? [] })),
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data?.error || 'Gagal menyimpan daftar tim.')
      const teams: Array<{ name: string; players?: string[] }> = data?.teams ?? []
      applyRoster(teams)
      toast({
        title: 'Daftar tim resmi tersimpan',
        description: `${teams.length} tim terdaftar untuk ${tournamentName}. AI mengenali nama tim maupun nama pemainnya.`,
      })
      return true
    } catch (e) {
      toast({
        title: 'Gagal menyimpan daftar tim',
        description: e instanceof Error ? e.message : 'Terjadi kesalahan.',
        variant: 'destructive',
      })
      return false
    } finally {
      setSavingRoster(false)
    }
  }

  const saveRoster = async () => {
    const parsed = parseRosterLines(rosterDraft)
    if (parsed.length === 0) {
      toast({
        title: 'Daftar masih kosong',
        description: 'Tulis nama tim per baris, atau NamaTim=Perwakilan1, Perwakilan2.',
        variant: 'destructive',
      })
      return
    }
    await persistRoster(parsed)
  }

  // Tambahkan tim yang sudah diterima di aplikasi Chat WarungFT (tidak menghapus tim yang ada).
  const importAppRoster = async () => {
    if (!tournamentId) return
    setSavingRoster(true)
    try {
      const res = await fetch(`/api/tournaments/${tournamentId}/teams/import-app`, { method: 'POST' })
      const data = await res.json()
      if (!res.ok) throw new Error(data?.error || 'Gagal mengambil tim dari aplikasi.')
      applyRoster(data?.teams ?? [])
      toast({
        title: data.added > 0 ? `${data.added} tim ditambahkan dari aplikasi` : 'Tidak ada tim baru dari aplikasi',
        description: data.skippedFull > 0
          ? `${data.skippedFull} tim tidak masuk karena daftar sudah penuh (50).`
          : `${data.eligible} tim di aplikasi memenuhi syarat (diterima, dan lunas bila berbayar).`,
      })
    } catch (e) {
      toast({
        title: 'Gagal mengambil tim',
        description: e instanceof Error ? e.message : 'Terjadi kesalahan.',
        variant: 'destructive',
      })
    } finally {
      setSavingRoster(false)
    }
  }

  // Bangun daftar tim + perwakilan otomatis dari screenshot (AI)
  const buildRosterFromImages = async (files: FileList | null) => {
    if (!files || files.length === 0) return
    if (files.length > 2) {
      toast({
        title: 'Terlalu banyak gambar',
        description: 'Maksimal 2 screenshot daftar tim.',
        variant: 'destructive',
      })
      return
    }
    setBuildingRoster(true)
    try {
      const images = await Promise.all(
        Array.from(files).map(async (file) => {
          if (!file.type.startsWith('image/')) throw new Error('File harus berupa gambar.')
          if (file.size > 8 * 1024 * 1024) throw new Error('Maksimal 8MB per gambar.')
          return compressToDataUrl(file)
        })
      )
      const res = await fetch('/api/parse/roster', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ images }),
      })
      if (res.status === 401) throw new Error('Sesi admin habis. Muat ulang halaman lalu login kembali.')
      const data = await res.json()
      if (!res.ok) throw new Error(data?.error || 'Gagal membaca daftar tim.')
      const teams: Array<{ name: string; players?: string[] }> = data?.teams ?? []
      if (teams.length === 0) throw new Error('AI tidak menemukan daftar tim pada screenshot.')
      const parsed: RosterTeam[] = teams.map((t) => ({ name: t.name, players: t.players ?? [] }))
      applyRoster(parsed)
      // Langsung simpan supaya daftar resmi terisi otomatis (masih bisa diedit lalu disimpan ulang)
      const saved = await persistRoster(parsed)
      if (saved) {
        toast({
          title: `${teams.length} tim terbaca dari screenshot`,
          description: 'Daftar tim resmi sudah terisi dan tersimpan. Periksa kembali bila ada yang keliru.',
        })
      }
    } catch (e) {
      toast({
        title: 'Gagal membangun daftar tim',
        description: e instanceof Error ? e.message : 'Terjadi kesalahan.',
        variant: 'destructive',
      })
    } finally {
      setBuildingRoster(false)
    }
  }

  // ---------------- Kode akses panitia ----------------
  const saveScorerCode = async () => {
    const code = scorerCodeDraft.trim()
    if (code.length < 4) {
      toast({
        title: 'Kode terlalu pendek',
        description: 'Minimal 4 karakter.',
        variant: 'destructive',
      })
      return
    }
    setSavingCode(true)
    try {
      const res = await fetch('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scorerCode: code }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data?.error || 'Gagal menyimpan kode.')
      setScorerCodeDraft(data.scorerCode)
      toast({
        title: 'Kode akses panitia diperbarui',
        description: 'Bagikan kode baru ke panitia yang memakai halaman /scorer.',
      })
    } catch (e) {
      toast({
        title: 'Gagal menyimpan kode',
        description: e instanceof Error ? e.message : 'Terjadi kesalahan.',
        variant: 'destructive',
      })
    } finally {
      setSavingCode(false)
    }
  }

  const copyScorerLink = async () => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/scorer`)
      toast({ title: 'Tautan /scorer disalin', description: 'Tempel di grup panitia.' })
    } catch {
      toast({ title: 'Gagal menyalin', variant: 'destructive' })
    }
  }

  // ---------------- Edit match tersimpan ----------------
  const editMatch = (m: MatchWithResults) => {
    setMatchNumber(String(m.matchNumber))
    setRows(
      m.results.map((r) => ({
        rank: String(r.rank),
        teamName: r.teamName,
        kills: String(r.kills),
      }))
    )
    window.scrollTo({ top: 0, behavior: 'smooth' })
    toast({
      title: `Match ${m.matchNumber} dimuat untuk diedit`,
      description: 'Ubah nama tim/kill langsung di tabel review lalu simpan — riwayat versi otomatis tercatat.',
    })
  }

  const matchLogs = (matchNumber: number) =>
    logs.filter((l) => l.matchNumber === matchNumber)

  const existingNumbers = matches.map((m) => m.matchNumber)

  const changeSessionStatus = async (action: 'start' | 'close' | 'reopen') => {
    if (!tournamentId) return
    setChangingStatus(true)
    try {
      const res = await fetch(`/api/tournaments/${encodeURIComponent(tournamentId)}/lifecycle`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data?.error || 'Gagal mengubah status sesi.')
      await onDataChanged()
      toast({ title: action === 'close' ? 'Sesi ditutup' : action === 'reopen' ? 'Sesi dibuka kembali' : 'Sesi dimulai', description: action === 'close' ? 'Hasil akhir disimpan dan perubahan dikunci.' : 'Status sesi berhasil diperbarui.' })
    } catch (error) {
      toast({ title: 'Status sesi tidak berubah', description: error instanceof Error ? error.message : 'Terjadi kesalahan.', variant: 'destructive' })
    } finally {
      setChangingStatus(false)
    }
  }

  return (
    <div className="grid gap-4 lg:grid-cols-5">
      {/* ---------- Kolom kiri: input match ---------- */}
      <div className="space-y-4 lg:col-span-3">
        {selectedSession && (
          <Card className="glass rounded-2xl border-white/10">
            <CardHeader>
              <CardTitle className="text-base">Status sesi: {selectedSession.status === 'SELESAI' ? 'Selesai' : selectedSession.status === 'AKAN_DATANG' ? 'Akan datang' : 'Berlangsung'}</CardTitle>
              <CardDescription>{locked ? 'Hasil terkunci. Buka kembali untuk melakukan koreksi; snapshot sebelumnya tetap disimpan.' : 'Tutup sesi untuk menyimpan hasil akhir dan mengunci perubahan.'}</CardDescription>
            </CardHeader>
            <CardContent>
              <AlertDialog>
                <AlertDialogTrigger asChild><Button disabled={changingStatus} variant="outline">{locked ? 'Buka Kembali' : selectedSession.status === 'AKAN_DATANG' ? 'Mulai Sesi' : 'Tutup Sesi'}</Button></AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>{locked ? 'Buka kembali sesi ini?' : selectedSession.status === 'AKAN_DATANG' ? 'Mulai sesi ini?' : 'Tutup sesi ini?'}</AlertDialogTitle>
                    <AlertDialogDescription>{locked ? 'Admin dan panitia dapat mengoreksi hasil. Arsip sebelumnya tetap tersimpan sampai sesi ditutup kembali.' : 'Penutupan menyimpan snapshot klasemen dan mengunci perubahan match dan tim.'}</AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Batal</AlertDialogCancel>
                    <AlertDialogAction onClick={() => changeSessionStatus(locked ? 'reopen' : selectedSession.status === 'AKAN_DATANG' ? 'start' : 'close')}>Lanjutkan</AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </CardContent>
          </Card>
        )}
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
                      <th className="w-12 px-1.5 py-2 text-center font-semibold sm:w-14 sm:px-2">Rank</th>
                      <th className="px-2 py-2 text-left font-semibold">Nama Tim</th>
                      <th className="w-12 px-1.5 py-2 text-center font-semibold sm:w-16 sm:px-2">Kill</th>
                      <th className="hidden w-14 px-2 py-2 text-center font-semibold sm:table-cell">PP</th>
                      <th className="hidden w-14 px-2 py-2 text-center font-semibold sm:table-cell">KP</th>
                      <th className="w-12 px-1.5 py-2 text-center font-semibold text-amber-300 sm:w-16 sm:px-2">TP</th>
                      <th className="w-8 px-1 py-2 sm:w-10 sm:px-2" />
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
                          className="border-t border-white/5 [&_input]:h-10 [&_input]:rounded-md [&_input]:border [&_input]:border-white/10 [&_input]:bg-black/40 [&_input]:px-2 [&_input]:text-base [&_input]:text-zinc-100 sm:[&_input]:h-8 sm:[&_input]:text-sm"
                        >
                          <td className="px-1.5 py-1.5 text-center sm:px-2">
                            <input
                              type="number"
                              inputMode="numeric"
                              min={1}
                              value={row.rank}
                              onChange={(e) =>
                                updateRow(i, { rank: e.target.value })
                              }
                              className="w-10 text-center sm:w-12"
                              aria-label={`Rank tim baris ${i + 1}`}
                            />
                          </td>
                          <td className="px-2 py-1.5">
                            <input
                              value={row.teamName}
                              onChange={(e) =>
                                updateRow(i, { teamName: e.target.value })
                              }
                              className={`w-full min-w-0 ${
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
                          <td className="px-1.5 py-1.5 text-center sm:px-2">
                            <input
                              type="number"
                              inputMode="numeric"
                              min={0}
                              value={row.kills}
                              onChange={(e) =>
                                updateRow(i, { kills: e.target.value })
                              }
                              className="w-11 text-center sm:w-14"
                              aria-label={`Kill tim baris ${i + 1}`}
                            />
                          </td>
                          <td className="hidden px-2 py-1.5 text-center tabular-nums text-zinc-400 sm:table-cell">
                            {rank > 0 ? pp : '–'}
                          </td>
                          <td className="hidden px-2 py-1.5 text-center tabular-nums text-zinc-400 sm:table-cell">
                            {kills}
                          </td>
                          <td className="px-1.5 py-1.5 text-center font-bold tabular-nums text-amber-300 sm:px-2">
                            {tp}
                          </td>
                          <td className="px-1 py-1.5 text-center sm:px-2">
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
                  disabled={saving || locked}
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
                        {t._count.matches} match · {t.status === 'SELESAI' ? 'Selesai' : t.status === 'AKAN_DATANG' ? 'Akan datang' : 'Berlangsung'}
                      </p>
                    </button>
                    <AlertDialog>
                      <AlertDialogTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 shrink-0 text-zinc-500 hover:bg-red-950 hover:text-red-400"
                          disabled={t.status === 'SELESAI'}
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

        {/* Sistem seri: Biasa / Champion Rush */}
        <Card className="glass rounded-2xl border-white/10">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <Sparkles className="h-5 w-5 text-amber-300" />
              Sistem Seri Aktif
            </CardTitle>
            <CardDescription className="text-zinc-400">
              Champion Rush: tim yang mencapai target poin menang otomatis bila meraih Booyah.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant={rushSystem === 'biasa' ? 'default' : 'outline'}
                className={`rounded-full font-black ${rushSystem === 'biasa' ? 'btn-gold border-0' : 'border-white/15 bg-white/[0.03] text-zinc-200 hover:bg-white/10 hover:text-white'}`}
                onClick={() => setRushSystem('biasa')}
              >
                Biasa
              </Button>
              <Button
                size="sm"
                variant={rushSystem === 'rush' ? 'default' : 'outline'}
                className={`rounded-full font-black ${rushSystem === 'rush' ? 'btn-gold border-0' : 'border-white/15 bg-white/[0.03] text-zinc-200 hover:bg-white/10 hover:text-white'}`}
                onClick={() => setRushSystem('rush')}
              >
                ⚡ Champion Rush
              </Button>
            </div>
            {rushSystem === 'rush' && (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label className="text-zinc-300">Target Poin Champion Rush</Label>
                    <Input
                      type="number"
                      min={10}
                      max={500}
                      value={rushPoint}
                      onChange={(e) => setRushPoint(e.target.value)}
                      className="border-white/10 bg-black/40 text-zinc-100 focus-visible:ring-amber-300/40"
                      aria-label="Target poin Champion Rush"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-zinc-300">Batas Match (0 = unlimited)</Label>
                    <Input
                      type="number"
                      min={0}
                      max={30}
                      value={rushMaxMatch}
                      onChange={(e) => setRushMaxMatch(e.target.value)}
                      className="border-white/10 bg-black/40 text-zinc-100 focus-visible:ring-amber-300/40"
                      aria-label="Batas match Champion Rush"
                    />
                  </div>
                </div>
                <p className="text-xs leading-relaxed text-zinc-500">
                  Umumnya target <span className="text-amber-200">80</span> atau{' '}
                  <span className="text-amber-200">90</span> poin. Dengan batas{' '}
                  <span className="text-amber-200">8</span> match: bila tidak ada tim yang Booyah
                  setelah lolos target, juara ditentukan poin terbanyak. Isi{' '}
                  <span className="text-amber-200">0</span> untuk unlimited match — main terus
                  sampai ada tim lolos target yang Booyah.
                </p>
              </>
            )}
            <Button
              onClick={saveRush}
              disabled={rushSaving || !tournamentId || locked}
              size="sm"
              className="btn-gold rounded-full border-0 font-black"
            >
              <Save className="mr-1 h-4 w-4" />
              Simpan Sistem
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
                {rosterPlayerCount > 0 ? ` · ${rosterPlayerCount} pemain` : ''}
              </Badge>
            </CardTitle>
            <CardDescription className="text-zinc-400">
              Tulis nama tim asli{' '}
              <span className="font-semibold text-amber-200">
                {tournamentName || 'seri ini'}
              </span>
              . Bisa sekalian nama pemain/perwakilan dengan format{' '}
              <span className="font-mono text-amber-200">NamaTim=Perwakilan1, Perwakilan2</span>
              . AI memakai nama pemain itu untuk mengenali tim saat papan skor hanya menampilkan
              nama player (mis. &quot;ONIC Siycho&quot; → ONIC RAVEN).
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            <Textarea
              value={rosterDraft}
              onChange={(e) => setRosterDraft(e.target.value)}
              placeholder={'ONIC RAVEN=Siycho, Clover\nEVOS Legends=Botts, Khan\nRRQ KAZU=Velix\n...'}
              rows={8}
              className="border-white/10 bg-black/40 font-mono text-sm text-zinc-100 placeholder:text-zinc-600 focus-visible:ring-amber-300/40"
              aria-label="Daftar tim resmi"
            />
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={rosterImageRef}
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={(e) => {
                  void buildRosterFromImages(e.target.files)
                  e.target.value = ''
                }}
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => rosterImageRef.current?.click()}
                disabled={buildingRoster || !tournamentId || locked}
                className="border-amber-300/30 bg-black/30 text-amber-200 hover:bg-amber-400/10 hover:text-amber-100"
              >
                {buildingRoster ? (
                  <>
                    <RefreshCcw className="mr-2 h-4 w-4 animate-spin" />
                    Membaca daftar...
                  </>
                ) : (
                  <>
                    <Camera className="mr-2 h-4 w-4" />
                    Bangun dari Screenshot (AI)
                  </>
                )}
              </Button>
              <span className="text-xs text-zinc-500">
                Kirim 1-2 screenshot daftar tim + perwakilan, AI mengisinya otomatis.
              </span>
            </div>
            <Button
              onClick={saveRoster}
              disabled={savingRoster || rosterLoading || !tournamentId || locked}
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
            <Button
              type="button"
              variant="outline"
              onClick={importAppRoster}
              disabled={savingRoster || rosterLoading || !tournamentId || locked}
              size="sm"
              className="w-full rounded-full border-amber-300/30 bg-black/30 text-amber-200 hover:bg-amber-400/10 hover:text-amber-100"
            >
              <RefreshCcw className="mr-2 h-4 w-4" />
              Ambil Tim dari Aplikasi
            </Button>
            <p className="text-xs leading-relaxed text-zinc-500">
              Cukup diisi sekali per seri. Nama tim di daftar ini dipakai AI sebagai ejaan baku;
              nama pemain dipakai untuk menerjemahkan baris papan skor yang hanya menampilkan IGN.
              Tim di luar daftar tetap ditandai merah.
            </p>
          </CardContent>
        </Card>

        {/* Bot WhatsApp/Telegram */}
        <Card className="glass rounded-2xl border-white/10">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <MessageSquare className="h-5 w-5 text-amber-300" />
              Bot WhatsApp/Telegram
            </CardTitle>
            <CardDescription className="text-zinc-400">
              Hubungkan chat panitia ke seri ini: buat kode, kirim{' '}
              <span className="font-mono text-amber-200">BIND KODE</span> ke bot (atau di bot: tombol 🗂️
              lalu ✏️ Kirim kode pairing). Satu chat boleh terhubung ke banyak seri — ganti seri aktif
              lewat tombol 🗂️ di menu bot. Screenshot dibaca AI menjadi draf; baru masuk klasemen
              setelah admin menekan ✅ Simpan.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {botCode ? (
              <div className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-300/30 bg-amber-400/10 px-4 py-3">
                <div className="min-w-0">
                  <p className="text-[10px] font-black uppercase tracking-[0.25em] text-amber-200/80">
                    Kode Pairing
                  </p>
                  <p className="font-mono text-2xl font-black tracking-[0.3em] text-amber-200">{botCode}</p>
                  <p className="text-xs text-zinc-400">
                    {botExpiry
                      ? (() => {
                          const sisa = Math.max(0, Math.floor((new Date(botExpiry).getTime() - Date.now()) / 1000))
                          const jam = new Date(botExpiry).toLocaleTimeString('id-ID', {
                            hour: '2-digit',
                            minute: '2-digit',
                          })
                          return sisa > 0 ? `Kedaluwarsa ${jam} (${Math.floor(sisa / 60)}m ${sisa % 60}s lagi)` : 'Kode kedaluwarsa'
                        })()
                      : ''}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    void navigator.clipboard?.writeText(botCode)
                    toast({ title: 'Kode disalin', description: 'Kirim BIND <KODE> ke bot dari chat panitia.' })
                  }}
                  className="ml-auto rounded-full border-white/15 bg-black/30 text-zinc-200 hover:bg-white/10"
                >
                  <Copy className="mr-1.5 h-4 w-4" />
                  Salin
                </Button>
              </div>
            ) : (
              <p className="text-xs text-zinc-500">Belum ada kode aktif — buat kode baru di bawah.</p>
            )}
            <Button
              onClick={createBotPairing}
              disabled={botLoading || !tournamentId || locked}
              size="sm"
              className="btn-gold w-full rounded-full border-0 font-black"
            >
              {botLoading ? (
                <>
                  <RefreshCcw className="mr-2 h-4 w-4 animate-spin" />
                  Membuat kode...
                </>
              ) : (
                <>
                  <MessageSquare className="mr-2 h-4 w-4" />
                  {botCode ? 'Buat Kode Baru' : 'Buat Kode Pairing'}
                </>
              )}
            </Button>
            <div className="h-px bg-white/10" />
            <Button
              onClick={installTelegramWebhook}
              disabled={webhookLoading}
              size="sm"
              variant="outline"
              className="w-full rounded-full border-white/15 bg-black/30 text-zinc-200 hover:bg-white/10"
            >
              {webhookLoading ? (
                <>
                  <RefreshCcw className="mr-2 h-4 w-4 animate-spin" />
                  Memasang webhook...
                </>
              ) : (
                <>
                  <Link2 className="mr-2 h-4 w-4" />
                  Pasang Webhook Telegram
                </>
              )}
            </Button>
            {webhookInfo && <p className="text-xs text-emerald-300">{webhookInfo}</p>}
            <p className="text-xs leading-relaxed text-zinc-500">
              Tombol di atas memanggil setWebhook dengan secret token (env{' '}
              <span className="font-mono text-zinc-300">TELEGRAM_WEBHOOK_SECRET</span>) dan mendaftarkan menu
              perintah. Wajib ditekan sekali setelah env diisi — sebelum itu bot tidak menerima pesan.
            </p>
            <p className="text-xs leading-relaxed text-zinc-500">
              Perintah bot: <span className="font-mono text-zinc-300">BIND KODE</span> ·{' '}
              <span className="font-mono text-zinc-300">SIMPAN NOMOR</span> ·{' '}
              <span className="font-mono text-zinc-300">STATUS</span> ·{' '}
              <span className="font-mono text-zinc-300">BATAL</span> ·{' '}
              <span className="font-mono text-zinc-300">UNBIND</span>. Perintah pengubah data hanya untuk admin
              (env <span className="font-mono text-zinc-300">TELEGRAM_ADMIN_IDS</span> atau admin grup). Bot
              butuh env <span className="font-mono text-zinc-300">TELEGRAM_BOT_TOKEN</span> atau{' '}
              <span className="font-mono text-zinc-300">WHATSAPP_TOKEN + WHATSAPP_PHONE_NUMBER_ID</span> di Vercel.
            </p>
          </CardContent>
        </Card>

        {/* Daftar slot online (Telegram): jadwal, QRIS, pendaftar, Terima/Tolak */}
        <SlotAdmin
          tournaments={tournaments}
          selectedTournamentId={tournamentId}
          onDataChanged={onDataChanged}
        />

        {/* Match terhapus (soft delete) */}
        <Card className="glass rounded-2xl border-white/10">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <Trash2 className="h-5 w-5 text-amber-300" />
              Match Terhapus
              <Badge variant="secondary" className="border border-amber-300/25 bg-amber-400/10 text-amber-200">
                {deletedMatches.length}
              </Badge>
            </CardTitle>
            <CardDescription className="text-zinc-400">
              Menghapus match kini hanya menyembunyikannya — data bisa dipulihkan bila terlanjur salah.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {deletedMatches.length === 0 ? (
              <p className="text-xs text-zinc-500">Tidak ada match terhapus di seri ini.</p>
            ) : (
              deletedMatches.map((m) => (
                <div
                  key={m.matchNumber}
                  className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-black/30 px-3 py-2.5"
                >
                  <div className="min-w-0 text-xs text-zinc-400">
                    <span className="font-black text-zinc-200">Match {m.matchNumber}</span>
                    {m.deletedAt && (
                      <span className="ml-2">
                        dihapus{' '}
                        {new Date(m.deletedAt).toLocaleString('id-ID', {
                          day: 'numeric',
                          month: 'short',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                        {m.deletedBy ? ` oleh ${m.deletedBy}` : ''}
                      </span>
                    )}
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={restoring !== null || locked}
                    onClick={() => void restoreMatch(m.matchNumber)}
                    className="rounded-full border-emerald-400/30 bg-emerald-400/10 text-emerald-300 hover:bg-emerald-400/20 hover:text-emerald-200"
                  >
                    {restoring === m.matchNumber ? (
                      <RefreshCcw className="mr-1.5 h-4 w-4 animate-spin" />
                    ) : (
                      <Undo2 className="mr-1.5 h-4 w-4" />
                    )}
                    Pulihkan
                  </Button>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        {/* Alat panitia & data */}
        <Card className="glass rounded-2xl border-white/10">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <KeyRound className="h-5 w-5 text-amber-300" />
              Panitia & Data
            </CardTitle>
            <CardDescription className="text-zinc-400">
              Halaman rahasia <span className="text-amber-200">/scorer</span> untuk
              panitia input skor tanpa login admin — tidak tampil di menu publik dan
              hanya bisa dibuka pakai kode.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex gap-2">
              <Input
                value={scorerCodeDraft}
                onChange={(e) => setScorerCodeDraft(e.target.value)}
                placeholder="Kode akses panitia"
                aria-label="Kode akses panitia"
                className="border-white/10 bg-black/40 font-mono text-sm text-zinc-100 placeholder:text-zinc-600 focus-visible:ring-amber-300/40"
              />
              <Button
                onClick={saveScorerCode}
                disabled={savingCode}
                size="sm"
                className="btn-gold shrink-0 rounded-full border-0 font-black"
              >
                {savingCode ? '...' : 'Simpan'}
              </Button>
            </div>
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={copyScorerLink}
                className="flex-1 rounded-full border-white/15 bg-white/[0.03] text-zinc-200 hover:bg-white/10 hover:text-white"
              >
                <Copy className="mr-1.5 h-3.5 w-3.5" />
                Salin Tautan /scorer
              </Button>
              <Button
                variant="outline"
                size="sm"
                asChild
                className="flex-1 rounded-full border-white/15 bg-white/[0.03] text-zinc-200 hover:bg-white/10 hover:text-white"
              >
                <a
                  href={`/api/backup?tournamentId=${encodeURIComponent(tournamentId)}`}
                  download
                >
                  <FileDown className="mr-1.5 h-3.5 w-3.5" />
                  Backup JSON
                </a>
              </Button>
            </div>
            <p className="text-xs leading-relaxed text-zinc-500">
              Backup JSON berisi seluruh match, roster, dan riwayat versi seri
              aktif — simpan sebagai arsip atau untuk pemindahan data.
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
                {matches.map((m) => {
                  const mLogs = matchLogs(m.matchNumber)
                  return (
                    <div
                      key={m.id}
                      className="rounded-lg border border-white/10 bg-black/30 px-3 py-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-zinc-100">
                            Match {m.matchNumber}
                          </p>
                          <p className="text-xs text-zinc-500">
                            {m.results.length} tim ·{' '}
                            {m.results.reduce((acc, r) => acc + r.kills, 0)} kill
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 text-zinc-400 hover:bg-amber-400/10 hover:text-amber-200"
                            onClick={() => editMatch(m)}
                            aria-label={`Edit match ${m.matchNumber}`}
                            title="Edit hasil match ini"
                          >
                            <Pencil className="h-4 w-4" />
                          </Button>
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
                      </div>

                      {/* Riwayat versi match (siapa ubah apa, kapan) */}
                      {mLogs.length > 0 && (
                        <details className="mt-1.5 border-t border-white/5 pt-1.5">
                          <summary className="cursor-pointer list-none text-[11px] font-bold text-zinc-500 transition-colors hover:text-amber-200 [&::-webkit-details-marker]:hidden">
                            Riwayat versi ({mLogs.length})
                          </summary>
                          <ul className="lux-scroll mt-1.5 max-h-40 space-y-1.5 overflow-y-auto pr-1">
                            {mLogs.map((l) => (
                              <li
                                key={l.id}
                                className="rounded-md border border-white/8 bg-black/20 px-2 py-1.5 text-[11px] leading-relaxed"
                              >
                                <span
                                  className={`font-black ${
                                    l.action === 'DELETE'
                                      ? 'text-red-400'
                                      : l.action === 'UPDATE'
                                        ? 'text-amber-300'
                                        : 'text-emerald-400'
                                  }`}
                                >
                                  {l.action === 'CREATE'
                                    ? 'DIBUAT'
                                    : l.action === 'UPDATE'
                                      ? 'DIUBAH'
                                      : 'DIHAPUS'}
                                </span>{' '}
                                <span className="text-zinc-400">{l.actor}</span>
                                {' · '}
                                <span className="text-zinc-500">
                                  {new Date(l.createdAt).toLocaleString('id-ID', {
                                    day: '2-digit',
                                    month: 'short',
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  })}
                                </span>
                                <p className="mt-0.5 break-words text-zinc-400">
                                  {logDiffSummary(l)}
                                </p>
                              </li>
                            ))}
                          </ul>
                        </details>
                      )}
                    </div>
                  )
                })}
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

// ---------------- Ringkasan perubahan antar versi ----------------
type SnapshotRow = { rank: number; teamName: string; kills: number }

function parseSnap(s: string | null): SnapshotRow[] | null {
  if (!s) return null
  try {
    const arr = JSON.parse(s)
    return Array.isArray(arr) ? arr : null
  } catch {
    return null
  }
}

function logDiffSummary(log: MatchLogEntry): string {
  const before = parseSnap(log.before)
  const after = parseSnap(log.after)
  if (log.action === 'CREATE') return `Match dibuat — ${after?.length ?? 0} tim tersimpan.`
  if (log.action === 'DELETE') return `Match dihapus — ${before?.length ?? 0} tim (snapshot tercatat).`
  if (!before || !after) return 'Data diperbarui.'

  const key = (n: string) => n.trim().toLowerCase()
  const bMap = new Map(before.map((r) => [key(r.teamName), r]))
  const parts: string[] = []

  for (const a of after) {
    const b = bMap.get(key(a.teamName))
    if (!b) {
      parts.push(`+ ${a.teamName} (R${a.rank}, ${a.kills}K)`)
      continue
    }
    const changes: string[] = []
    if (b.kills !== a.kills) changes.push(`K ${b.kills}\u2192${a.kills}`)
    if (b.rank !== a.rank) changes.push(`R ${b.rank}\u2192${a.rank}`)
    if (changes.length) parts.push(`${a.teamName}: ${changes.join(', ')}`)
    bMap.delete(key(a.teamName))
  }
  for (const [, b] of bMap) parts.push(`- ${b.teamName} dihapus`)

  return parts.length > 0 ? parts.join(' · ') : 'Disimpan ulang tanpa perubahan data.'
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
