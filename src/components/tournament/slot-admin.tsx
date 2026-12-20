'use client'

import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import {
  Check,
  ChevronDown,
  ChevronUp,
  LoaderCircle,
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
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Separator } from '@/components/ui/separator'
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
  dailyTier: number | null
  gateMessage: string | null
  maxSlots: number
  fee: number
  status: 'BUKA' | 'TUTUP'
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
  gameMode: 'BR' | 'CS'
  status: string
  code: string
  heldUntil: string | null
  overQuota: boolean
  allocationNotice: string | null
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
  dailyEnabled: boolean
  dailyTournamentId: string | null
  dailySlotTime: string
  dailyGameMode: 'BR' | 'CS'
  dailyFee: number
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

export function SlotAdmin({ tournaments, selectedTournamentId, onDataChanged }: SlotAdminProps) {
  const { toast } = useToast()
  const [loading, setLoading] = useState(true)
  const [schedules, setSchedules] = useState<ScheduleView[]>([])
  const [filterTournament, setFilterTournament] = useState('')

  // Pengaturan umum. `saved` = nilai yang sudah tersimpan di server;
  // `qrisDraft` undefined = gambar QRIS tidak berubah.
  const [saved, setSaved] = useState<OverviewConfig>({
    merchantName: '',
    hasQris: false,
    holdMinutes: 30,
    maxPerUser: 0,
    dailyEnabled: false,
    dailyTournamentId: null,
    dailySlotTime: '20:00',
    dailyGameMode: 'BR',
    dailyFee: 0,
  })
  const [merchantDraft, setMerchantDraft] = useState('')
  const [qrisImage, setQrisImage] = useState<string | null>(null)
  const [qrisDraft, setQrisDraft] = useState<string | null | undefined>(undefined)
  const [holdMinutes, setHoldMinutes] = useState('30')
  const [maxPerUser, setMaxPerUser] = useState('0')
  const [dailyEnabled, setDailyEnabled] = useState(false)
  const [dailyTournamentId, setDailyTournamentId] = useState('')
  const [dailySlotTime, setDailySlotTime] = useState('20:00')
  const [dailyGameMode, setDailyGameMode] = useState<'BR' | 'CS'>('BR')
  const [dailyFee, setDailyFee] = useState('')
  const [savingConfig, setSavingConfig] = useState(false)
  const [qrisBusy, setQrisBusy] = useState(false)
  const qrisInputRef = useRef<HTMLInputElement>(null)
  const primedRef = useRef(false)

  // Form jadwal baru
  const [formTournament, setFormTournament] = useState(selectedTournamentId)
  const [formDate, setFormDate] = useState(todayWib())
  const [formTime, setFormTime] = useState('20:00')
  const [formCode, setFormCode] = useState('')
  const [formMode, setFormMode] = useState<'BR' | 'CS'>('BR')
  const [formMax, setFormMax] = useState('12')
  const [formFee, setFormFee] = useState('')
  const [adding, setAdding] = useState(false)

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
          api<{ config: OverviewConfig; schedules: ScheduleView[] }>('/api/admin/slots'),
          api<ConfigView>('/api/admin/slots/config'),
        ])
        setSchedules(overview.schedules)
        setSaved({ ...overview.config, ...config })
        setQrisImage(config.qrisImage || null)
        // Jangan menimpa isian yang belum disimpan saat muat ulang otomatis
        if (!primedRef.current || options.resetDrafts) {
          primedRef.current = true
          setMerchantDraft(overview.config.merchantName)
          setHoldMinutes(String(overview.config.holdMinutes))
          setMaxPerUser(String(overview.config.maxPerUser))
          setDailyEnabled(config.dailyEnabled)
          setDailyTournamentId(config.dailyTournamentId ?? '')
          setDailySlotTime(config.dailySlotTime)
          setDailyGameMode(config.dailyGameMode)
          setDailyFee(String(config.dailyFee || ''))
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

  useEffect(() => {
    setFormTournament(selectedTournamentId)
  }, [selectedTournamentId])

  const configDirty =
    merchantDraft.trim() !== saved.merchantName ||
    Number(holdMinutes) !== saved.holdMinutes ||
    Number(maxPerUser) !== saved.maxPerUser ||
    dailyEnabled !== saved.dailyEnabled ||
    dailyTournamentId !== (saved.dailyTournamentId ?? '') ||
    dailySlotTime !== saved.dailySlotTime ||
    dailyGameMode !== saved.dailyGameMode ||
    Number(dailyFee || 0) !== saved.dailyFee ||
    qrisDraft !== undefined

  async function saveConfig() {
    setSavingConfig(true)
    try {
      const body: Record<string, unknown> = {
        merchantName: merchantDraft.trim(),
        holdMinutes: Number(holdMinutes),
        maxPerUser: Number(maxPerUser),
        dailyEnabled,
        dailyTournamentId: dailyTournamentId || null,
        dailySlotTime,
        dailyGameMode,
        dailyFee: Number(digitsOnly(dailyFee) || 0),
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

  async function addSchedule(event: FormEvent) {
    event.preventDefault()
    setAdding(true)
    try {
      const created = await api<ScheduleView>('/api/admin/slots/schedule', {
        method: 'POST',
        body: JSON.stringify({
          tournamentId: formTournament,
          slotDate: formDate,
          slotTime: formTime,
          code: formCode.trim(),
          gameMode: formMode,
          maxSlots: Number(formMax),
          fee: Number(digitsOnly(formFee) || 0),
        }),
      })
      setFormCode('')
      toast({
        title: 'Jadwal dibuat (masih TUTUP)',
        description: `${created.code} — tekan "Buka" agar peserta bisa mendaftar.`,
      })
      await load({ silent: true })
    } catch (error) {
      toast({ title: 'Gagal membuat jadwal', description: errorMessage(error) })
    } finally {
      setAdding(false)
    }
  }

  async function toggleSchedule(schedule: ScheduleView) {
    setScheduleBusyId(schedule.id)
    try {
      const updated = await api<ScheduleView>(`/api/admin/slots/schedule/${schedule.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: schedule.status === 'BUKA' ? 'TUTUP' : 'BUKA' }),
      })
      setSchedules((list) => list.map((item) => (item.id === updated.id ? updated : item)))
      toast({
        title: updated.status === 'BUKA' ? 'Jadwal dibuka' : 'Jadwal ditutup',
        description: `${updated.code} — ${whenText(updated.slotDate, updated.slotTime)}`,
      })
    } catch (error) {
      toast({ title: 'Gagal mengubah jadwal', description: errorMessage(error) })
    } finally {
      setScheduleBusyId('')
    }
  }

  async function removeSchedule() {
    const target = deleteTarget
    if (!target) return
    setScheduleBusyId(target.id)
    try {
      await api<{ ok: true }>(`/api/admin/slots/schedule/${target.id}`, { method: 'DELETE' })
      setDeleteTarget(null)
      if (openIdRef.current === target.id) {
        openIdRef.current = null
        setOpenId(null)
        setRegistrations(null)
      }
      toast({ title: 'Jadwal dihapus', description: target.code })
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

  const formTournamentInfo = tournaments.find((t) => t.id === formTournament)
  const formTournamentClosed = formTournamentInfo?.status === 'SELESAI'
  const feeDigits = digitsOnly(formFee)
  const qrisShown = qrisDraft === undefined ? qrisImage : qrisDraft
  const visibleSchedules = filterTournament
    ? schedules.filter((s) => s.tournamentId === filterTournament)
    : schedules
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
          Pendaftaran web memisahkan Battle Royal dan Clash Squad. Satu pendaftaran adalah satu tim dengan nomor WhatsApp perwakilan; kedua mode mengikuti pembayaran aktif. BR berkapasitas 12 tim dan CS 4 tim.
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
            <Field label="Waktu tahan slot (menit)" hint="Slot ditahan selama ini sambil menunggu bukti pembayaran (5–240 menit).">
              <Input
                value={holdMinutes}
                onChange={(e) => setHoldMinutes(digitsOnly(e.target.value))}
                inputMode="numeric"
                className={INPUT_CLASS}
              />
            </Field>
            <Field label="Batas slot aktif lintas jadwal" hint="0 = tanpa batas lintas jadwal; 1–5 = batas pendaftaran aktif per akun. Satu pendaftaran aktif per jadwal tetap berlaku.">
              <Input
                value={maxPerUser}
                onChange={(e) => setMaxPerUser(digitsOnly(e.target.value))}
                inputMode="numeric"
                className={INPUT_CLASS}
              />
            </Field>
          </div>

          <div className="space-y-3 rounded-xl border border-amber-300/20 bg-amber-300/[0.04] p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h4 className="text-sm font-bold text-amber-100">Siklus C-tier harian</h4>
                <p className="text-xs text-zinc-400">Pendaftaran tersedia 24 jam; urutan tier dan kuota direset pukul 00:00 WIB.</p>
              </div>
              <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-bold text-zinc-200">
                <input type="checkbox" checked={dailyEnabled} onChange={(e) => setDailyEnabled(e.target.checked)} className="h-4 w-4 accent-amber-400" />
                {dailyEnabled ? 'ON' : 'OFF'}
              </label>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Seri tujuan">
                <select value={dailyTournamentId} onChange={(e) => setDailyTournamentId(e.target.value)} className={`h-9 w-full rounded-md border px-3 text-sm ${INPUT_CLASS}`}>
                  <option value="">— pilih seri —</option>
                  {tournaments.filter((t) => t.status !== 'SELESAI').map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
              </Field>
              <Field label="Jam pertandingan (WIB)" hint="Jam pertandingan; formulir pendaftaran tetap terbuka 24 jam.">
                <Input type="time" value={dailySlotTime} onChange={(e) => setDailySlotTime(e.target.value)} className={INPUT_CLASS} />
              </Field>
              <Field label="Mode permainan">
                <select value={dailyGameMode} onChange={(e) => setDailyGameMode(e.target.value === 'CS' ? 'CS' : 'BR')} className={`h-9 w-full rounded-md border px-3 text-sm ${INPUT_CLASS}`}>
                  <option value="BR">Battle Royal — 12 tim per tier</option>
                  <option value="CS">Clash Squad — 4 tim per tier</option>
                </select>
              </Field>
              <Field label="Biaya per tim (Rp)">
                <Input value={dailyFee} onChange={(e) => setDailyFee(digitsOnly(e.target.value))} inputMode="numeric" placeholder="25000" className={INPUT_CLASS} />
              </Field>
            </div>
            {dailyEnabled ? <p className="text-xs text-emerald-200">ON — C1 tersedia sekarang; tier berikutnya terbuka mengikuti kapasitas pembayaran.</p> : <p className="text-xs text-zinc-400">OFF — peserta tidak dapat mendaftar ke siklus harian.</p>}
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

        {/* ---------- Tambah jadwal ---------- */}
        <section className="space-y-3">
          <h3 className="text-sm font-semibold text-amber-100">Buat jadwal slot</h3>
          <form onSubmit={(e) => void addSchedule(e)} className="space-y-3">
            <Field label="Seri tujuan" hint="Tim yang diterima masuk ke Daftar Tim Resmi seri ini.">
              <select
                value={formTournament}
                onChange={(e) => setFormTournament(e.target.value)}
                className={`h-9 w-full rounded-md border px-3 text-sm ${INPUT_CLASS}`}
              >
                <option value="">— pilih seri —</option>
                {tournaments.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                    {t.status === 'SELESAI' ? ' (sudah selesai)' : ''}
                  </option>
                ))}
              </select>
            </Field>
            {formTournamentClosed ? (
              <p className="rounded-lg border border-red-300/30 bg-red-400/10 px-3 py-2 text-xs text-red-200">
                Seri ini sudah selesai (SELESAI), jadi tidak bisa menerima pendaftaran slot.
              </p>
            ) : null}

            <Field label="Mode permainan">
              <select value={formMode} onChange={(e) => { const mode = e.target.value === 'CS' ? 'CS' : 'BR'; setFormMode(mode); setFormMax(mode === 'CS' ? '4' : '12') }} className={`h-9 w-full rounded-md border px-3 text-sm ${INPUT_CLASS}`}>
                <option value="BR">Battle Royal — 12 tim</option>
                <option value="CS">Clash Squad — 4 tim</option>
              </select>
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Tanggal">
                <Input
                  type="date"
                  value={formDate}
                  onChange={(e) => setFormDate(e.target.value)}
                  className={INPUT_CLASS}
                />
              </Field>
              <Field label="Jam (WIB)">
                <Input
                  type="time"
                  value={formTime}
                  onChange={(e) => setFormTime(e.target.value)}
                  className={INPUT_CLASS}
                />
              </Field>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <Field label="Kuota tim">
                <Input value={formMode === 'CS' ? '4 tim' : '12 tim'} readOnly aria-readonly="true" className={INPUT_CLASS} />
              </Field>
              <Field label="Biaya (Rp)" hint={feeDigits ? `= ${rupiah(Number(feeDigits))}` : 'Wajib diisi untuk BR dan CS.'}>
                <Input
                  value={formFee}
                  onChange={(e) => setFormFee(digitsOnly(e.target.value))}
                  inputMode="numeric"
                  min="1"
                  required
                  placeholder="25000"
                  className={INPUT_CLASS}
                />
              </Field>
            </div>

            <Field label="Kode jadwal" hint="Nama singkat yang tampil di tombol bot, contoh: 20:00 C1.">
              <Input
                value={formCode}
                onChange={(e) => setFormCode(e.target.value)}
                maxLength={40}
                placeholder="20:00 C1"
                className={INPUT_CLASS}
              />
            </Field>

            <Button
              type="submit"
              disabled={adding || !formTournament || formTournamentClosed}
              className="btn-gold w-full font-bold disabled:opacity-50"
            >
              {adding ? (
                <>
                  <LoaderCircle className="mr-2 h-4 w-4 animate-spin" />
                  Menambah...
                </>
              ) : (
                <>
                  <Ticket className="mr-2 h-4 w-4" />
                  Tambah jadwal
                </>
              )}
            </Button>
          </form>
        </section>

        <Separator className="bg-white/10" />

        {/* ---------- Daftar jadwal ---------- */}
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-amber-100">
              Jadwal
              {schedules.length > 0 ? <span className="ml-2 text-xs font-normal text-zinc-500">{schedules.length}</span> : null}
            </h3>
            <div className="flex items-center gap-2">
              <select
                value={filterTournament}
                onChange={(e) => setFilterTournament(e.target.value)}
                aria-label="Saring jadwal menurut seri"
                className={`h-9 rounded-md border px-2 text-xs ${INPUT_CLASS}`}
              >
                <option value="">Semua seri</option>
                {tournaments.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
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
              Belum ada jadwal slot. Buat jadwal lewat formulir di atas, lalu tekan Buka.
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
                        <p className="truncate text-base font-bold text-zinc-100">{schedule.dailyTier ? `C${schedule.dailyTier} · ${schedule.code}` : schedule.code}</p>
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
                        Terisi {schedule.taken}/{schedule.maxSlots}
                      </span>
                      <span className="mx-2 text-zinc-600">|</span>
                      <span className={schedule.remaining > 0 ? 'text-zinc-400' : 'text-red-300'}>
                        {schedule.remaining > 0 ? `Sisa ${schedule.remaining}` : 'PENUH'}
                      </span>
                    </p>
                    <p className="mt-1 text-xs text-zinc-500">
                      Menunggu bukti {schedule.waitingProof} · menunggu pengecekan {schedule.verifying} · diterima{' '}
                      {schedule.accepted}
                      {schedule.overQuota > 0 ? ` · di luar kuota ${schedule.overQuota}` : ''}
                    </p>

                    <div className="mt-3 flex flex-wrap gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={scheduleBusyId === schedule.id || schedule.dailyTier !== null}
                        onClick={() => void toggleSchedule(schedule)}
                        title={schedule.dailyTier !== null ? 'Status C-tier harian mengikuti pembayaran dan reset WIB secara otomatis.' : undefined}
                        className={
                          schedule.status === 'BUKA'
                            ? 'border-red-300/30 bg-black/30 text-red-200 hover:bg-red-400/10 hover:text-red-100'
                            : 'border-emerald-300/30 bg-black/30 text-emerald-200 hover:bg-emerald-400/10 hover:text-emerald-100'
                        }
                      >
                        {scheduleBusyId === schedule.id ? (
                          <LoaderCircle className="mr-2 h-4 w-4 animate-spin" />
                        ) : null}
                        {schedule.dailyTier !== null ? 'Otomatis' : schedule.status === 'BUKA' ? 'Tutup' : 'Buka'}
                      </Button>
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
                        disabled={schedule.taken + schedule.overQuota > 0 || scheduleBusyId === schedule.id}
                        onClick={() => setDeleteTarget(schedule)}
                        title={
                          schedule.taken + schedule.overQuota > 0
                            ? 'Jadwal yang sudah punya pendaftar tidak bisa dihapus; tutup saja.'
                            : 'Hapus jadwal'
                        }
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
                                    <p className="text-xs text-zinc-400">WhatsApp: {reg.whatsappNumber ?? 'Belum diisi'}</p>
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
                                {reg.allocationNotice ? <p className="mt-2 rounded-md border border-amber-300/20 bg-amber-300/5 px-3 py-2 text-xs text-amber-100">{reg.allocationNotice}</p> : null}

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
              {deleteTarget ? `${deleteTarget.code} — ${whenText(deleteTarget.slotDate, deleteTarget.slotTime)}.` : ''}
              Jadwal yang sudah punya pendaftar tidak bisa dihapus.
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
