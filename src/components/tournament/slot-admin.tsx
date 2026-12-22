'use client'

import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import {
  Check,
  ChevronDown,
  ChevronUp,
  CalendarX2,
  Clock,
  LoaderCircle,
  Plus,
  QrCode,
  RefreshCcw,
  Ticket,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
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
} from '@/components/ui/alert-dialog'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Separator } from '@/components/ui/separator'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { useToast } from '@/hooks/use-toast'
import { compressToDataUrl } from '@/lib/compress-image'
import type { TournamentInfo } from '@/app/page'

interface ScheduleView {
  id: string
  tournamentId: string
  gameMode: 'BR' | 'CS'
  tournamentName: string
  /** Pendaftaran yang memakai slot */
  taken: number
  verifying: number
  waitingProof: number
  accepted: number
  /** Bukti masuk saat slot penuh */
  overQuota: number
  remaining: number
  slotDate: string
  slotTime: string
  code: string
  maxSlots: number
  fee: number
  status: 'BUKA' | 'TUTUP'
  cycleId: string | null
}

/** Siklus harian: jadwal dibuat otomatis tiap hari dari sini */
interface CycleView {
  id: string
  code: string
  gameMode: 'BR' | 'CS'
  maxSlots: number
  fee: number
  closedDates: string[]
  openHours: number[]
  openNow: boolean
}

interface RegistrationView {
  id: string
  scheduleId: string
  scheduleCode: string
  slotDate: string
  slotTime: string
  tournamentName: string
  teamName: string
  representative: string
  whatsappNumber: string | null
  groupWhatsappNumber?: string | null
  gameMode: 'BR' | 'CS'
  status: string
  code: string
  heldUntil: string | null
  overQuota: boolean
  hasProof: boolean
  proofSentAt: string | null
  decidedAt: string | null
  decidedBy: string | null
  rejectReason: string | null
  createdAt: string
  slotNumber: number
  maxSlots: number
  fee: number
  userName: string | null
  userHandle: string | null
  userId: string
  provider: string
}

interface SlotAdminProps {
  tournaments: TournamentInfo[]
  selectedTournamentId: string
  onDataChanged: () => Promise<void> | void
}

interface OverviewConfig {
  merchantName: string
  hasQris: boolean
  holdMinutes: number
  maxPerUser: number
}

interface ConfigView extends OverviewConfig {
  qrisImage: string | null
}

const STATUS_LABEL: Record<string, string> = {
  MENUNGGU_BUKTI: 'Menunggu bukti',
  MENUNGGU_VERIFIKASI: 'Menunggu pengecekan',
  DITERIMA: 'Diterima',
  DITOLAK: 'Ditolak',
  KEDALUWARSA: 'Kedaluwarsa',
  DIBATALKAN: 'Dibatalkan',
}

const STATUS_STYLE: Record<string, string> = {
  MENUNGGU_BUKTI: 'border-zinc-400/30 bg-zinc-400/10 text-zinc-200',
  MENUNGGU_VERIFIKASI: 'border-sky-300/30 bg-sky-400/10 text-sky-200',
  DITERIMA: 'border-emerald-300/30 bg-emerald-400/10 text-emerald-200',
  DITOLAK: 'border-red-300/30 bg-red-400/10 text-red-200',
  KEDALUWARSA: 'border-zinc-500/30 bg-zinc-500/10 text-zinc-400',
  DIBATALKAN: 'border-zinc-500/30 bg-zinc-500/10 text-zinc-400',
}

/** Sama seperti REJECT_REASONS di bot, supaya peserta melihat alasan yang identik */
const REJECT_OPTIONS = [
  { code: 'TIDAK_VALID', label: 'Bukti tidak valid' },
  { code: 'BELUM_MASUK', label: 'Pembayaran belum masuk' },
  { code: 'SALAH_NOMINAL', label: 'Salah nominal' },
  { code: 'SLOT_PENUH', label: 'Slot penuh' },
  { code: 'LAINNYA', label: 'Alasan lain (tulis sendiri)' },
]

const INPUT_CLASS =
  'border-white/10 bg-black/40 text-zinc-100 placeholder:text-zinc-600 focus-visible:ring-amber-300/40'

function rupiah(value: number): string {
  return `Rp${Number(value || 0).toLocaleString('id-ID')}`
}

function whenText(slotDate: string, slotTime: string): string {
  const d = new Date(`${slotDate}T00:00:00`)
  const day = Number.isNaN(d.getTime())
    ? slotDate
    : d.toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
  return `${day}, ${slotTime} WIB`
}

/** Jam WIB dari sebuah tanggal ISO; sertakan tanggalnya bila bukan hari ini */
function stampText(iso: string | null): string {
  if (!iso) return '-'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '-'
  return `${d.toLocaleString('id-ID', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Jakarta',
  })} WIB`
}

/** Tanggal hari ini menurut jam WIB (YYYY-MM-DD) */
function todayWib(): string {
  return new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10)
}

function errorMessage(error: unknown): string {
  return error instanceof Error && error.message ? error.message : 'Terjadi kesalahan. Coba lagi.'
}

function digitsOnly(value: string): string {
  return value.replace(/\D/g, '')
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    cache: 'no-store',
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
  })
  const data = (await res.json().catch(() => ({}))) as T & { error?: string }
  if (!res.ok) throw new Error(data.error || `Gagal memuat (HTTP ${res.status}).`)
  return data
}

function StatusBadge({ status }: { status: string }) {
  return (
    <Badge variant="outline" className={`text-[11px] ${STATUS_STYLE[status] ?? ''}`}>
      {STATUS_LABEL[status] ?? status}
    </Badge>
  )
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="space-y-1">
      <Label className="text-[11px] font-black uppercase tracking-[0.2em] text-amber-200/80">{label}</Label>
      {children}
      {hint ? <p className="text-xs text-zinc-500">{hint}</p> : null}
    </div>
  )
}

/** Pendaftaran berhenti 15 menit setelah jam main, mis. 20:00 → 20.15 */
function registrationCloseLabel(slotTime: string): string {
  const [h = 0, m = 0] = slotTime.split(':').map(Number)
  const total = Math.min(h * 60 + m + 15, 24 * 60 - 1)
  return `${String(Math.floor(total / 60)).padStart(2, '0')}.${String(total % 60).padStart(2, '0')}`
}

