'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  AlertCircle,
  CalendarDays,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  Info,
  RefreshCw,
  SearchCheck,
  Ticket,
  Upload,
  Users,
  X,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { useToast } from '@/hooks/use-toast'
import { compressToDataUrl } from '@/lib/compress-image'
import type { SlotScheduleView } from '@/lib/slot-service'

// ============================================================
// KATALOG DAFTAR SLOT (sisi publik website).
// Dipakai halaman utama (view default) dan halaman /daftar.
// Semua aturan kuota/tahan slot dihitung di server (slot-service);
// komponen ini hanya menampilkan dan mengirim permintaan.
// ============================================================

const STATUS_LABEL: Record<string, string> = {
  MENUNGGU_BUKTI: 'Menunggu pembayaran',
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

/** Pendaftaran yang dibaca peserta — bentuk dari /api/slots (tanpa data chat) */
interface SlotRegView {
  id: string
  code: string
  teamName: string
  representative: string
  gameMode: 'BR' | 'CS'
  status: string
  slotNumber: number
  overQuota: boolean
  hasProof: boolean
  proofSentAt: string | null
  decidedAt: string | null
  rejectReason: string | null
  heldUntil: string | null
  scheduleId: string
  scheduleCode: string
  slotDate: string
  slotTime: string
  tournamentId: string
  tournamentName: string
  fee: number
  createdAt: string
}

interface SlotConfigLite {
  merchantName: string
  hasQris: boolean
  holdMinutes: number
  maxPerUser: number
  paymentGateway: 'binderpay' | 'midtrans' | 'duitku' | 'ipaymu'
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    cache: 'no-store',
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  })
  const data = (await res.json().catch(() => ({}))) as T & { error?: string }
  if (!res.ok) throw new Error(data.error || `Gagal memuat (HTTP ${res.status}).`)
  return data
}

function formatRupiah(value: number): string {
  return new Intl.NumberFormat('id-ID').format(Math.max(0, Math.round(Number(value) || 0)))
}

/** "2026-12-09" → "Sel, 9 Des 2026" (zona WIB) */
function formatWibDate(slotDate: string): string {
  const d = new Date(`${slotDate}T00:00:00+07:00`)
  if (Number.isNaN(d.getTime())) return slotDate
  return new Intl.DateTimeFormat('id-ID', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Jakarta',
  }).format(d)
}

function scheduleWhen(gameMode: 'BR' | 'CS', slotDate: string, slotTime: string): string {
  return gameMode === 'CS' ? formatWibDate(slotDate) : `${formatWibDate(slotDate)} · ${slotTime} WIB`
}

function statusBadge(status: string) {
  return (
    <Badge variant="outline" className={`text-[11px] ${STATUS_STYLE[status] ?? ''}`}>
      {STATUS_LABEL[status] ?? status}
    </Badge>
  )
}