function addDaysStr(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

export function SlotAdmin({ onDataChanged }: SlotAdminProps) {
  const { toast } = useToast()
  const [loading, setLoading] = useState(true)
  const [schedules, setSchedules] = useState<ScheduleView[]>([])
  const [cycles, setCycles] = useState<CycleView[]>([])
  const [modeTab, setModeTab] = useState<'BR' | 'CS'>('BR')

  // Pengaturan umum. `saved` = nilai yang sudah tersimpan di server;
  // `qrisDraft` undefined = gambar QRIS tidak berubah.
  const [saved, setSaved] = useState<OverviewConfig>({
    merchantName: '',
    hasQris: false,
    holdMinutes: 0,
    maxPerUser: 0,
  })
  const [merchantDraft, setMerchantDraft] = useState('')
  const [qrisImage, setQrisImage] = useState<string | null>(null)
  const [qrisDraft, setQrisDraft] = useState<string | null | undefined>(undefined)
    const [maxPerUser, setMaxPerUser] = useState('0')
  const [savingConfig, setSavingConfig] = useState(false)
  const [qrisBusy, setQrisBusy] = useState(false)
  const qrisInputRef = useRef<HTMLInputElement>(null)
  const primedRef = useRef(false)

  // Siklus harian: form tambah + popup jam buka + popup tanggal tutup
  const [cycleDialog, setCycleDialog] = useState(false)
  const [cMode, setCMode] = useState<'BR' | 'CS'>('BR')
  const [cCode, setCCode] = useState('')
  const [cFormat, setCFormat] = useState('')
  const [cFee, setCFee] = useState('')
  const [creatingCycle, setCreatingCycle] = useState(false)
  const [datesTarget, setDatesTarget] = useState<CycleView | null>(null)
  const [datesDraft, setDatesDraft] = useState<string[]>([])
  const [dateInput, setDateInput] = useState(todayWib())
  const [savingCycle, setSavingCycle] = useState(false)
  const [deleteCycleTarget, setDeleteCycleTarget] = useState<CycleView | null>(null)
  const [hoursDrafts, setHoursDrafts] = useState<Record<string, number[]>>({})

  // Pendaftar + putusan
  const [openId, setOpenId] = useState<string | null>(null)
  const openIdRef = useRef<string | null>(null)
  const [registrations, setRegistrations] = useState<RegistrationView[] | null>(null)
  const [loadingRegs, setLoadingRegs] = useState(false)
  const [busyId, setBusyId] = useState('')
  const [scheduleBusyId, setScheduleBusyId] = useState('')
  const [deleteTarget, setDeleteTarget] = useState<ScheduleView | null>(null)
  const [rejectTarget, setRejectTarget] = useState<RegistrationView | null>(null)
  const [rejectCode, setRejectCode] = useState(REJECT_OPTIONS[0]!.code)
  const [rejectText, setRejectText] = useState('')

  const loadRegistrations = useCallback(async (scheduleId: string, silent = false) => {
    if (!silent) setLoadingRegs(true)
    try {
      const data = await api<{ registrations: RegistrationView[] }>(
        `/api/admin/slots/registrations?scheduleId=${encodeURIComponent(scheduleId)}`
      )
      if (openIdRef.current === scheduleId) setRegistrations(data.registrations)
    } catch (error) {
      toast({ title: 'Gagal memuat pendaftar', description: errorMessage(error) })
    } finally {
      setLoadingRegs(false)
    }
  }, [toast])

  const load = useCallback(
    async (options: { silent?: boolean; resetDrafts?: boolean } = {}) => {
      if (!options.silent) setLoading(true)
      try {
        const [overview, config] = await Promise.all([
          api<{ config: OverviewConfig; schedules: ScheduleView[]; cycles?: CycleView[] }>('/api/admin/slots'),
          api<ConfigView>('/api/admin/slots/config'),
        ])
        setSchedules(overview.schedules)
        const nextCycles = overview.cycles ?? []
        setCycles(nextCycles)
        setHoursDrafts((current) => {
          const next: Record<string, number[]> = {}
          for (const cycle of nextCycles) {
            next[cycle.id] = options.resetDrafts || !current[cycle.id] ? cycle.openHours : current[cycle.id]!
          }
          return next
        })
        setSaved(overview.config)
        setQrisImage(config.qrisImage || null)
        // Jangan menimpa isian yang belum disimpan saat muat ulang otomatis
        if (!primedRef.current || options.resetDrafts) {
          primedRef.current = true
          setMerchantDraft(overview.config.merchantName)
          setMaxPerUser(String(overview.config.maxPerUser))
        }
        if (openIdRef.current) await loadRegistrations(openIdRef.current, true)
      } catch (error) {
        toast({ title: 'Gagal memuat daftar slot', description: errorMessage(error) })
      } finally {
        setLoading(false)
      }
    },
    [loadRegistrations, toast]
  )

  // Muat pertama kali, lalu segarkan tiap 30 detik selama layar terlihat
  useEffect(() => {
    void load()
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void load({ silent: true })
    }, 30_000)
    return () => clearInterval(timer)
  }, [load])

  const configDirty =
    merchantDraft.trim() !== saved.merchantName ||
    Number(maxPerUser) !== saved.maxPerUser ||
    qrisDraft !== undefined

  async function saveConfig() {
    setSavingConfig(true)
    try {
      const body: Record<string, unknown> = {
        merchantName: merchantDraft.trim(),
        maxPerUser: Number(maxPerUser),
      }
      if (qrisDraft !== undefined) body.qrisImage = qrisDraft
      const result = await api<ConfigView>('/api/admin/slots/config', {
        method: 'PUT',
        body: JSON.stringify(body),
      })
      setQrisDraft(undefined)
      toast({
        title: 'Pengaturan disimpan',
        description: result.hasQris
          ? 'QRIS siap dikirim ke peserta saat mendaftar.'
          : 'Belum ada QRIS — peserta tidak akan menerima gambar pembayaran.',
      })
      await load({ silent: true, resetDrafts: true })
    } catch (error) {
      toast({ title: 'Gagal menyimpan pengaturan', description: errorMessage(error) })
    } finally {
      setSavingConfig(false)
    }
  }

  async function pickQris(file: File | undefined) {
    if (!file) return
    setQrisBusy(true)
    try {
      setQrisDraft(await compressToDataUrl(file))
    } catch {
      toast({ title: 'Gambar tidak bisa dibaca', description: 'Pakai gambar PNG, JPG, atau WEBP.' })
    } finally {
      setQrisBusy(false)
    }
  }

  async function addCycle(event: FormEvent) {
    event.preventDefault()
    setCreatingCycle(true)
    try {
      const created = await api<CycleView>('/api/admin/slots/cycle', {
        method: 'POST',
        body: JSON.stringify({
          gameMode: cMode,
          code: cCode.trim(),
          format: cMode === 'CS' && cFormat ? cFormat : undefined,
          fee: Number(digitsOnly(cFee) || 0),
        }),
      })
      setCycleDialog(false)
      setCCode('')
      toast({
        title: 'Siklus dibuat',
        description: `${created.code} — jadwal dan seri otomatis dibuat tiap hari.`,
      })
      await load({ silent: true })
      void onDataChanged()
    } catch (error) {
      toast({ title: 'Gagal membuat siklus', description: errorMessage(error) })
    } finally {
      setCreatingCycle(false)
    }
  }

  async function patchCycle(cycle: CycleView, body: { closedDates?: string[]; openHours?: number[] }, doneTitle: string) {
    setSavingCycle(true)
    try {
      await api<CycleView>(`/api/admin/slots/cycle/${cycle.id}`, { method: 'PATCH', body: JSON.stringify(body) })
      if (body.openHours) setHoursDrafts((current) => ({ ...current, [cycle.id]: body.openHours! }))
      toast({ title: doneTitle, description: cycle.code })
      setDatesTarget(null)
      await load({ silent: true })
    } catch (error) {
      toast({ title: 'Gagal menyimpan siklus', description: errorMessage(error) })
    } finally {
      setSavingCycle(false)
    }
  }

  function hoursFor(cycle: CycleView): number[] {
    return hoursDrafts[cycle.id] ?? cycle.openHours
  }

  function hoursDirty(cycle: CycleView): boolean {
    return JSON.stringify(hoursFor(cycle)) !== JSON.stringify(cycle.openHours)
  }

  function toggleHour(cycle: CycleView, hour: number) {
    const current = hoursFor(cycle)
    const next = current.includes(hour) ? current.filter((value) => value !== hour) : [...current, hour].sort((a, b) => a - b)
    setHoursDrafts((drafts) => ({ ...drafts, [cycle.id]: next }))
  }

  function cancelHours(cycle: CycleView) {
    setHoursDrafts((drafts) => ({ ...drafts, [cycle.id]: cycle.openHours }))
  }

  async function removeCycle() {
    const target = deleteCycleTarget
    if (!target) return
    setSavingCycle(true)
    try {
      await api<{ ok: true }>(`/api/admin/slots/cycle/${target.id}`, { method: 'DELETE' })
      setDeleteCycleTarget(null)
      toast({ title: 'Siklus dihapus', description: target.code })
      await load({ silent: true })
    } catch (error) {
      toast({ title: 'Gagal menghapus siklus', description: errorMessage(error) })
    } finally {
      setSavingCycle(false)
    }
  }

  function openDatesDialog(cycle: CycleView) {
    setDatesDraft(cycle.closedDates)
    setDateInput(todayWib())
    setDatesTarget(cycle)
  }

  function addDraftDate(value: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return
    setDatesDraft((list) => (list.includes(value) ? list : [...list, value].sort()))
  }

  async function removeSchedule() {
    const target = deleteTarget
    if (!target) return
    setScheduleBusyId(target.id)
    try {
      await api<{ ok: true; removedRegistrations: number }>(`/api/admin/slots/schedule/${target.id}`, { method: 'DELETE' })
      setDeleteTarget(null)
      if (openIdRef.current === target.id) {
        openIdRef.current = null
        setOpenId(null)
        setRegistrations(null)
      }
      toast({ title: 'Jadwal dihapus', description: `${target.code} beserta pendaftarnya.` })
      await load({ silent: true })
    } catch (error) {
      toast({ title: 'Gagal menghapus jadwal', description: errorMessage(error) })
    } finally {
      setScheduleBusyId('')
    }
  }

  async function toggleRegistrants(schedule: ScheduleView) {
    if (openIdRef.current === schedule.id) {
      openIdRef.current = null
      setOpenId(null)
      setRegistrations(null)
      return
    }
    openIdRef.current = schedule.id
    setOpenId(schedule.id)
    setRegistrations(null)
    await loadRegistrations(schedule.id)
  }

  /** Mengembalikan true bila putusan tersimpan. */
  async function decide(
    registration: RegistrationView,
    action: 'TERIMA' | 'TOLAK' | 'BATAL',
    reason?: string
  ): Promise<boolean> {
    setBusyId(registration.id)
    try {
      const data = await api<{ registration: RegistrationView; participantNotified: boolean }>(
        '/api/admin/slots/decision',
        {
          method: 'POST',
          body: JSON.stringify(reason ? { id: registration.id, action, reason } : { id: registration.id, action }),
        }
      )
      setRegistrations((list) =>
        list ? list.map((item) => (item.id === data.registration.id ? data.registration : item)) : list
      )
      const title =
        action === 'TERIMA' ? 'Pendaftaran diterima' : action === 'TOLAK' ? 'Pendaftaran ditolak' : 'Pendaftaran dibatalkan'
      const detail =
        action === 'TERIMA'
          ? data.registration.gameMode === 'CS'
            ? `Tim ${data.registration.teamName} diterima di sesi Clash Squad ${data.registration.tournamentName}; tidak masuk hitung poin Battle Royal.`
            : `Tim ${data.registration.teamName} masuk Daftar Tim Resmi seri ${data.registration.tournamentName}.`
          : 'Slot dibuka kembali.'
      toast({
        title,
        description: data.participantNotified
          ? `${detail} Peserta diberi tahu lewat bot.`
          : `${detail} Bot belum bisa menghubungi peserta — sampaikan secara manual.`,
      })
      if (action === 'TERIMA') void onDataChanged()
      await load({ silent: true })
      return true
    } catch (error) {
      toast({ title: 'Gagal memproses putusan', description: errorMessage(error) })
      return false
    } finally {
      setBusyId('')
    }
  }

  async function submitReject() {
    const target = rejectTarget
    if (!target) return
    const picked = REJECT_OPTIONS.find((option) => option.code === rejectCode)
    const reason = rejectCode === 'LAINNYA' ? rejectText.trim() : picked?.label ?? ''
    if (await decide(target, 'TOLAK', reason)) {
      setRejectTarget(null)
      setRejectText('')
      setRejectCode(REJECT_OPTIONS[0]!.code)
    }
  }

  const feeDigits = digitsOnly(cFee)
  const qrisShown = qrisDraft === undefined ? qrisImage : qrisDraft
  const visibleSchedules = schedules.filter((s) => s.gameMode === modeTab)
  const totalVerifying = schedules.reduce((sum, s) => sum + s.verifying + s.overQuota, 0)

  return (
    <Card className="glass rounded-2xl border-white/10" id="slot-admin">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <Ticket className="h-5 w-5 text-amber-300" />
          Daftar Slot Online
          {totalVerifying > 0 ? (
            <Badge className="border border-sky-300/30 bg-sky-400/15 text-sky-200">
              {totalVerifying} perlu dicek
            </Badge>
          ) : null}
        </CardTitle>
        <CardDescription className="text-zinc-400">
          Pendaftaran web memisahkan Battle Royal dan Clash Squad. Satu pendaftaran adalah satu tim dengan nomor WhatsApp perwakilan; kedua mode mengikuti pembayaran aktif. BR berkapasitas 12 tim dan CS 4 tim. Jadwal dan seri dibuat otomatis tiap hari dari siklus.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {/* ---------- Pengaturan ---------- */}
        <section className="space-y-3">
          <h3 className="text-sm font-semibold text-amber-100">Pengaturan pembayaran</h3>

          <Field label="Nama merchant / e-wallet" hint="Ditampilkan di bawah QRIS agar peserta tahu atas nama siapa transfer dibayar.">
            <Input
              value={merchantDraft}
              onChange={(e) => setMerchantDraft(e.target.value)}
              maxLength={40}
              placeholder="mis. DANA a.n. Nama Panitia"
              className={INPUT_CLASS}
            />
          </Field>

          <div className="space-y-1">
            <Label className="text-[11px] font-black uppercase tracking-[0.2em] text-amber-200/80">
              Gambar QRIS
            </Label>
            <p className="text-xs text-zinc-500">
              Gambar statis QRIS milik panitia (bukan payment gateway). Peserta scan, lalu mengirim foto bukti
              pembayaran.
            </p>
            <input
              ref={qrisInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(e) => {
                void pickQris(e.target.files?.[0])
                e.target.value = ''
              }}
            />
            {qrisShown ? (
              <div className="flex flex-col gap-3 rounded-xl border border-white/10 bg-black/40 p-3 sm:flex-row sm:items-center">
                <img
                  src={qrisShown}
                  alt="Pratinjau QRIS"
                  className="h-40 w-40 rounded-lg border border-white/10 object-contain bg-white"
                />
                <div className="min-w-0 flex-1 space-y-1 text-sm">
                  <p className="text-zinc-200">
                    {qrisDraft !== undefined ? 'Gambar baru — belum disimpan.' : 'QRIS tersimpan dan siap dipakai.'}
                  </p>
                  <p className="text-xs text-zinc-500">Ukuran gambar diperkecil otomatis saat disimpan.</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={qrisBusy}
                    onClick={() => qrisInputRef.current?.click()}
                    className="border-amber-300/30 bg-black/30 text-amber-200 hover:bg-amber-400/10 hover:text-amber-100"
                  >
                    {qrisBusy ? (
                      <>
                        <LoaderCircle className="mr-2 h-4 w-4 animate-spin" />
                        Memproses...
                      </>
                    ) : (
                      <>
                        <Upload className="mr-2 h-4 w-4" />
                        Ganti gambar
                      </>
                    )}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={qrisBusy}
                    onClick={() => setQrisDraft(null)}
                    className="border-red-300/30 bg-black/30 text-red-200 hover:bg-red-400/10 hover:text-red-100"
                  >
                    <X className="mr-2 h-4 w-4" />
                    Hapus QRIS
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-2 rounded-xl border border-dashed border-amber-300/30 bg-amber-400/5 p-4 sm:flex-row sm:items-center">
                <QrCode className="h-8 w-8 text-amber-200/70" />
                <div className="min-w-0 flex-1">
                  <p className="text-sm text-zinc-200">Belum ada QRIS.</p>
                  <p className="text-xs text-zinc-500">
                    Tanpa QRIS, peserta hanya menerima rincian biaya tanpa gambar untuk dipindai.
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={qrisBusy}
                  onClick={() => qrisInputRef.current?.click()}
                  className="border-amber-300/30 bg-black/30 text-amber-200 hover:bg-amber-400/10 hover:text-amber-100"
                >
                  <Upload className="mr-2 h-4 w-4" />
                  Unggah QRIS
                </Button>
              </div>
            )}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-emerald-300/20 bg-emerald-300/[0.04] px-3 py-2 text-sm text-emerald-200">
              Slot tidak ditahan sebelum pembayaran. Kuota baru dihitung saat pembayaran terverifikasi.
            </div>
            <Field label="Batas slot aktif lintas jadwal" hint="0 = tanpa batas lintas jadwal; 1–5 = batas pendaftaran aktif per akun. Satu pendaftaran aktif per jadwal tetap berlaku.">
              <Input
                value={maxPerUser}
                onChange={(e) => setMaxPerUser(digitsOnly(e.target.value))}
                inputMode="numeric"
                className={INPUT_CLASS}
              />
            </Field>
          </div>

          <Button
            type="button"
            onClick={() => void saveConfig()}
            disabled={savingConfig || !configDirty}
            className="btn-gold w-full font-bold disabled:opacity-50 sm:w-auto"
          >
            {savingConfig ? 'Menyimpan...' : 'Simpan pengaturan'}
          </Button>
        </section>

        <Separator className="bg-white/10" />

        {/* ---------- Siklus harian ---------- */}
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-amber-100">
              Siklus harian
              {cycles.length > 0 ? <span className="ml-2 text-xs font-normal text-zinc-500">{cycles.length}</span> : null}
            </h3>
            <Button
              type="button"
              size="sm"
              onClick={() => setCycleDialog(true)}
              className="btn-gold font-bold"
            >
              <Plus className="mr-1 h-4 w-4" />
              Tambah siklus
            </Button>
          </div>
          <p className="text-xs text-zinc-500">
            Siklus dibuat sekali. Tiap hari jadwal dan seri (khusus BR, untuk hitung poin) dibuat otomatis.
            Setiap siklus aktif di semua jam main. Tutup sesi tertentu lewat tombol jam (merah = tutup) atau pilih
            tanggal tutup untuk menutup seharian.
          </p>
          {cycles.length === 0 ? (
            <p className="rounded-xl border border-dashed border-white/10 px-4 py-6 text-center text-sm text-zinc-500">
              Belum ada siklus. Tekan Tambah siklus untuk membuat jadwal harian.
            </p>
          ) : (
            <ul className="space-y-2">
              {cycles.map((cycle) => (
                <li key={cycle.id} className="rounded-xl border border-white/10 bg-black/30 p-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-[10px] font-black uppercase tracking-[0.2em] text-amber-200">
                        {cycle.gameMode === 'BR' ? 'Battle Royal' : 'Clash Squad'}
                      </p>
                      <p className="truncate text-base font-bold text-zinc-100">{cycle.code}</p>
                      <p className="text-xs text-zinc-400">
                        {cycle.gameMode === 'CS' ? 'Batch harian C1, C2, C3, ...' : 'Aktif di semua jam main'} · {rupiah(cycle.fee)} · {cycle.maxSlots} tim
                      </p>
                    </div>
                    <Badge
                      variant="outline"
                      className={
                        cycle.openNow
                          ? 'border-emerald-300/30 bg-emerald-400/10 text-emerald-200'
                          : 'border-zinc-400/30 bg-zinc-400/10 text-zinc-300'
                      }
                    >
                      {cycle.openNow ? 'BUKA SEKARANG' : 'TUTUP SEKARANG'}
                    </Badge>
                  </div>
                  <p className="mt-3 text-xs font-semibold text-zinc-300">{cycle.gameMode === 'CS' ? 'Status pendaftaran CS' : 'Jam buka tiap sesi'}</p>
                  <p className="text-[11px] text-zinc-500">
                    {cycle.gameMode === 'CS'
                      ? 'CS tidak memakai jam. ON membuka antrean batch C1/C2/... untuk hari ini; OFF menutup pendaftaran CS.'
                      : 'Hijau = sesi buka, merah = sesi tutup. BR mengikuti jam main dan berhenti 15 menit setelah jam main.'}
                  </p>
                  <div className="mt-2 grid grid-cols-6 gap-1.5 sm:grid-cols-8 lg:grid-cols-12">
                    {Array.from({ length: cycle.gameMode === 'CS' ? 1 : 24 }, (_, index) => {
                      const hour = cycle.gameMode === 'CS' ? 0 : index
                      const on = hoursFor(cycle).includes(hour)
                      return (
                        <button
                          key={hour}
                          type="button"
                          disabled={savingCycle}
                          aria-pressed={on}
                          aria-label={cycle.gameMode === 'CS' ? `CS ${on ? 'buka' : 'tutup'}` : `Sesi ${String(hour).padStart(2, '0')}.00 ${on ? 'buka' : 'tutup'}`}
                          onClick={() => toggleHour(cycle, hour)}
                          className={`rounded-md border px-1 py-1.5 font-mono text-xs font-bold transition disabled:opacity-60 ${
                            on
                              ? 'border-emerald-300/40 bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/30'
                              : 'border-red-300/30 bg-red-500/10 text-red-300 hover:bg-red-500/20'
                          }`}
                        >
                          {cycle.gameMode === 'CS' ? (on ? 'CS ON' : 'CS OFF') : `${String(hour).padStart(2, '0')}.00`}
                        </button>
                      )
                    })}
                  </div>
                  {hoursDirty(cycle) ? (
                    <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-amber-300/20 bg-amber-300/5 p-2">
                      <span className="mr-auto text-xs text-amber-100">Perubahan jam belum disimpan.</span>
                      <Button
                        type="button"
                        size="sm"
                        className="btn-gold font-bold"
                        disabled={savingCycle}
                        onClick={() => void patchCycle(cycle, { openHours: hoursFor(cycle) }, 'Jam sesi disimpan')}
                      >
                        {savingCycle ? 'Menyimpan...' : cycle.gameMode === 'CS' ? 'Simpan status CS' : 'Simpan jam'}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={savingCycle}
                        onClick={() => cancelHours(cycle)}
                        className="border-white/10 bg-black/30 text-zinc-200 hover:bg-white/5 hover:text-white"
                      >
                        Batal
                      </Button>
                    </div>
                  ) : null}
                  <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-zinc-500">
                    <span>Tanggal tutup: {cycle.closedDates.length === 0 ? 'tidak ada' : `${cycle.closedDates.length} tanggal`}</span>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => openDatesDialog(cycle)}
                      className="border-white/10 bg-black/30 text-zinc-200 hover:bg-white/5 hover:text-white"
                    >
                      <CalendarX2 className="mr-2 h-4 w-4" />
                      Tanggal tutup
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      aria-label={`Hapus siklus ${cycle.code}`}
                      onClick={() => setDeleteCycleTarget(cycle)}
                      className="border-red-300/30 bg-black/30 text-red-200 hover:bg-red-400/10 hover:text-red-100"
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <Separator className="bg-white/10" />

        {/* ---------- Daftar jadwal ---------- */}
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-amber-100">
              Jadwal hari ini
              {visibleSchedules.length > 0 ? <span className="ml-2 text-xs font-normal text-zinc-500">{visibleSchedules.length}</span> : null}
            </h3>
            <div className="flex items-center gap-2">
              {(['BR', 'CS'] as const).map((mode) => {
                const count = schedules.filter((item) => item.gameMode === mode).length
                return (
                  <Button
                    key={mode}
                    type="button"
                    size="sm"
                    variant="outline"
                    aria-pressed={modeTab === mode}
                    onClick={() => setModeTab(mode)}
                    className={
                      modeTab === mode
                        ? 'border-amber-300/60 bg-amber-400/15 text-amber-100'
                        : 'border-white/10 bg-black/30 text-zinc-300 hover:bg-white/5 hover:text-white'
                    }
                  >
                    {mode === 'BR' ? 'Battle Royal' : 'Clash Squad'}
                    <span className="ml-1 text-xs text-zinc-500">{count}</span>
                  </Button>
                )
              })}
              <Button
                type="button"
                size="icon"
                variant="outline"
                aria-label="Muat ulang"
                onClick={() => void load({ silent: true, resetDrafts: true })}
                className="border-white/10 bg-black/30 text-zinc-300 hover:bg-white/5 hover:text-white"
              >
                <RefreshCcw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
              </Button>
            </div>
          </div>

          {loading && schedules.length === 0 ? (
            <p className="text-sm text-zinc-500">Memuat jadwal...</p>
          ) : visibleSchedules.length === 0 ? (
            <p className="rounded-xl border border-dashed border-white/10 px-4 py-6 text-center text-sm text-zinc-500">
              Belum ada jadwal {modeTab === 'BR' ? 'Battle Royal' : 'Clash Squad'}. Jadwal muncul otomatis dari siklus harian.
            </p>
          ) : (
            <ul className="space-y-3">
              {visibleSchedules.map((schedule) => {
                const isOpen = openId === schedule.id
                return (
                  <li key={schedule.id} className="rounded-xl border border-white/10 bg-black/30 p-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-[10px] font-black uppercase tracking-[0.25em] text-zinc-500">
                          {schedule.tournamentName}
                        </p>
                        <p className="text-[10px] font-black uppercase tracking-[0.2em] text-amber-200">{schedule.gameMode === 'BR' ? 'Battle Royal' : 'Clash Squad'}</p>
                        <p className="truncate text-base font-bold text-zinc-100">{schedule.code}</p>
                        <p className="text-xs text-zinc-400">{whenText(schedule.slotDate, schedule.slotTime)}</p>
                        <p className="mt-1 break-all font-mono text-[10px] text-zinc-500">ID jadwal bot: {schedule.id}</p>
                      </div>
                      <Badge
                        variant="outline"
                        className={
                          schedule.status === 'BUKA'
                            ? 'border-emerald-300/30 bg-emerald-400/10 text-emerald-200'
                            : 'border-zinc-400/30 bg-zinc-400/10 text-zinc-300'
                        }
                      >
                        {schedule.status === 'BUKA' ? 'BUKA' : 'TUTUP'}
                      </Badge>
                    </div>

                    <p className="mt-2 text-sm text-amber-200">
                      {schedule.fee > 0 ? rupiah(schedule.fee) : 'Gratis'}
                      <span className="mx-2 text-zinc-600">|</span>
                      <span className="text-zinc-200">
                        Pemain {schedule.accepted}/{schedule.maxSlots}
                      </span>
                      <span className="mx-2 text-zinc-600">|</span>
                      <span className={schedule.remaining > 0 ? 'text-zinc-400' : 'text-red-300'}>
                        {schedule.remaining > 0 ? `Sisa ${schedule.remaining}` : 'PENUH'}
                      </span>
                    </p>
                    <p className="mt-1 text-xs text-zinc-500">
                      Belum jadi pemain (ditahan): menunggu bukti {schedule.waitingProof} · menunggu pengecekan{' '}
                      {schedule.verifying} · pemain resmi (diterima) {schedule.accepted}
                      {schedule.overQuota > 0 ? ` · di luar kuota ${schedule.overQuota}` : ''}
                    </p>

                    <div className="mt-3 flex flex-wrap gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => void toggleRegistrants(schedule)}
                        aria-expanded={isOpen}
                        className="border-white/10 bg-black/30 text-zinc-200 hover:bg-white/5 hover:text-white"
                      >
                        {isOpen ? <ChevronUp className="mr-2 h-4 w-4" /> : <ChevronDown className="mr-2 h-4 w-4" />}
                        Pendaftar
                        <span className="text-xs text-zinc-500">(aktif {schedule.taken + schedule.overQuota})</span>
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={scheduleBusyId === schedule.id}
                        onClick={() => setDeleteTarget(schedule)}
                        title="Hapus jadwal beserta pendaftarnya"
                        aria-label={`Hapus jadwal ${schedule.code}`}
                        className="border-red-300/30 bg-black/30 text-red-200 hover:bg-red-400/10 hover:text-red-100 disabled:opacity-40"
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>

                    {isOpen ? (
                      <div className="mt-3 space-y-2 border-t border-white/10 pt-3">
                        {registrations === null || loadingRegs ? (
                          <p className="text-sm text-zinc-500">Memuat pendaftar...</p>
                        ) : registrations.length === 0 ? (
                          <p className="text-sm text-zinc-500">Belum ada pendaftar di jadwal ini.</p>
                        ) : (
                          <ul className="space-y-3">
                            {registrations.map((reg) => (
                              <li key={reg.id} className="rounded-lg border border-white/10 bg-black/40 p-3">
                                <div className="flex flex-wrap items-start justify-between gap-2">
                                  <div className="min-w-0">
                                    <p className="text-[10px] font-black uppercase tracking-[0.2em] text-zinc-500">
                                      {reg.overQuota ? 'Di luar kuota' : `Slot ${reg.slotNumber}`}
                                      {' · '}
                                      {reg.code}
                                    </p>
                                    <p className="truncate text-sm font-bold text-zinc-100">{reg.teamName}</p>
                                    <p className="text-xs text-zinc-400">Perwakilan: {reg.representative}</p>
                                    <p className="text-xs text-zinc-400">WhatsApp: {reg.whatsappNumber ?? 'Belum diisi'}{reg.groupWhatsappNumber ? ` · masuk grup: ${reg.groupWhatsappNumber}` : ''}</p>
                                  </div>
                                  <StatusBadge status={reg.status} />
                                </div>

                                <p className="mt-2 text-xs text-zinc-500">
                                  Pendaftar: {reg.userName ?? 'Tanpa nama'}
                                  {reg.userHandle ? ` (@${reg.userHandle})` : ''} · ID {reg.userId}
                                </p>
                                <p className="text-xs text-zinc-500">
                                  Daftar {stampText(reg.createdAt)}
                                  {reg.status === 'MENUNGGU_BUKTI' && reg.heldUntil
                                    ? ` · ditahan sampai ${stampText(reg.heldUntil)}`
                                    : ''}
                                  {reg.hasProof ? ` · bukti dikirim ${stampText(reg.proofSentAt)}` : ''}
                                </p>

                                {reg.status === 'DITOLAK' && reg.rejectReason ? (
                                  <p className="mt-2 rounded-md border border-red-300/20 bg-red-400/10 px-3 py-2 text-xs text-red-200">
                                    Alasan penolakan: {reg.rejectReason}
                                    {reg.decidedBy ? ` · oleh ${reg.decidedBy}` : ''}
                                  </p>
                                ) : null}

                                {reg.hasProof ? (
                                  <a
                                    href={`/api/admin/slots/proof?id=${encodeURIComponent(reg.id)}`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="mt-3 block overflow-hidden rounded-lg border border-white/10 bg-black/50"
                                  >
                                    <img
                                      src={`/api/admin/slots/proof?id=${encodeURIComponent(reg.id)}`}
                                      alt={`Bukti pembayaran ${reg.teamName}`}
                                      className="max-h-72 w-full object-contain"
                                    />
                                    <span className="block px-3 py-2 text-center text-xs text-amber-200">
                                      Ketuk untuk membuka gambar dalam ukuran penuh
                                    </span>
                                  </a>
                                ) : null}

                                {reg.overQuota ? (
                                  <p className="mt-2 rounded-md border border-amber-300/30 bg-amber-400/10 px-3 py-2 text-xs text-amber-200">
                                    Bukti masuk saat slot sudah penuh. Menerimanya membuat jadwal ini melebihi{' '}
                                    {reg.maxSlots} slot.
                                  </p>
                                ) : null}

                                {reg.status === 'MENUNGGU_VERIFIKASI' ? (
                                  <>
                                    <p className="mt-2 text-xs text-zinc-500">
                                      Cek mutasi rekening/QRIS dulu — bukti foto bisa dipalsukan.
                                    </p>
                                    <div className="mt-2 flex flex-wrap gap-2">
                                      <Button
                                        type="button"
                                        size="sm"
                                        disabled={busyId === reg.id}
                                        onClick={() => void decide(reg, 'TERIMA')}
                                        className="border border-emerald-300/40 bg-emerald-500/20 font-bold text-emerald-100 hover:bg-emerald-500/30"
                                      >
                                        {busyId === reg.id ? (
                                          <LoaderCircle className="mr-2 h-4 w-4 animate-spin" />
                                        ) : (
                                          <Check className="mr-2 h-4 w-4" />
                                        )}
                                        Terima
                                      </Button>
                                      <Button
                                        type="button"
                                        size="sm"
                                        disabled={busyId === reg.id}
                                        onClick={() => {
                                          setRejectCode(REJECT_OPTIONS[0]!.code)
                                          setRejectText('')
                                          setRejectTarget(reg)
                                        }}
                                        variant="outline"
                                        className="border-red-300/40 bg-black/30 text-red-200 hover:bg-red-400/10 hover:text-red-100"
                                      >
                                        Tolak
                                      </Button>
                                    </div>
                                  </>
                                ) : null}

                                {reg.status === 'MENUNGGU_BUKTI' ? (
                                  <div className="mt-2 flex flex-wrap gap-2">
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="outline"
                                      disabled={busyId === reg.id}
                                      onClick={() => void decide(reg, 'BATAL')}
                                      className="border-zinc-400/30 bg-black/30 text-zinc-300 hover:bg-white/5 hover:text-white"
                                    >
                                      Batalkan pendaftaran
                                    </Button>
                                  </div>
                                ) : null}
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    ) : null}
                  </li>
                )
              })}
            </ul>
          )}
        </section>
      </CardContent>

      {/* ---------- Konfirmasi hapus jadwal ---------- */}
      <AlertDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Hapus jadwal ini?</AlertDialogTitle>
            <AlertDialogDescription>
              {deleteTarget ? `${deleteTarget.code} — ${whenText(deleteTarget.slotDate, deleteTarget.slotTime)}. ` : ''}
              {deleteTarget && deleteTarget.taken + deleteTarget.overQuota > 0
                ? `${deleteTarget.taken + deleteTarget.overQuota} pendaftar aktif ikut terhapus permanen. `
                : ''}
              Tim BR yang sudah diterima tetap ada di Daftar Tim Resmi. Tindakan ini tidak bisa dibatalkan.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Batal</AlertDialogCancel>
            <AlertDialogAction
              disabled={scheduleBusyId === (deleteTarget?.id ?? '')}
              onClick={() => void removeSchedule()}
              className="bg-red-500/80 text-white hover:bg-red-500"
            >
              Hapus
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* ---------- Tambah siklus ---------- */}
      <Dialog open={cycleDialog} onOpenChange={setCycleDialog}>
        <DialogContent className="border-white/10 bg-[#0d0f16]">
          <DialogHeader>
            <DialogTitle>Tambah siklus harian</DialogTitle>
            <DialogDescription>
              Siklus selalu aktif di semua jam main; tidak perlu memilih jam. Jadwal dan seri dibuat otomatis tiap hari,
              pendaftaran tiap sesi berhenti 15 menit setelah jam mainnya. Sesi yang mau ditutup dimatikan (merah) di dalam siklus.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void addCycle(e)} className="space-y-3">
            <Field label="Mode permainan">
              <select
                value={cMode}
                onChange={(e) => setCMode(e.target.value === 'CS' ? 'CS' : 'BR')}
                className={`h-9 w-full rounded-md border px-3 text-sm ${INPUT_CLASS}`}
              >
                <option value="BR">Battle Royal — 12 tim (hitung poin)</option>
                <option value="CS">Clash Squad — 4 tim</option>
              </select>
            </Field>
            {cMode === 'CS' ? (
              <Field label="Format Clash Squad" hint="Tiap format menjadi antrean CS sendiri dengan kontrol ON/OFF. Pilih Semua format untuk membuat 1v1, 2v2, 3v3, dan 4v4 otomatis.">
                <select
                  value={cFormat}
                  onChange={(e) => setCFormat(e.target.value)}
                  className={`h-9 w-full rounded-md border px-3 text-sm ${INPUT_CLASS}`}
                >
                  <option value="">Semua format (1v1, 2v2, 3v3, 4v4 sekaligus)</option>
                  {['1v1', '2v2', '3v3', '4v4'].map((f) => (
                    <option key={f} value={f}>{f}</option>
                  ))}
                </select>
              </Field>
            ) : null}
            <div className="grid grid-cols-1 gap-3">
              <Field label="Biaya (Rp)" hint={feeDigits ? `= ${rupiah(Number(feeDigits))}` : undefined}>
                <Input
                  value={cFee}
                  onChange={(e) => setCFee(digitsOnly(e.target.value))}
                  inputMode="numeric"
                  required
                  placeholder="25000"
                  className={INPUT_CLASS}
                />
              </Field>
            </div>
            <Field label="Kode siklus" hint="Kosongkan untuk otomatis (mis. BR C1).">
              <Input
                value={cCode}
                onChange={(e) => setCCode(e.target.value)}
                maxLength={40}
                placeholder="BR C1"
                className={INPUT_CLASS}
              />
            </Field>
            <DialogFooter>
              <Button type="submit" disabled={creatingCycle || !cFee} className="btn-gold w-full font-bold sm:w-auto">
                {creatingCycle ? 'Menyimpan...' : 'Buat siklus'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* ---------- Tanggal tutup ---------- */}
      <Dialog open={datesTarget !== null} onOpenChange={(open) => { if (!open) setDatesTarget(null) }}>
        <DialogContent className="max-h-[90vh] overflow-y-auto border-white/10 bg-[#0d0f16]">
          <DialogHeader>
            <DialogTitle>Tanggal tutup {datesTarget?.code}</DialogTitle>
            <DialogDescription>
              Pada tanggal yang dipilih siklus ini tutup seharian. Hapus tanggalnya untuk membuka kembali.
            </DialogDescription>
          </DialogHeader>
          <div className="flex gap-2">
            <Input type="date" value={dateInput} onChange={(e) => setDateInput(e.target.value)} className={INPUT_CLASS} />
            <Button
              type="button"
              variant="outline"
              onClick={() => addDraftDate(dateInput)}
              className="shrink-0 border-amber-300/30 bg-black/30 text-amber-200 hover:bg-amber-400/10 hover:text-amber-100"
            >
              Tambah
            </Button>
          </div>
          <p className="text-xs text-zinc-400">Atau ketuk beberapa tanggal sekaligus (merah = tutup, ketuk lagi untuk membuka):</p>
          <div className="grid grid-cols-7 gap-1.5">
            {Array.from({ length: 42 }, (_, i) => {
              const d = addDaysStr(todayWib(), i)
              const closed = datesDraft.includes(d)
              return (
                <button
                  key={d}
                  type="button"
                  aria-pressed={closed}
                  onClick={() => setDatesDraft((list) => (closed ? list.filter((x) => x !== d) : [...list, d].sort()))}
                  className={`rounded-md border px-1 py-1.5 text-center text-[11px] leading-tight transition ${
                    closed
                      ? 'border-red-300/40 bg-red-500/20 text-red-200'
                      : 'border-white/10 bg-black/30 text-zinc-300 hover:bg-white/5'
                  }`}
                >
                  <span className="block text-[9px] uppercase text-zinc-500">
                    {new Date(`${d}T00:00:00Z`).toLocaleDateString('id-ID', { weekday: 'short', timeZone: 'UTC' })}
                  </span>
                  <span className="font-bold">{d.slice(8)}</span>
                  <span className="block text-[9px] text-zinc-500">
                    {new Date(`${d}T00:00:00Z`).toLocaleDateString('id-ID', { month: 'short', timeZone: 'UTC' })}
                  </span>
                </button>
              )
            })}
          </div>
          <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setDatesDraft([])}
            className="w-fit border-white/10 bg-black/30 text-zinc-300 hover:bg-white/5 hover:text-white"
          >
            Hapus semua tanggal
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => addDraftDate(todayWib())}
            className="w-fit border-white/10 bg-black/30 text-zinc-300 hover:bg-white/5 hover:text-white"
          >
            Tutup hari ini
          </Button>
          </div>
          {datesDraft.length === 0 ? (
            <p className="text-sm text-zinc-500">Belum ada tanggal tutup.</p>
          ) : (
            <ul className="flex flex-wrap gap-2">
              {datesDraft.map((date) => (
                <li
                  key={date}
                  className="flex items-center gap-1 rounded-full border border-white/10 bg-black/40 py-1 pl-3 pr-1 text-xs text-zinc-200"
                >
                  {whenText(date, '00:00').replace(', 00:00 WIB', '')}
                  <button
                    type="button"
                    aria-label={`Hapus tanggal ${date}`}
                    onClick={() => setDatesDraft((list) => list.filter((d) => d !== date))}
                    className="rounded-full p-1 text-zinc-400 hover:bg-white/10 hover:text-white"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <DialogFooter>
            <Button
              type="button"
              disabled={savingCycle || !datesTarget}
              onClick={() => datesTarget && void patchCycle(datesTarget, { closedDates: datesDraft }, 'Tanggal tutup disimpan')}
              className="btn-gold font-bold"
            >
              {savingCycle ? 'Menyimpan...' : 'Simpan'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ---------- Konfirmasi hapus siklus ---------- */}
      <AlertDialog open={deleteCycleTarget !== null} onOpenChange={(open) => { if (!open) setDeleteCycleTarget(null) }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Hapus siklus ini?</AlertDialogTitle>
            <AlertDialogDescription>
              {deleteCycleTarget ? `${deleteCycleTarget.code}. ` : ''}
              Jadwal berikutnya tidak dibuat lagi. Jadwal hari ini tanpa pendaftar ikut terhapus; yang sudah punya pendaftar
              ditutup dan bisa dihapus dari daftar jadwal.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Batal</AlertDialogCancel>
            <AlertDialogAction
              disabled={savingCycle}
              onClick={(event) => {
                event.preventDefault()
                void removeCycle()
              }}
              className="bg-red-500/80 text-white hover:bg-red-500"
            >
              Hapus
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* ---------- Konfirmasi tolak + alasan ---------- */}
      <AlertDialog
        open={rejectTarget !== null}
        onOpenChange={(open) => {
          if (!open) {
            setRejectTarget(null)
            setRejectText('')
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Tolak pendaftaran ini?</AlertDialogTitle>
            <AlertDialogDescription>
              {rejectTarget
                ? `Tim ${rejectTarget.teamName} (kode ${rejectTarget.code}). Slot dibuka kembali dan peserta menerima alasannya.`
                : ''}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="grid gap-2">
            {REJECT_OPTIONS.map((option) => {
              const selected = rejectCode === option.code
              return (
                <button
                  key={option.code}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setRejectCode(option.code)}
                  className={`rounded-md border px-3 py-2 text-left text-sm transition-colors ${
                    selected
                      ? 'border-amber-300/60 bg-amber-400/15 text-amber-100'
                      : 'border-white/10 bg-black/30 text-zinc-300 hover:bg-white/5'
                  }`}
                >
                  {option.label}
                </button>
              )
            })}
            {rejectCode === 'LAINNYA' ? (
              <Textarea
                value={rejectText}
                onChange={(e) => setRejectText(e.target.value)}
                maxLength={200}
                rows={3}
                placeholder="Tulis alasan singkat yang dipahami peserta"
                className={INPUT_CLASS}
              />
            ) : null}
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel>Batal</AlertDialogCancel>
            <AlertDialogAction
              disabled={
                busyId === (rejectTarget?.id ?? '') ||
                (rejectCode === 'LAINNYA' && rejectText.trim().length < 4)
              }
              onClick={(event) => {
                event.preventDefault()
                void submitReject()
              }}
              className="bg-red-500/80 text-white hover:bg-red-500"
            >
              Tolak
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  )
}