/** Mundur sampai waktu tahan slot habis (dipakai selama MENUNGGU_BUKTI) */
function Countdown({ until, onDone }: { until: string | null; onDone?: () => void }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  const msLeft = until ? new Date(until).getTime() - now : 0
  const done = msLeft <= 0
  useEffect(() => {
    if (done && until) onDone?.()
  }, [done])
  if (!until) return null
  const totalSec = Math.max(0, Math.floor(msLeft / 1000))
  const h = Math.floor(totalSec / 3600)
  const m = Math.floor((totalSec % 3600) / 60)
  const s = totalSec % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  return (
    <span className={`inline-flex items-center gap-1.5 font-mono text-sm font-bold ${done ? 'text-red-300' : 'text-amber-200'}`}>
      <Clock className="h-4 w-4" />
      {h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`}
    </span>
  )
}

export function SlotCatalog() {
  const router = useRouter()
  const { toast } = useToast()
  const [config, setConfig] = useState<SlotConfigLite | null>(null)
  const [schedules, setSchedules] = useState<SlotScheduleView[] | null>(null)
  const [selectedMode, setSelectedMode] = useState<'BR' | 'CS'>('BR')
  const [mine, setMine] = useState<SlotRegView[]>([])
  const [refreshing, setRefreshing] = useState(false)
  const [cancelTarget, setCancelTarget] = useState<SlotRegView | null>(null)
  const [cancelling, setCancelling] = useState(false)

  // Dialog daftar
  const [picked, setPicked] = useState<SlotScheduleView | null>(null)
  const [teamName, setTeamName] = useState('')
  const [representative, setRepresentative] = useState('')
  const [whatsappNumber, setWhatsappNumber] = useState('')
  const [useGroupNumber, setUseGroupNumber] = useState(false)
  const [groupNumber, setGroupNumber] = useState('')
  const [submitting, setSubmitting] = useState(false)
  // Data profil anggota untuk tombol "Isi dari profil"
  const [profile, setProfile] = useState<{ teamName: string | null; representative: string | null; whatsapp: string | null; whatsappVerifiedAt: string | null } | null>(null)

  useEffect(() => {
    let active = true
    fetch('/api/member/me', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => { if (active) setProfile(d.user ?? null) })
      .catch(() => { if (active) setProfile(null) })
    return () => { active = false }
  }, [])
  // Saat dialog daftar dibuka, isi otomatis dari profil. Nomor WhatsApp selalu mengikuti profil dan tidak bisa diubah.
  useEffect(() => {
    if (!picked || !profile) return
    setTeamName((v) => v || profile.teamName || '')
    setRepresentative((v) => v || profile.representative || '')
    setWhatsappNumber(profile.whatsapp ?? '')
  }, [picked, profile])
  const profileHasData = Boolean(profile?.teamName || profile?.representative || profile?.whatsapp)
  function fillFromProfile() {
    if (!profile) return
    if (profile.teamName) setTeamName(profile.teamName)
    if (profile.representative) setRepresentative(profile.representative)
    if (profile.whatsapp) setWhatsappNumber(profile.whatsapp)
  }

  // Dialog pembayaran setelah berhasil daftar
  const [payment, setPayment] = useState<{
    registration: SlotRegView
    holdMinutes: number
    fee: number
    merchantName: string
    qrisImage: string | null
    manualFallback: boolean
  } | null>(null)
  const [uploading, setUploading] = useState(false)
  const [creatingPayment, setCreatingPayment] = useState(false)
  const [checkingPaymentCode, setCheckingPaymentCode] = useState<string | null>(null)
  const [qr, setQr] = useState<{ url: string; content: string; total: number; fee: number; expiresAt: string; code: string } | null>(null)
  const [creatingQr, setCreatingQr] = useState(false)
  const paymentGatewayName = config?.paymentGateway === 'binderpay' ? 'BinderPay' : config?.paymentGateway === 'duitku' ? 'Duitku' : config?.paymentGateway === 'ipaymu' ? 'iPaymu' : 'Midtrans'
  const automaticGatewayActive = Boolean(config?.paymentGateway)
  /** Kode pendaftaran yang sedang menunggu file bukti dipilih (ref, bukan state, agar tidak race) */
  const uploadTargetRef = useRef<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  /** Satu input file tersembunyi untuk SEMUA tombol kirim bukti di halaman ini */
  function pickProofFile(code: string) {
    uploadTargetRef.current = code
    requestAnimationFrame(() => fileRef.current?.click())
  }

  // Cek status lewat kode
  const [checkOpen, setCheckOpen] = useState(false)
  const [checkCode, setCheckCode] = useState('')
  const [checkResult, setCheckResult] = useState<SlotRegView | null>(null)
  const [checking, setChecking] = useState(false)
  const [checkError, setCheckError] = useState('')

  const load = useCallback(async (showSpinner = false) => {
    if (showSpinner) setRefreshing(true)
    try {
      const [cat, my] = await Promise.all([
        api<{ config: SlotConfigLite; schedules: SlotScheduleView[] }>('/api/slots'),
        api<{ registrations: SlotRegView[] }>('/api/slots/my').catch(() => ({ registrations: [] as SlotRegView[] })),
      ])
      setConfig(cat.config)
      setSchedules(cat.schedules)
      setMine(my.registrations)
    } catch (error) {
      if (showSpinner) {
        toast({
          title: 'Gagal memuat katalog',
          description: error instanceof Error ? error.message : 'Coba lagi.',
        })
      }
    } finally {
      if (showSpinner) setRefreshing(false)
    }
  }, [toast])

  useEffect(() => {
    const initialLoad = window.setTimeout(() => load(true), 0)
    const timer = setInterval(() => load(), 30_000)
    return () => {
      window.clearTimeout(initialLoad)
      clearInterval(timer)
    }
  }, [load])

  const modeSchedules = useMemo(
    () => (schedules ?? []).filter((s) => s.gameMode === selectedMode),
    [schedules, selectedMode]
  )
  const openSchedules = useMemo(
    () => modeSchedules.filter((s) => s.status === 'BUKA'),
    [modeSchedules]
  )
  const closedSchedules = useMemo(
    () => modeSchedules.filter((s) => s.status !== 'BUKA'),
    [modeSchedules]
  )

  async function submitRegistration() {
    if (!picked) return
    if (!profile) {
      toast({ title: 'Masuk terlebih dahulu', description: 'Pendaftaran slot memerlukan akun anggota.' })
      router.push('/akun?next=/daftar')
      return
    }
    if (!profile.whatsappVerifiedAt) {
      toast({ title: 'Verifikasi WhatsApp dahulu', description: 'Buka profil, verifikasi nomor WA, lalu kembali untuk mendaftar.' })
      router.push('/profil')
      return
    }
    if (useGroupNumber && !groupNumber.trim()) {
      toast({ title: 'Isi nomor WhatsApp grup', description: 'Matikan tombol bila nomor profil saja yang dimasukkan ke grup.' })
      return
    }
    setSubmitting(true)
    try {
      const res = await api<{
        registration: SlotRegView
        holdMinutes: number
        fee: number
        merchantName: string
        qrisImage: string | null
        paymentGateway: 'binderpay' | 'midtrans' | 'duitku' | 'ipaymu'
      }>('/api/slots', {
        method: 'POST',
        body: JSON.stringify({
          scheduleId: picked.id,
          teamName,
          representative,
          whatsappNumber,
          groupWhatsappNumber: useGroupNumber ? groupNumber.trim() : undefined,
        }),
      })
      setPicked(null)
      setTeamName('')
      setRepresentative('')
      setWhatsappNumber('')
      setUseGroupNumber(false)
      setGroupNumber('')
      setPayment({
        registration: res.registration,
        holdMinutes: res.holdMinutes,
        fee: res.fee,
          merchantName: res.merchantName,
          qrisImage: res.qrisImage,
          manualFallback: false,
        })
      setQr(null)
      if (res.fee > 0 && res.paymentGateway === 'binderpay') {
        void payWithQris(res.registration.code)
      }
      await load()
    } catch (error) {
      toast({
        title: 'Gagal mendaftar',
        description: error instanceof Error ? error.message : 'Coba lagi.',
      })
    } finally {
      setSubmitting(false)
    }
  }

  async function uploadProof(code: string, file: File | undefined) {
    if (!file) {
      toast({ title: 'Pilih foto bukti dulu', description: 'Screenshot bukti transfer atau QRIS berhasil.' })
      return
    }
    setUploading(true)
    try {
      const dataUrl = await compressToDataUrl(file)
      await api('/api/slots/proof', { method: 'POST', body: JSON.stringify({ code, dataUrl }) })
      toast({ title: 'Bukti terkirim', description: 'Menunggu pengecekan panitia. Statusnya muncul di Daftar Saya.' })
      uploadTargetRef.current = null
      if (fileRef.current) fileRef.current.value = ''
      setPayment(null)
      await load()
    } catch (error) {
      toast({
        title: 'Gagal mengirim bukti',
        description: error instanceof Error ? error.message : 'Coba lagi.',
      })
    } finally {
      setUploading(false)
    }
  }

  async function payWithGateway() {
    const gateway = config?.paymentGateway ?? 'midtrans'
    const gatewayName = gateway === 'binderpay' ? 'BinderPay' : gateway === 'duitku' ? 'Duitku' : gateway === 'ipaymu' ? 'iPaymu' : 'Midtrans'
    if (!payment) return
    setCreatingPayment(true)
    try {
      const result = await api<{ paymentUrl: string }>(`/api/slots/${gateway}`, {
        method: 'POST',
        body: JSON.stringify({ code: payment.registration.code }),
      })
      window.location.assign(result.paymentUrl)
    } catch (error) {
      toast({
        title: `Belum bisa membuka checkout ${gatewayName}`,
        description: error instanceof Error ? error.message : 'Coba lagi.',
      })
    } finally {
      setCreatingPayment(false)
    }
  }

  async function payWithQris(code = payment?.registration.code) {
    if (!code) return
    setCreatingQr(true)
    try {
      const result = await api<{ qr: { url: string; content: string; total: number; fee: number; expiresAt: string } }>('/api/slots/binderpay', {
        method: 'POST',
        body: JSON.stringify({ code, method: 'qris' }),
      })
      setQr({ ...result.qr, code })
    } catch (error) {
      toast({ title: 'QRIS belum bisa dibuat', description: error instanceof Error ? error.message : 'Coba lagi.' })
    } finally {
      setCreatingQr(false)
    }
  }

  async function checkBinderPayPayment(code: string) {
    if (checkingPaymentCode) return
    setCheckingPaymentCode(code)
    try {
      const result = await api<{ registration: SlotRegView }>('/api/slots/binderpay/status', {
        method: 'POST', body: JSON.stringify({ code }),
      })
      await load()
      if (result.registration.status === 'DITERIMA' || result.registration.status === 'MENUNGGU_VERIFIKASI') {
        setQr(null)
        setPayment(null)
        toast({ title: 'Pembayaran terdeteksi', description: 'Status pendaftaran sudah diperbarui.' })
      } else {
        toast({ title: 'Status sudah diperiksa', description: 'Pembayaran belum terkonfirmasi. Jika sudah membayar, coba cek lagi sebentar.' })
      }
    } catch (error) {
      toast({ title: 'Belum dapat memeriksa pembayaran', description: error instanceof Error ? error.message : 'Coba beberapa saat lagi.' })
    } finally {
      setCheckingPaymentCode(null)
    }
  }

  // Selama QRIS tampil: cek status tiap 5 detik (endpoint ini juga mengonfirmasi ke BinderPay).
  useEffect(() => {
    if (!qr) return
    let stopped = false
    const timer = setInterval(async () => {
      try {
        const my = await api<{ registrations: SlotRegView[] }>('/api/slots/my')
        if (stopped) return
        const reg = my.registrations.find((item) => item.code === qr.code)
        if (reg && reg.status !== 'MENUNGGU_BUKTI') {
          stopped = true
          setQr(null)
          setPayment(null)
          setMine(my.registrations)
          toast({ title: 'Pembayaran berhasil', description: 'Pendaftaran kamu sedang diproses. Cek status di Daftar Saya.' })
          load()
        }
      } catch { /* abaikan, coba lagi 5 detik lagi */ }
    }, 5000)
    return () => { stopped = true; clearInterval(timer) }
  }, [qr, load, toast])

  async function checkMidtransPayment(code: string) {
    if (checkingPaymentCode) return
    setCheckingPaymentCode(code)
    try {
      const result = await api<{ registration: SlotRegView; providerStatus: string }>('/api/slots/midtrans/status', {
        method: 'POST',
        body: JSON.stringify({ code }),
      })
      await load()
      if (result.registration.status === 'DITERIMA') {
        toast({ title: 'Pembayaran berhasil', description: 'Midtrans mengonfirmasi pembayaran dan pendaftaran sudah diterima.' })
      } else if (result.registration.status === 'MENUNGGU_VERIFIKASI') {
        toast({ title: 'Pembayaran terdeteksi', description: 'Pembayaran tercatat. Status pendaftaran sedang diperbarui panitia.' })
      } else {
        toast({ title: 'Status pembayaran diperiksa', description: `Status transaksi Midtrans: ${result.providerStatus}.` })
      }
    } catch (error) {
      toast({
        title: 'Belum dapat memeriksa pembayaran',
        description: error instanceof Error ? error.message : 'Coba lagi beberapa saat.',
      })
    } finally {
      setCheckingPaymentCode(null)
    }
  }

  async function cancelMine() {
    if (!cancelTarget || cancelling) return
    try {
      setCancelling(true)
      await api('/api/slots/cancel', { method: 'POST', body: JSON.stringify({ code: cancelTarget.code }) })
      toast({ title: 'Pendaftaran dibatalkan', description: 'Slotnya sudah dilepas.' })
      setCancelTarget(null)
      await load()
    } catch (error) {
      toast({
        title: 'Gagal membatalkan',
        description: error instanceof Error ? error.message : 'Coba lagi.',
      })
    } finally {
      setCancelling(false)
    }
  }

  async function checkStatus() {
    setChecking(true)
    setCheckError('')
    setCheckResult(null)
    try {
      const res = await api<{ registration: SlotRegView }>(
        `/api/slots/status?code=${encodeURIComponent(checkCode.trim())}`
      )
      setCheckResult(res.registration)
    } catch (error) {
      setCheckError(error instanceof Error ? error.message : 'Coba lagi.')
    } finally {
      setChecking(false)
    }
  }

  function copyCode(code: string) {
    navigator.clipboard?.writeText(code).then(
      () => toast({ title: 'Kode tersalin', description: code }),
      () => toast({ title: 'Gagal menyalin', description: code })
    )
  }

  function scheduleCard(s: SlotScheduleView) {
    const full = s.remaining <= 0
    const canRegister = s.status === 'BUKA' && !full
    const pending = Math.max(0, s.taken - s.accepted)
    const pct = s.maxSlots > 0 ? Math.min(100, Math.round((s.accepted / s.maxSlots) * 100)) : 0
    return (
      <article key={s.id} className="glass flex min-w-0 max-w-full flex-col gap-3 overflow-hidden rounded-2xl p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="truncate text-xs font-bold uppercase tracking-widest text-amber-200/80">{s.gameMode === 'BR' ? 'Battle Royal' : 'Clash Squad'} · {s.tournamentName}</p>
            <p className="break-words text-gold font-display text-lg font-black uppercase">{s.code}</p>
          </div>
          <Badge
            variant="outline"
            className={`shrink-0 text-[11px] ${
              s.status === 'BUKA'
                ? 'border-emerald-300/30 bg-emerald-400/10 text-emerald-200'
                : 'border-zinc-500/30 bg-zinc-500/10 text-zinc-400'
            }`}
          >
            {s.status}
          </Badge>
        </div>
        <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-zinc-300">
          <span className="inline-flex min-w-0 max-w-full items-start gap-1.5 break-words">
            <CalendarDays className="h-4 w-4 text-amber-200/70" /> {scheduleWhen(s.gameMode, s.slotDate, s.slotTime)}
          </span>
        </p>
        <div className="flex items-baseline gap-2">
          <p className="text-2xl font-black text-amber-200">
            {s.fee > 0 ? `Rp ${formatRupiah(s.fee)}` : 'Gratis'}
          </p>
          <span className="text-xs text-zinc-500">/ tim</span>
        </div>
        <div>
          <div className="mb-1.5 flex items-center justify-between text-xs">
            <span className="inline-flex items-center gap-1.5 text-zinc-400">
              <Users className="h-3.5 w-3.5" /> {s.accepted} pemain dari {s.maxSlots}{pending > 0 ? ` · ${pending} menunggu bayar` : ''}
            </span>
            <span className={`font-bold ${full ? 'text-red-300' : 'text-emerald-300'}`}>
              {full ? 'PENUH' : `Sisa ${s.remaining}`}
            </span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-white/10">
            <div
              className={`h-full rounded-full transition-all ${full ? 'bg-red-400/70' : 'bg-gradient-to-r from-amber-300 to-amber-500'}`}
              style={{ width: `${pct}%` }}
            />
          </div>
        </div>
        <Button
          disabled={!canRegister}
          onClick={() => setPicked(s)}
          className="btn-gold mt-auto w-full rounded-full border-0 font-black"
        >
          <Ticket className="mr-1.5 h-4 w-4" />
          {s.status !== 'BUKA' ? 'Jadwal Ditutup' : full ? 'Slot Penuh' : 'Daftar Sekarang'}
        </Button>
      </article>
    )
  }

  function myCard(r: SlotRegView) {
    const needProof = r.status === 'MENUNGGU_BUKTI'
    return (
      <div key={r.id} className="glass rounded-2xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-gold font-display text-base font-black">{r.teamName}</p>
            <p className="mt-0.5 text-xs text-zinc-400">
              {r.scheduleCode} · {scheduleWhen(r.gameMode, r.slotDate, r.slotTime)} · {r.tournamentName}
            </p>
          </div>
          {statusBadge(r.status)}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
          <button
            type="button"
            onClick={() => copyCode(r.code)}
            className="inline-flex items-center gap-1.5 font-mono font-bold text-amber-200 hover:underline"
            title="Salin kode"
          >
            <Copy className="h-3.5 w-3.5" /> Kode: {r.code}
          </button>
          {r.slotNumber > 0 && <span className="text-zinc-400">Slot #{r.slotNumber}</span>}
          <span className="text-zinc-400">Rp {formatRupiah(r.fee)}</span>
          {needProof && r.heldUntil && <Countdown until={r.heldUntil} onDone={() => load()} />}
        </div>
        {r.status === 'DITOLAK' && r.rejectReason && (
          <p className="mt-3 rounded-xl border border-red-300/30 bg-red-400/10 px-3 py-2 text-xs text-red-200">
            Alasan penolakan: {r.rejectReason}
          </p>
        )}
        {r.status === 'KEDALUWARSA' && (
          <p className="mt-3 rounded-xl border border-zinc-500/20 bg-zinc-500/10 px-3 py-2 text-xs text-zinc-300">
            Waktu pembayaran sudah habis. Bukti transfer manual tidak dapat dikirim; silakan daftar ulang jika jadwal masih dibuka.
          </p>
        )}
        {r.status === 'DITERIMA' && (
          <p className="mt-3 flex items-center gap-1.5 text-xs text-emerald-300">
            <CheckCircle2 className="h-4 w-4" /> Tim sudah masuk Daftar Tim Resmi seri ini.
          </p>
        )}
        {needProof && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {r.status === 'MENUNGGU_BUKTI' && (
              <Button
                size="sm"
                onClick={() => {
                  setPayment({
                    registration: r,
                    holdMinutes: config?.holdMinutes ?? 30,
                    fee: r.fee,
                    merchantName: config?.merchantName ?? '',
                    qrisImage: null,
                    manualFallback: false,
                  })
                }}
                className="rounded-full font-bold"
              >
                <CreditCard className="mr-1.5 h-4 w-4" /> Bayar via {paymentGatewayName}
              </Button>
            )}
            {r.status === 'MENUNGGU_BUKTI' && config?.paymentGateway === 'midtrans' && (
              <Button
                size="sm"
                variant="outline"
                disabled={checkingPaymentCode !== null}
                onClick={() => checkMidtransPayment(r.code)}
                className="rounded-full border-white/15 bg-white/[0.03] text-zinc-300 hover:bg-white/10"
              >
                <RefreshCw className={`mr-1.5 h-4 w-4 ${checkingPaymentCode === r.code ? 'animate-spin' : ''}`} />
                {checkingPaymentCode === r.code ? 'Memeriksa…' : 'Cek Status Bayar'}
              </Button>
            )}
            {!automaticGatewayActive && r.status === 'MENUNGGU_BUKTI' && (
              <Button
                size="sm"
                disabled={uploading}
                onClick={() => pickProofFile(r.code)}
                className="rounded-full font-bold"
              >
                <Upload className="mr-1.5 h-4 w-4" />
                {uploading ? 'Mengirim…' : r.hasProof ? 'Kirim Ulang Bukti' : 'Kirim Bukti Transfer'}
              </Button>
            )}
            {r.status === 'MENUNGGU_BUKTI' && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setCancelTarget(r)}
                className="rounded-full border-white/15 bg-white/[0.03] text-zinc-300 hover:bg-red-950/60 hover:text-red-300"
              >
                <X className="mr-1.5 h-4 w-4" /> Batalkan
              </Button>
            )}
          </div>
        )}
        {r.status === 'MENUNGGU_VERIFIKASI' && (
          <p className="mt-3 text-xs text-sky-200">
            Bukti sudah dikirim{r.proofSentAt ? ` (${new Intl.DateTimeFormat('id-ID', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Jakarta' }).format(new Date(r.proofSentAt))} WIB)` : ''} —
            menunggu pengecekan panitia.
          </p>
        )}
      </div>
    )
  }

  return (
    <div className="min-w-0 max-w-full space-y-8 overflow-x-hidden">
      {/* Satu input file untuk semua tombol "Kirim Bukti" di halaman ini */}
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0]
          const target = uploadTargetRef.current
          if (target) uploadProof(target, file)
          e.target.value = ''
        }}
      />

      {/* Judul + cara kerja singkat */}
      <section className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-gold font-display text-3xl font-black uppercase sm:text-4xl">Daftar Slot</h1>
          <p className="mt-1 max-w-xl text-sm leading-relaxed text-zinc-400">
            Pilih mode Battle Royal atau Clash Squad, isi data tim dan nomor WhatsApp perwakilan, lalu selesaikan pembayaran melalui checkout {paymentGatewayName}.
            Status pembayaran diperbarui otomatis setelah gateway mengonfirmasi transaksi.
          </p>
        </div>
        <div className="flex shrink-0 gap-2">
          <Button
            variant="outline"
            onClick={() => setCheckOpen(true)}
            className="rounded-full border-white/15 bg-white/[0.03] font-bold text-zinc-300 hover:bg-white/10 hover:text-amber-200"
          >
            <SearchCheck className="mr-1.5 h-4 w-4" /> Cek Status
          </Button>
          <Button
            variant="outline"
            onClick={() => load(true)}
            disabled={refreshing}
            className="rounded-full border-white/15 bg-white/[0.03] font-bold text-zinc-300 hover:bg-white/10 hover:text-amber-200"
          >
            <RefreshCw className={`mr-1.5 h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} /> Segarkan
          </Button>
        </div>
      </section>

      {/* Info tahan slot & batas */}
      {config && (
        <div className="glass-deep flex flex-wrap items-center gap-x-6 gap-y-2 rounded-2xl px-5 py-3 text-xs text-zinc-400">
          <span className="inline-flex min-w-0 max-w-full items-start gap-1.5 break-words">
            <Info className="h-4 w-4 text-amber-200/70" />
            Slot belum memesan kuota sebelum pembayaran — bayar segera agar tidak kalah kuota.
          </span>
          <span>
            {config.maxPerUser === 0
              ? 'Pendaftaran lintas jadwal tanpa batas; maksimal satu pendaftaran aktif per jadwal.'
              : <>Batas <b className="text-zinc-200">{config.maxPerUser} slot aktif</b> lintas jadwal per pemain.</>}
          </span>
          {config.merchantName && <span>Merchant: <b className="text-zinc-200">{config.merchantName}</b></span>}
        </div>
      )}

      {/* Menu mode pendaftaran */}
      <div className="flex flex-wrap gap-3" role="tablist" aria-label="Pilih mode turnamen">
        <Button type="button" role="tab" aria-selected={selectedMode === 'BR'} onClick={() => setSelectedMode('BR')} className={selectedMode === 'BR' ? 'btn-gold rounded-full border-0 font-black' : 'rounded-full border border-white/15 bg-white/[0.03] text-zinc-300'}>Battle Royal</Button>
        <Button type="button" role="tab" aria-selected={selectedMode === 'CS'} onClick={() => setSelectedMode('CS')} className={selectedMode === 'CS' ? 'btn-gold rounded-full border-0 font-black' : 'rounded-full border border-white/15 bg-white/[0.03] text-zinc-300'}>Clash Squad</Button>
      </div>

      {/* Katalog */}
      {schedules === null ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-64 rounded-2xl bg-white/10" />
          ))}
        </div>
      ) : modeSchedules.length === 0 ? (
        <div className="glass rounded-2xl p-8 text-center text-sm text-zinc-300">
          Belum ada jadwal {selectedMode === 'BR' ? 'Battle Royal' : 'Clash Squad'} yang tersedia. Pantau halaman ini, atau hubungi
          panitia lewat kontak di bawah halaman untuk info jadwal terbaru.
        </div>
      ) : (
        <>
          {openSchedules.length > 0 && (
            <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" aria-label="Jadwal slot terbuka">
              {openSchedules.map(scheduleCard)}
            </section>
          )}
          {closedSchedules.length > 0 && (
            <section aria-label="Jadwal slot tutup/penuh">
              <h2 className="mb-4 flex items-center gap-3 font-display text-sm font-black uppercase tracking-[0.22em] text-zinc-400">
                Jadwal Ditutup / Penuh
              </h2>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 opacity-70">
                {closedSchedules.map(scheduleCard)}
              </div>
            </section>
          )}
        </>
      )}

      {/* Daftar saya */}
      {mine.length > 0 && (
        <section aria-label="Pendaftaran saya">
          <h2 className="mb-4 flex items-center gap-3 font-display text-sm font-black uppercase tracking-[0.22em] text-amber-200">
            <Ticket className="h-4 w-4" /> Daftar Saya
          </h2>
          <div className="flex flex-col gap-3">{mine.map(myCard)}</div>
        </section>
      )}

      {/* Dialog: form pendaftaran */}
      <Dialog open={picked !== null} onOpenChange={(open) => { if (!open) { setPicked(null); setUseGroupNumber(false); setGroupNumber('') } }}>
        <DialogContent showCloseButton={false} className="w-[calc(100vw-2rem)] max-w-md overflow-x-hidden overflow-y-auto border-white/10 bg-[#0b0d13]/95 backdrop-blur-xl">
          <DialogClose aria-label="Tutup" className="absolute right-3 top-3 z-10 flex h-9 w-9 items-center justify-center rounded-full border border-white/15 bg-white/10 text-zinc-100 transition-colors hover:bg-white/20 focus:outline-none focus:ring-2 focus:ring-amber-300/50">
            <X className="h-5 w-5" />
          </DialogClose>
          <DialogHeader>
            <DialogTitle className="text-gold font-display uppercase tracking-wide pr-10">
              Daftar — {picked?.code}
            </DialogTitle>
            <DialogDescription className="text-zinc-400">
              {picked?.tournamentName} · {picked ? scheduleWhen(picked.gameMode, picked.slotDate, picked.slotTime) : ''}
            </DialogDescription>
          </DialogHeader>
          {picked && (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                submitRegistration()
              }}
              className="space-y-4"
            >
              <div className="glass-deep min-w-0 rounded-xl px-4 py-3 text-sm break-words">
                Mode: <b className="text-amber-200">{picked.gameMode === 'BR' ? 'Battle Royal' : 'Clash Squad'}</b> · kapasitas {picked.maxSlots} tim<br />
                Biaya pendaftaran:{' '}
                <b className="text-amber-200">
                  {picked.fee > 0 ? `Rp ${formatRupiah(picked.fee)}` : 'Gratis'}
                </b>{' '}
                · sisa slot <b className="text-emerald-300">{picked.remaining}</b>
              </div>
              {profile && (
                profileHasData ? (
                  <button
                    type="button"
                    onClick={fillFromProfile}
                    className="flex w-full items-center justify-center gap-2 rounded-xl border border-amber-300/40 bg-amber-400/10 px-4 py-2.5 text-sm font-bold text-amber-100 transition-colors hover:bg-amber-400/20"
                  >
                    ⚡ Isi otomatis dari profil
                  </button>
                ) : (
                  <p className="rounded-xl border border-white/10 px-4 py-2.5 text-center text-xs text-zinc-400">
                    Lengkapi tim, perwakilan, dan nomor WhatsApp di <a href="/profil" className="font-bold text-amber-200 underline">profil</a> agar form ini bisa terisi otomatis.
                  </p>
                )
              )}
              <div className="space-y-1.5">
                <Label htmlFor="slot-team" className="text-zinc-300">Nama Tim</Label>
                <Input
                  id="slot-team"
                  value={teamName}
                  onChange={(e) => setTeamName(e.target.value)}
                  placeholder="Contoh: RRQ Hoshi"
                  minLength={3}
                  maxLength={30}
                  required
                  className="border-white/10 bg-black/40 text-zinc-100 placeholder:text-zinc-600 focus-visible:ring-amber-300/40"
                />
                <p className="text-[11px] text-zinc-500">3-30 karakter. Satu nama tim hanya boleh dipakai sekali di jadwal ini.</p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="slot-wa" className="text-zinc-300">Nomor WhatsApp Perwakilan</Label>
                <Input
                  id="slot-wa"
                  type="tel"
                  value={whatsappNumber}
                  readOnly
                  disabled
                  placeholder="Belum diisi di profil"
                  className="border-white/10 bg-black/60 text-zinc-300 placeholder:text-zinc-600 disabled:opacity-80"
                />
                {profile && !profile.whatsappVerifiedAt ? (
                  <p className="text-[11px] text-amber-200">
                    Nomor ini belum terverifikasi. <a href="/profil" className="font-bold underline">Verifikasi di profil</a> dulu sebelum mendaftar.
                  </p>
                ) : (
                  <p className="text-[11px] text-zinc-500">Nomor mengikuti profil dan tidak bisa diubah di sini.</p>
                )}
              </div>
              <div className="space-y-2 rounded-xl border border-white/10 bg-white/[0.03] p-3">
                <p className="text-[11px] leading-relaxed text-zinc-400">
                  Kalau mau perwakilan lain yang masuk grup, hidupkan tombol ini lalu isi nomornya. Contoh: 0811111111.
                  Nomor ini tidak perlu verifikasi dan tidak disimpan di profil. Nomor profil tidak akan dimasukkan ke grup.
                </p>
                <div className="flex items-center justify-between gap-3">
                  <Label htmlFor="slot-group-toggle" className="text-sm font-bold text-zinc-200">Pakai nomor lain untuk grup</Label>
                  <Switch id="slot-group-toggle" checked={useGroupNumber} onCheckedChange={(v) => { setUseGroupNumber(v); if (!v) setGroupNumber('') }} />
                </div>
                {useGroupNumber && (
                  <Input
                    id="slot-group-wa"
                    type="tel"
                    inputMode="tel"
                    value={groupNumber}
                    onChange={(e) => setGroupNumber(e.target.value)}
                    placeholder="0811111111"
                    minLength={8}
                    maxLength={24}
                    required
                    pattern="[+0-9() .-]{8,24}"
                    className="border-white/10 bg-black/40 text-zinc-100 placeholder:text-zinc-600 focus-visible:ring-amber-300/40"
                  />
                )}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="slot-rep" className="text-zinc-300">Nick Perwakilan</Label>
                <Input
                  id="slot-rep"
                  value={representative}
                  onChange={(e) => setRepresentative(e.target.value)}
                  placeholder="Contoh: Budi07"
                  minLength={2}
                  maxLength={20}
                  required
                  className="border-white/10 bg-black/40 text-zinc-100 placeholder:text-zinc-600 focus-visible:ring-amber-300/40"
                />
                <p className="text-[11px] text-zinc-500">Nick ID pemain yang mewakili tim (2-20 karakter).</p>
              </div>
              <Button type="submit" disabled={submitting} className="btn-gold w-full rounded-full border-0 font-black">
                {submitting ? 'Menyimpan…' : 'Ambil Slot Sekarang'}
              </Button>
              <p className="text-center text-[11px] text-zinc-500">
                Setelah ini pendaftaran tersimpan dan pilihan pembayaran tersedia. Kuota dihitung saat pembayaran terverifikasi.
              </p>
            </form>
          )}
        </DialogContent>
      </Dialog>

      {/* Dialog: pembayaran + kirim bukti */}
      <Dialog open={payment !== null} onOpenChange={(open) => { if (!open) { setPayment(null); setQr(null) } }}>
        <DialogContent className="w-[calc(100vw-2rem)] max-w-md overflow-x-hidden overflow-y-auto border-white/10 bg-[#0b0d13]/95 backdrop-blur-xl">
          <DialogHeader>
            <DialogTitle className="text-gold font-display uppercase tracking-wide">
              {payment?.manualFallback ? 'Bayar & Kirim Bukti' : `Bayar via ${paymentGatewayName}`}
            </DialogTitle>
            <DialogDescription className="text-zinc-400">
              Slot belum memesan kuota sebelum pembayaran. Selesaikan checkout {paymentGatewayName} agar pendaftaran dapat diverifikasi.
            </DialogDescription>
          </DialogHeader>
          {payment && (
            <div className="space-y-4">
              <div className="glass-deep flex min-w-0 items-center justify-between gap-3 overflow-hidden rounded-xl px-4 py-3">
                <div>
                  <p className="text-xs text-zinc-400">Kode pendaftaran</p>
                  <p className="break-all font-mono text-xl font-black tracking-widest text-amber-200">{payment.registration.code}</p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => copyCode(payment.registration.code)}
                  className="rounded-full border-white/15 bg-white/[0.03] text-zinc-300 hover:bg-white/10"
                >
                  <Copy className="mr-1 h-3.5 w-3.5" /> Salin
                </Button>
              </div>
              <div className="grid min-w-0 grid-cols-1 gap-3 text-sm sm:grid-cols-2">
                <div className="glass-deep rounded-xl px-4 py-3">
                  <p className="text-xs text-zinc-400">Total bayar</p>
                  <p className="font-black text-amber-200">
                    {payment.fee > 0 ? `Rp ${formatRupiah(payment.fee)}` : 'Gratis'}
                  </p>
                </div>
                <div className="glass-deep rounded-xl px-4 py-3">
                  <p className="text-xs text-zinc-400">Status kuota</p>
                  <p className="font-bold text-emerald-300">Belum dipesan</p>
                </div>
              </div>
              {payment.fee > 0 && (
                config?.paymentGateway === 'binderpay' ? (
                  <div className="space-y-3 rounded-xl border border-amber-200/20 bg-amber-200/[0.04] p-3">
                    {qr ? (
                      <div className="space-y-2 rounded-xl border border-white/10 bg-white/[0.03] p-3 text-center">
                        {qr.url ? <img src={qr.url} alt="QRIS pembayaran" className="mx-auto max-h-64 max-w-full rounded-xl bg-white p-2" /> : <p className="break-all text-xs text-zinc-300">QRIS: {qr.content}</p>}
                        <p className="text-xs text-zinc-300">Scan dengan e-wallet/m-banking. Nominal tepat <b className="text-amber-200">Rp {formatRupiah(qr.total)}</b>{qr.fee > 0 ? ` (termasuk biaya Rp ${formatRupiah(qr.fee)})` : ''}.</p>
                        <p className="text-xs text-zinc-400">Berlaku: <Countdown until={qr.expiresAt} onDone={() => setQr(null)} /></p>
                      </div>
                    ) : (
                      <p className="py-3 text-center text-sm text-zinc-300">{creatingQr ? 'Menyiapkan QRIS…' : 'QRIS belum tersedia. Tekan cek status atau buat QRIS baru.'}</p>
                    )}
                    <Button onClick={() => checkBinderPayPayment(payment.registration.code)} disabled={checkingPaymentCode === payment.registration.code} variant="outline" className="w-full rounded-full border-amber-200/30 bg-transparent font-bold text-amber-100 hover:bg-amber-200/10">
                      <RefreshCw className={`mr-2 h-4 w-4 ${checkingPaymentCode === payment.registration.code ? 'animate-spin' : ''}`} />
                      {checkingPaymentCode === payment.registration.code ? 'Mengecek…' : 'Cek Status Bayar'}
                    </Button>
                    {!qr && !creatingQr && <Button onClick={() => payWithQris(payment.registration.code)} disabled={creatingQr} className="btn-gold w-full rounded-full border-0 font-black">Buat QRIS baru</Button>}
                    <p className="text-center text-[11px] text-zinc-500">QRIS dinamis berlaku maksimal 5 menit. Status juga diperiksa otomatis.</p>
                  </div>
                ) : (
                  <div className="space-y-2 rounded-xl border border-amber-200/20 bg-amber-200/[0.04] p-3">
                    <Button onClick={payWithGateway} disabled={creatingPayment} className="btn-gold w-full rounded-full border-0 font-black"><CreditCard className="mr-1.5 h-4 w-4" />{creatingPayment ? 'Membuat invoice…' : `Bayar via ${paymentGatewayName}`}</Button>
                    <p className="text-center text-[11px] text-zinc-500">Checkout {paymentGatewayName} menampilkan metode pembayaran yang tersedia.</p>
                  </div>
                )
              )}
              {payment.manualFallback && (payment.qrisImage ? (
                <div className="space-y-2 text-center">
                  <img
                    src={payment.qrisImage}
                    alt="QRIS pembayaran"
                    className="mx-auto max-h-72 max-w-full rounded-xl border border-white/10 bg-white p-2"
                  />
                  <p className="text-xs text-zinc-400">
                    Scan QRIS di atas{payment.merchantName ? ` (a/n ${payment.merchantName})` : ''} — nominal{" "}
                    <b className="text-amber-200">{payment.fee > 0 ? `Rp ${formatRupiah(payment.fee)}` : 'sesuai kesepakatan'}</b>.
                  </p>
                </div>
              ) : (
                <div className="glass-deep rounded-xl px-4 py-3 text-xs leading-relaxed text-zinc-300">
                  <p className="flex items-start gap-1.5">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-200" />
                    QRIS belum dipasang panitia. Transfer manual ke rekening panitia
                    (lihat kontak di bawah halaman) dan cantumkan kode{' '}
                    <b className="font-mono text-amber-200">{payment.registration.code}</b> pada berita transfer.
                  </p>
                </div>
              ))}
              {payment.manualFallback && <div className="space-y-2">
                <Button
                  onClick={() => pickProofFile(payment.registration.code)}
                  disabled={uploading}
                  className="btn-gold w-full rounded-full border-0 font-black"
                >
                  <Upload className="mr-1.5 h-4 w-4" />
                  {uploading ? 'Mengirim…' : 'Kirim Foto Bukti Transfer'}
                </Button>
                <p className="text-center text-[11px] text-zinc-500">
                  Screenshot bukti transfer/QRIS berhasil. Setelah terkirim, status di
                  &quot;Daftar Saya&quot; berubah jadi Menunggu Pengecekan.
                </p>
              </div>}
              <Button
                variant="outline"
                onClick={() => setPayment(null)}
                className="w-full rounded-full border-white/15 bg-white/[0.03] font-bold text-zinc-300 hover:bg-white/10"
              >
                Tutup
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Dialog: cek status lewat kode */}
      <Dialog open={checkOpen} onOpenChange={(open) => !open && setCheckOpen(false)}>
        <DialogContent className="w-[calc(100vw-2rem)] max-w-md overflow-x-hidden border-white/10 bg-[#0b0d13]/95 backdrop-blur-xl">
          <DialogHeader>
            <DialogTitle className="text-gold font-display uppercase tracking-wide">Cek Status Slot</DialogTitle>
            <DialogDescription className="text-zinc-400">
              Masukkan kode pendaftaran (6 karakter) yang kamu terima waktu mendaftar.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="flex min-w-0 gap-2">
              <Input
                value={checkCode}
                onChange={(e) => setCheckCode(e.target.value.toUpperCase())}
                placeholder="Contoh: H7KM2P"
                maxLength={10}
                className="min-w-0 flex-1 border-white/10 bg-black/40 font-mono uppercase tracking-widest text-zinc-100 placeholder:text-zinc-600 focus-visible:ring-amber-300/40"
              />
              <Button onClick={checkStatus} disabled={checking || checkCode.trim().length < 4} className="btn-gold shrink-0 rounded-full border-0 font-black">
                {checking ? '…' : 'Cek'}
              </Button>
            </div>
            {checkError && (
              <p className="rounded-xl border border-red-300/30 bg-red-400/10 px-3 py-2 text-xs text-red-200">{checkError}</p>
            )}
            {checkResult && (
              <div className="glass-deep rounded-xl p-4 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-black text-zinc-100">{checkResult.teamName}</p>
                  {statusBadge(checkResult.status)}
                </div>
                <p className="mt-1 text-xs text-zinc-400">
                  {checkResult.scheduleCode} · {scheduleWhen(checkResult.gameMode, checkResult.slotDate, checkResult.slotTime)} · {checkResult.tournamentName}
                </p>
                <p className="mt-2 text-xs text-zinc-400">
                  Mode {checkResult.gameMode === 'BR' ? 'Battle Royal' : 'Clash Squad'} · perwakilan: <b className="text-zinc-200">{checkResult.representative}</b> · Rp {formatRupiah(checkResult.fee)}
                  {checkResult.slotNumber > 0 ? ` · Slot #${checkResult.slotNumber}` : ''}
                </p>
                {checkResult.status === 'DITOLAK' && checkResult.rejectReason && (
                  <p className="mt-2 text-xs text-red-200">Alasan: {checkResult.rejectReason}</p>
                )}
                {checkResult.status === 'MENUNGGU_BUKTI' && (
                  <p className="mt-2 text-xs text-amber-200">
                    Kirim bukti dari browser tempat mendaftar (menu Daftar Saya) sebelum waktu tahan habis.
                  </p>
                )}
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={cancelTarget !== null}
        onOpenChange={(open) => {
          if (!open && !cancelling) setCancelTarget(null)
        }}
      >
        <AlertDialogContent className="border-white/10 bg-[#0b0d13]/95 text-zinc-100 backdrop-blur-xl">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-amber-200">Batalkan pendaftaran?</AlertDialogTitle>
            <AlertDialogDescription className="text-zinc-400">
              Pendaftaran {cancelTarget?.teamName ? `tim ${cancelTarget.teamName}` : 'ini'} akan dibatalkan dan slot dilepas. Jika ada invoice Midtrans yang masih aktif, invoice akan dibatalkan terlebih dahulu. Jika Midtrans belum mengonfirmasi pembatalan, pendaftaran tetap aman dan tidak berubah.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={cancelling} className="border-white/15 bg-white/[0.03] text-zinc-200">
              Kembali
            </AlertDialogCancel>
            <Button
              onClick={cancelMine}
              disabled={cancelling}
              className="bg-red-700 font-bold text-white hover:bg-red-600"
            >
              {cancelling ? 'Membatalkan…' : 'Ya, batalkan'}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
