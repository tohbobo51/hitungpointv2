// ============================================================
// DAFTAR SLOT ONLINE — logika inti.
// Dipakai bot Telegram (Tahap 2) dan nanti bot WhatsApp (Tahap 3)
// lewat fungsi yang sama. Lapisan khusus Telegram ada di bot-slots.ts.
//
// Aturan utama:
//  • Slot dihitung dari pendaftaran berstatus MENUNGGU_BUKTI,
//    MENUNGGU_VERIFIKASI (dalam kuota) dan DITERIMA.
//  • Jumlah slot tidak pernah melebihi maxSlots: penghitungan dan
//    penyisipan berjalan dalam SATU transaksi yang mengunci baris
//    jadwal (SELECT ... FOR UPDATE), sehingga pendaftar yang masuk
//    bersamaan selalu berurutan.
//  • Slot ditahan sementara (heldUntil). Kedaluwarsa dihitung setiap
//    kali data dibaca/ditulis — tanpa cron.
//  • Bukti pembayaran hanya boleh dilihat admin. Peserta hanya
//    melihat status pendaftarannya sendiri.
// ============================================================

import { getActivePaymentGateway } from '@/lib/payment-gateway'
import { randomInt } from 'crypto'
import { and, asc, desc, eq, gt, gte, inArray, isNotNull, lt, lte, ne, or, sql, type SQL } from 'drizzle-orm'
import { normalizeName, sanitizeTeamLabel } from '@/lib/roster'
import { demoMemberIds, isDemoMember } from '@/lib/public-account'
import { upsertRosterTx } from '@/lib/roster-service'
import {
  audits,
  botBindings,
  botChatSessions,
  botPairings,
  duitkuPayments,
  ipaymuPayments,
  matches,
  midtransPayments,
  newId,
  normalizeTeam,
  sessionDb,
  slotConfig,
  slotCycles,
  slotFlows,
  slotRegistrations,
  slotSchedules,
  snapshots,
  teams,
  tournaments,
  type SessionTx,
  type SlotAdminNotice,
} from '@/lib/session-db'

export type SlotRegStatus =
  | 'MENUNGGU_BUKTI'
  | 'MENUNGGU_VERIFIKASI'
  | 'DITERIMA'
  | 'DITOLAK'
  | 'KEDALUWARSA'
  | 'DIBATALKAN'

/** Status yang masih memegang/mengunci slot */
const ACTIVE_STATUSES = ['MENUNGGU_BUKTI', 'MENUNGGU_VERIFIKASI', 'DITERIMA']

/** Lama bukti tetap diterima setelah slot kedaluwarsa (uang mungkin sudah ditransfer) */
export const LATE_PROOF_WINDOW_MS = 24 * 60 * 60 * 1000
/** Batas pendaftaran baru per pengguna: maksimal 5 dalam 10 menit */
const RATE_LIMIT_COUNT = 5
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000
/** Alfabet kode daftar tanpa huruf/angka yang mirip (tanpa I, O, 0, 1) */
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

export type SlotErrorCode =
  | 'PENUH'
  | 'TUTUP'
  | 'TIDAK_ADA'
  | 'SUDAH_DAFTAR'
  | 'DUPLIKAT_TIM'
  | 'BATAS_USER'
  | 'CEPAT_SEKALI'
  | 'SUDAH_ADA'
  | 'SUDAH_DIPUTUSKAN'
  | 'ALASAN'
  | 'BUKAN_PEMILIK'
  | 'VALIDASI'
  | 'SERI_DITUTUP'

export class SlotError extends Error {
  constructor(
    message: string,
    public code: SlotErrorCode,
    public info?: Record<string, unknown>
  ) {
    super(message)
    this.name = 'SlotError'
  }
}

export const REJECT_REASONS = [
  { code: 'TIDAK_VALID', label: 'Bukti tidak valid' },
  { code: 'BELUM_MASUK', label: 'Pembayaran belum masuk' },
  { code: 'SALAH_NOMINAL', label: 'Salah nominal' },
  { code: 'SLOT_PENUH', label: 'Slot penuh' },
  { code: 'LAINNYA', label: 'Lainnya' },
] as const
export type RejectReasonCode = (typeof REJECT_REASONS)[number]['code']

export function statusLabel(status: string): string {
  switch (status) {
    case 'MENUNGGU_BUKTI':
      return 'Menunggu bukti pembayaran'
    case 'MENUNGGU_VERIFIKASI':
      return 'Menunggu pengecekan admin'
    case 'DITERIMA':
      return 'Diterima'
    case 'DITOLAK':
      return 'Ditolak'
    case 'KEDALUWARSA':
      return 'Kedaluwarsa (waktu transfer habis)'
    case 'DIBATALKAN':
      return 'Dibatalkan'
    default:
      return status
  }
}

// ============================================================
// Format tampilan (semua waktu dalam WIB)
// ============================================================

const WIB = 'Asia/Jakarta'
const wibTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: WIB,
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})
const wibDate = new Intl.DateTimeFormat('id-ID', {
  timeZone: WIB,
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
})
const wibDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: WIB,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

/** "20:15" */
export function formatWibTime(date: Date): string {
  const parts = wibTime.formatToParts(date)
  const pick = (type: string) => parts.find((p) => p.type === type)?.value ?? '00'
  return `${pick('hour')}:${pick('minute')}`
}

/** "Kamis, 5 Februari 2026" — input tanggal "YYYY-MM-DD" */
export function formatWibDate(slotDate: string): string {
  const d = new Date(`${slotDate}T00:00:00Z`)
  if (Number.isNaN(d.getTime())) return slotDate
  return wibDate.format(d)
}

/** Tanggal hari ini di WIB, format "YYYY-MM-DD" */
export function todayWib(): string {
  return wibDay.format(new Date())
}

/** "Kamis, 5 Februari 2026, 20:00 WIB" */
export function scheduleWhen(schedule: { slotDate: string; slotTime: string }): string {
  return `${formatWibDate(schedule.slotDate)}, ${schedule.slotTime} WIB`
}

/** Tambah/kurangi hari pada tanggal "YYYY-MM-DD" */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`)
  if (Number.isNaN(d.getTime())) return date
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/** 25000 -> "25.000" */
export function formatRupiah(value: number): string {
  return new Intl.NumberFormat('id-ID').format(Math.max(0, Math.round(Number(value) || 0)))
}

export function isValidSlotDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const d = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value
}

export function isValidSlotTime(value: string): boolean {
  const m = /^(\d{2}):(\d{2})$/.exec(value)
  if (!m) return false
  return Number(m[1]) < 24 && Number(m[2]) < 60
}

// ============================================================
// Input peserta: "NamaTeam=NickPerwakilan"
// ============================================================

export const TEAM_INPUT_EXAMPLE = 'RRQ Hoshi=Budi07'
export const TEAM_INPUT_PLACEHOLDER = 'NamaTeam=NickPerwakilan'
export const TEAM_NAME_MIN = 3
export const TEAM_NAME_MAX = 30
export const REP_NAME_MIN = 2
export const REP_NAME_MAX = 20

export interface TeamInput {
  teamName: string
  representative: string
}

/** Kunci nama tim untuk deteksi ganda (abaikan huruf besar/kecil & tanda baca) */
function teamKey(name: string): string {
  return normalizeName(name) || normalizeTeam(name)
}

/** Baca satu baris "NamaTeam=NickPerwakilan". Mengembalikan pesan kesalahan yang siap dikirim. */
export function parseTeamInput(text: string): { ok: true; value: TeamInput } | { ok: false; error: string } {
  const line =
    text
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean)[0] ?? ''
  const example = `Contoh: ${TEAM_INPUT_EXAMPLE}`
  if (!line) {
    return { ok: false, error: `Teksnya masih kosong. Ketik nama tim, tanda =, lalu nick perwakilan.\n${example}.` }
  }
  if (!line.includes('=')) {
    return {
      ok: false,
      error: `Formatnya belum tepat: tanda "=" belum ada.\nKetik nama tim, tanda =, lalu nick perwakilan.\n${example}.`,
    }
  }
  const first = line.indexOf('=')
  if (line.indexOf('=', first + 1) !== -1) {
    return {
      ok: false,
      error: `Pakai satu tanda "=" saja — nama tim di kiri, nick perwakilan di kanan.\n${example}.`,
    }
  }
  const teamName = sanitizeTeamLabel(line.slice(0, first))
  const representative = sanitizeTeamLabel(line.slice(first + 1))
  const teamLen = Array.from(teamName).length
  const repLen = Array.from(representative).length
  if (teamLen < TEAM_NAME_MIN || teamLen > TEAM_NAME_MAX) {
    return {
      ok: false,
      error: `Nama tim harus ${TEAM_NAME_MIN}-${TEAM_NAME_MAX} karakter (sekarang ${teamLen}).\n${example}.`,
    }
  }
  if (repLen < REP_NAME_MIN || repLen > REP_NAME_MAX) {
    return {
      ok: false,
      error: `Nick perwakilan harus ${REP_NAME_MIN}-${REP_NAME_MAX} karakter (sekarang ${repLen}).\n${example}.`,
    }
  }
  return { ok: true, value: { teamName, representative } }
}

// ============================================================
// Pengaturan (SlotConfig, satu baris id = 'main')
// ============================================================

export interface SlotConfigView {
  merchantName: string
  /** QRIS sudah diunggah admin */
  hasQris: boolean
  qrisImage: string | null
  qrisFileId: string | null
  holdMinutes: number
  maxPerUser: number
}

function clampInt(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback
  return Math.min(max, Math.max(min, Math.round(value)))
}

export async function getSlotConfig(): Promise<SlotConfigView> {
  const [row] = await sessionDb.select().from(slotConfig).where(eq(slotConfig.id, 'main'))
  return {
    merchantName: row?.merchantName ?? '',
    hasQris: Boolean(row?.qrisImage || row?.qrisFileId),
    qrisImage: row?.qrisImage ?? null,
    qrisFileId: row?.qrisFileId ?? null,
    holdMinutes: 0,
    maxPerUser: clampInt(Number(row?.maxPerUser), 0, 5, 0),
  }
}

export interface SlotConfigInput {
  merchantName?: string
  /** Data URL gambar QRIS (sudah diperkecil di browser). null/'' = hapus gambar. */
  qrisImage?: string | null
  holdMinutes?: number
  maxPerUser?: number
}

const QRIS_MAX_CHARS = 3_000_000

/** Simpan pengaturan. Ganti gambar QRIS = file_id lama dibuang supaya diunggah ulang. */
export async function updateSlotConfig(input: SlotConfigInput): Promise<SlotConfigView> {
  const set: Partial<typeof slotConfig.$inferInsert> = { updatedAt: new Date() }
  if (input.merchantName !== undefined) set.merchantName = sanitizeTeamLabel(input.merchantName).slice(0, 40)
  if (input.holdMinutes !== undefined) set.holdMinutes = 0
  if (input.maxPerUser !== undefined) set.maxPerUser = clampInt(input.maxPerUser, 0, 5, 0)
  if (input.qrisImage !== undefined) {
    if (input.qrisImage === null || input.qrisImage === '') {
      set.qrisImage = null
      set.qrisFileId = null
      set.qrisUpdatedAt = new Date()
    } else {
      const value = input.qrisImage
      if (!/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(value) || value.length > QRIS_MAX_CHARS) {
        throw new SlotError('Gambar QRIS tidak valid. Pakai gambar JPG/PNG ukuran kecil.', 'VALIDASI')
      }
      set.qrisImage = value
      set.qrisFileId = null
      set.qrisUpdatedAt = new Date()
    }
  }
  await sessionDb
    .insert(slotConfig)
    .values({ id: 'main', ...set })
    .onConflictDoUpdate({ target: slotConfig.id, set })
  return getSlotConfig()
}

/** Catat file_id Telegram dari QRIS yang baru diunggah (pengiriman berikutnya tanpa unggah ulang) */
export async function setQrisFileId(fileId: string): Promise<void> {
  const updatedAt = new Date()
  await sessionDb
    .insert(slotConfig)
    .values({ id: 'main', qrisFileId: fileId, updatedAt })
    .onConflictDoUpdate({ target: slotConfig.id, set: { qrisFileId: fileId, updatedAt } })
}

// ============================================================
// Jadwal slot
// ============================================================

export interface SlotScheduleView {
  id: string
  tournamentId: string
  tournamentName: string
  /** Pendaftaran yang dihitung memakai slot */
  taken: number
  /** MENUNGGU_VERIFIKASI (bukti masuk, dalam kuota) */
  verifying: number
  /** MENUNGGU_BUKTI (belum kirim bukti) */
  waitingProof: number
  /** DITERIMA */
  accepted: number
  /** Bukti masuk saat slot penuh — tidak dihitung, menunggu keputusan admin */
  overQuota: number
  remaining: number
  slotDate: string
  slotTime: string
  code: string
  maxSlots: number
  fee: number
  gameMode: 'BR' | 'CS'
  status: 'BUKA' | 'TUTUP'
  /** Siklus harian penghasil jadwal ini (null = jadwal manual lama) */
  cycleId: string | null
}

type ScheduleRow = typeof slotSchedules.$inferSelect
type RegistrationRow = typeof slotRegistrations.$inferSelect

interface ScheduleCount {
  taken: number
  verifying: number
  waitingProof: number
  accepted: number
  overQuota: number
}

const EMPTY_COUNT: ScheduleCount = { taken: 0, verifying: 0, waitingProof: 0, accepted: 0, overQuota: 0 }

/** Lengkapi baris jadwal dengan nama seri + jumlah pendaftar per status (dua query, tanpa subquery) */
async function scheduleViews(rows: ScheduleRow[]): Promise<SlotScheduleView[]> {
  if (rows.length === 0) return []
  const names = await sessionDb
    .select({ id: tournaments.id, name: tournaments.name })
    .from(tournaments)
    .where(inArray(tournaments.id, Array.from(new Set(rows.map((r) => r.tournamentId)))))
  const nameOf = new Map(names.map((t) => [t.id, t.name]))
  const counts = await sessionDb
    .select({
      scheduleId: slotRegistrations.scheduleId,
      status: slotRegistrations.status,
      overQuota: slotRegistrations.overQuota,
      n: sql<number>`count(*)::int`,
    })
    .from(slotRegistrations)
    .where(inArray(slotRegistrations.scheduleId, rows.map((r) => r.id)))
    .groupBy(slotRegistrations.scheduleId, slotRegistrations.status, slotRegistrations.overQuota)
  const stat = new Map<string, ScheduleCount>()
  for (const row of counts) {
    const s = stat.get(row.scheduleId) ?? { ...EMPTY_COUNT }
    const n = Number(row.n ?? 0)
    if (row.status === 'MENUNGGU_BUKTI') {
      s.waitingProof += n
      s.taken += n
    } else if (row.status === 'MENUNGGU_VERIFIKASI') {
      if (row.overQuota) s.overQuota += n
      else {
        s.verifying += n
        s.taken += n
      }
    } else if (row.status === 'DITERIMA') {
      s.accepted += n
      s.taken += n
    }
    stat.set(row.scheduleId, s)
  }
  return rows.map((r) => {
    const s = stat.get(r.id) ?? EMPTY_COUNT
    return {
      id: r.id,
      tournamentId: r.tournamentId,
      tournamentName: nameOf.get(r.tournamentId) ?? 'seri sudah dihapus',
      taken: s.taken,
      verifying: s.verifying,
      waitingProof: s.waitingProof,
      accepted: s.accepted,
      overQuota: s.overQuota,
      remaining: Math.max(0, r.maxSlots - s.taken),
      slotDate: r.slotDate,
      slotTime: r.slotTime,
      code: r.code,
      gameMode: r.gameMode === 'CS' ? 'CS' : 'BR',
      maxSlots: r.maxSlots,
      fee: r.fee,
      status: r.status === 'BUKA' ? 'BUKA' : 'TUTUP',
      cycleId: r.cycleId ?? null,
    }
  })
}

export interface ScheduleAvailability {
  /** true bila peserta bisa mendaftar sekarang */
  open: boolean
  /** Penjelasan singkat bila tidak bisa mendaftar (null bila terbuka) */
  reason: string | null
}

/** Penjelasan buka/tutup tiap jadwal untuk bot WhatsApp (sama dengan label di halaman Daftar Slot) */
export async function describeAvailability(schedules: SlotScheduleView[]): Promise<Map<string, ScheduleAvailability>> {
  const result = new Map<string, ScheduleAvailability>()
  const cycleIds = Array.from(new Set(schedules.map((s) => s.cycleId).filter((id): id is string => Boolean(id))))
  const cycles = cycleIds.length
    ? await sessionDb.select().from(slotCycles).where(inArray(slotCycles.id, cycleIds))
    : []
  const cycleById = new Map(cycles.map((c) => [c.id, c]))
  const now = new Date()
  for (const s of schedules) {
    const cycle = s.cycleId ? cycleById.get(s.cycleId) : undefined
    const timeReason = cycle
      ? (cycle.gameMode === 'CS' ? csClosedReason(cycle, s.slotDate) : cycleClosedReason(cycle, s.slotDate, s.slotTime, now))
      : (() => {
          const minute = minutesSince(s.slotDate, now)
          const win = registrationWindow(s.slotTime)
          if (minute < win.open) return 'Pendaftaran belum dibuka'
          if (minute > win.close) return `Lewat jam main ${s.slotTime}+15 mnt, pendaftaran sudah tutup`
          return null
        })()
    if (s.status === 'BUKA' && !timeReason) {
      result.set(s.id, s.remaining <= 0 ? { open: false, reason: 'Slot penuh' } : { open: true, reason: null })
      continue
    }
    const reason = timeReason ?? (cycle ? 'Ditutup admin' : 'Ditutup admin')
    result.set(s.id, { open: false, reason })
  }
  return result
}

export interface ScheduleInput {
  tournamentId: string
  slotDate: string
  slotTime: string
  code: string
  gameMode: 'BR' | 'CS'
  maxSlots: number
  fee: number
  status: 'BUKA' | 'TUTUP'
}

export function validateScheduleInput(raw: Record<string, unknown>): { ok: true; value: ScheduleInput } | { ok: false; error: string } {
  const tournamentId = String(raw.tournamentId ?? '').trim()
  const slotDate = String(raw.slotDate ?? '').trim()
  const slotTime = String(raw.slotTime ?? '').trim()
  const code = sanitizeTeamLabel(String(raw.code ?? '')).slice(0, 40)
  const rawMode = String(raw.gameMode ?? 'BR').toUpperCase()
  if (rawMode !== 'BR' && rawMode !== 'CS') return { ok: false, error: 'Mode permainan harus BR atau CS.' }
  const gameMode = rawMode as 'BR' | 'CS'
  const maxSlots = gameMode === 'CS' ? 4 : 12
  const fee = Number(raw.fee)
  const status = String(raw.status ?? 'TUTUP') === 'BUKA' ? 'BUKA' : 'TUTUP'
  if (!tournamentId) return { ok: false, error: 'Seri tujuan belum dipilih.' }
  if (!isValidSlotDate(slotDate)) return { ok: false, error: 'Tanggal jadwal belum benar (format YYYY-MM-DD).' }
  if (!isValidSlotTime(slotTime)) return { ok: false, error: 'Jam jadwal belum benar (format JJ:MM, contoh 20:00).' }
  if (!code) return { ok: false, error: 'Kode jadwal belum diisi (contoh: 20:00 C1).' }
  if (!Number.isInteger(fee) || fee < 1 || fee > 100_000_000) return { ok: false, error: 'Biaya harus 1-100.000.000 rupiah.' }
  return { ok: true, value: { tournamentId, slotDate, slotTime, code, gameMode, maxSlots, fee, status } }
}

export async function listSchedules(
  options: { onlyOpen?: boolean; tournamentId?: string; fromDate?: string; hideEnded?: boolean } = {}
): Promise<SlotScheduleView[]> {
  await syncCycleSchedules()
  const conds: SQL[] = [gte(slotSchedules.slotDate, options.fromDate ?? addDays(todayWib(), -1))]
  if (options.onlyOpen) conds.push(eq(slotSchedules.status, 'BUKA'))
  if (options.tournamentId) conds.push(eq(slotSchedules.tournamentId, options.tournamentId))
  const rows = await sessionDb
    .select()
    .from(slotSchedules)
    .where(conds.length > 0 ? and(...conds) : undefined)
    .orderBy(asc(slotSchedules.slotDate), asc(slotSchedules.slotTime), asc(slotSchedules.createdAt))
    .limit(200)
  const now = new Date()
  const visible = options.hideEnded
    ? rows.filter((row) => row.gameMode === 'CS'
      ? row.slotDate >= todayWib() && /^C\d+\b/i.test(row.code)
      : !row.cycleId || minutesSince(row.slotDate, now) <= registrationWindow(row.slotTime).close)
    : rows
  // BR diurutkan berdasarkan jam; CS diurutkan berdasarkan nomor batch C.
  const key = (row: { slotDate: string; slotTime: string; gameMode: string; code: string }) => row.gameMode === 'CS'
    ? `${row.slotDate} CS ${String(csBatchNumber(row.code)).padStart(6, '0')}`
    : `${row.slotDate} ${isMidnightSession(row.slotTime) ? '24:00' : row.slotTime}`
  visible.sort((a, b) => key(a).localeCompare(key(b)))
  return scheduleViews(visible)
}

export async function getSchedule(id: string): Promise<SlotScheduleView | null> {
  await syncCycleSchedules()
  const [row] = await sessionDb.select().from(slotSchedules).where(eq(slotSchedules.id, id))
  if (!row) return null
  return (await scheduleViews([row]))[0] ?? null
}

export async function createSchedule(input: ScheduleInput): Promise<SlotScheduleView> {
  if (input.fee < 1) throw new SlotError('Biaya pendaftaran wajib diisi untuk BR maupun CS.', 'VALIDASI')
  const [tournament] = await sessionDb
    .select({ id: tournaments.id })
    .from(tournaments)
    .where(eq(tournaments.id, input.tournamentId))
    .limit(1)
  if (!tournament) throw new SlotError('Seri tujuan tidak ditemukan.', 'TIDAK_ADA')
  const id = newId()
  await sessionDb.insert(slotSchedules).values({ id, ...input })
  return (await getSchedule(id))!
}

export async function updateSchedule(id: string, patch: Record<string, unknown>): Promise<SlotScheduleView> {
  await sessionDb.transaction(async (tx) => {
    const [row] = await tx.select().from(slotSchedules).where(eq(slotSchedules.id, id)).for('update')
    if (!row) throw new SlotError('Jadwal tidak ditemukan.', 'TIDAK_ADA')
    if (patch.gameMode !== undefined && String(patch.gameMode).toUpperCase() !== row.gameMode) {
      const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(slotRegistrations).where(eq(slotRegistrations.scheduleId, id))
      if (Number(n ?? 0) > 0) throw new SlotError('Mode BR/CS tidak bisa diubah setelah ada pendaftaran.', 'VALIDASI')
    }
    const merged = validateScheduleInput({ ...row, ...patch })
    if (!merged.ok) throw new SlotError(merged.error, 'VALIDASI')
    await tx.update(slotSchedules).set({ ...merged.value, updatedAt: new Date() }).where(eq(slotSchedules.id, id))
  })
  return (await getSchedule(id))!
}

/**
 * Hapus jadwal beserta SEMUA pendaftarnya (termasuk catatan pembayaran dan alur
 * bot yang menunjuk ke jadwal ini). Mengunci baris jadwal dengan cara yang sama
 * seperti registerSlot. Untuk jadwal hasil siklus harian, tanggalnya dimasukkan
 * ke daftar tanggal tutup siklus supaya tidak dibuat ulang otomatis.
 * Tim BR yang sudah diterima tetap ada di Daftar Tim Resmi seri-nya.
 */
export async function deleteSchedule(id: string): Promise<{ removedRegistrations: number }> {
  return sessionDb.transaction(async (tx) => {
    const [schedule] = await tx.select().from(slotSchedules).where(eq(slotSchedules.id, id)).for('update')
    if (!schedule) throw new SlotError('Jadwal tidak ditemukan.', 'TIDAK_ADA')
    const regs = await tx.select({ id: slotRegistrations.id }).from(slotRegistrations).where(eq(slotRegistrations.scheduleId, id))
    const regIds = regs.map((r) => r.id)
    if (regIds.length > 0) {
      await tx.delete(duitkuPayments).where(inArray(duitkuPayments.registrationId, regIds))
      await tx.delete(ipaymuPayments).where(inArray(ipaymuPayments.registrationId, regIds))
      await tx.delete(midtransPayments).where(inArray(midtransPayments.registrationId, regIds))
      await tx.delete(slotRegistrations).where(eq(slotRegistrations.scheduleId, id))
    }
    await tx.delete(slotFlows).where(eq(slotFlows.scheduleId, id))
    await tx.delete(slotSchedules).where(eq(slotSchedules.id, id))
    if (schedule.cycleId) {
      const [cycle] = await tx.select().from(slotCycles).where(eq(slotCycles.id, schedule.cycleId)).for('update')
      if (cycle) {
        const closedDates = cleanDates([...(cycle.closedDates ?? []), `${schedule.slotDate}@${schedule.slotTime}`])
        await tx.update(slotCycles).set({ closedDates, updatedAt: new Date() }).where(eq(slotCycles.id, cycle.id))
      }
    }
    return { removedRegistrations: regIds.length }
  })
}

// ============================================================
// Siklus harian (jadwal otomatis tiap hari)
// ============================================================

export interface SlotCycleView {
  id: string
  code: string
  gameMode: 'BR' | 'CS'
  maxSlots: number
  fee: number
  /** Tanggal tutup (YYYY-MM-DD): semua sesi tanggal itu tutup */
  closedDates: string[]
  /** Jam main (0-23) yang sesinya dibuka (hijau). Siklus selalu mencakup semua jam main; jam di luar daftar = sesi tutup */
  openHours: number[]
  /** Apakah siklus sedang menerima pendaftaran saat ini */
  openNow: boolean
}

type CycleRow = typeof slotCycles.$inferSelect

const SESSION_KEY = /^\d{4}-\d{2}-\d{2}@\d{2}:\d{2}$/

/** Daftar tanggal tutup: "YYYY-MM-DD" (seharian) atau "YYYY-MM-DD@JJ:MM" (satu sesi yang dihapus admin) */
function cleanDates(input: unknown): string[] {
  if (!Array.isArray(input)) return []
  const items = input
    .map((v) => String(v ?? '').trim())
    .filter((v) => isValidSlotDate(v) || (SESSION_KEY.test(v) && isValidSlotDate(v.slice(0, 10))))
  return Array.from(new Set(items)).sort().slice(0, 600)
}

function plainDates(input: unknown): string[] {
  return cleanDates(input).filter((v) => !v.includes('@'))
}

function cleanHours(input: unknown): number[] {
  if (!Array.isArray(input)) return []
  const hours = input.map((v) => Number(v)).filter((n) => Number.isInteger(n) && n >= 0 && n <= 23)
  return Array.from(new Set(hours)).sort((a, b) => a - b)
}

/** Pendaftaran berhenti sekian menit setelah jam main (jam main 20.00 → tutup 20.15) */
const REGISTRATION_GRACE_MINUTES = 15

/** Sesi 00.00 dihitung sebagai ujung tanggalnya (main tengah malam menuju hari berikutnya) */
function isMidnightSession(slotTime: string): boolean {
  return slotTime === '00:00'
}

/**
 * Jendela pendaftaran satu sesi dalam menit sejak 00.00 WIB tanggal sesi itu.
 * Setiap sesi hanya aktif pada tanggalnya: buka 15 menit sebelum jam main dan
 * tutup 15 menit setelah jam main. Setelah cutoff, sesi menunggu reset tanggal berikutnya.
 */
function registrationWindow(slotTime: string): { open: number; close: number } {
  const [h = 0, m = 0] = slotTime.split(':').map(Number)
  const play = h * 60 + m
  return { open: Math.max(0, play - 24 * 60 + REGISTRATION_GRACE_MINUTES), close: play + REGISTRATION_GRACE_MINUTES }
}

/** Menit sejak 00.00 WIB pada `date` (bisa negatif atau >1440 untuk hari lain) */
function minutesSince(date: string, now: Date): number {
  const dayStart = new Date(`${date}T00:00:00Z`).getTime() - 7 * 3_600_000
  return Math.floor((now.getTime() - dayStart) / 60_000)
}

/** Hari terakhir sebuah sesi masih relevan (sesi 00.00 tutup esok harinya) */
function sessionEndDate(slotDate: string, slotTime: string): string {
  return slotDate
}

function sessionHour(slotTime: string): number {
  return Number(slotTime.split(':')[0] ?? 0)
}

function sessionTime(hour: number): string {
  return `${String(hour).padStart(2, '0')}:00`
}

/** Alasan tertutup, atau null bila sesi ini sedang menerima pendaftaran */
function cycleClosedReason(
  cycle: Pick<CycleRow, 'closedDates' | 'openHours'>,
  date: string,
  slotTime: string,
  now: Date = new Date()
): string | null {
  const closed = cleanDates(cycle.closedDates)
  if (closed.includes(date)) return 'Tanggal ini ditutup admin'
  if (closed.includes(`${date}@${slotTime}`)) return 'Sesi ini ditutup admin'
  if (!(cycle.openHours ?? []).includes(sessionHour(slotTime))) return 'Sesi ini ditutup admin'
  const win = registrationWindow(slotTime)
  const minute = minutesSince(date, now)
  if (minute < win.open) return 'Pendaftaran belum dibuka'
  if (minute > win.close) return `Lewat jam main ${slotTime}+15 mnt, pendaftaran sudah tutup`
  return null
}

function cycleIsOpen(
  cycle: Pick<CycleRow, 'closedDates' | 'openHours'>,
  date: string,
  slotTime: string,
  now: Date = new Date()
): boolean {
  return cycleClosedReason(cycle, date, slotTime, now) === null
}

function csFormatOf(code: string): string {
  const match = /\b([1-4])\s*v(?:s)?\s*([1-4])\b/i.exec(code)
  return match ? `${match[1]}v${match[2]}` : 'CS'
}

function csBatchNumber(code: string): number {
  const match = /\bC(\d+)\b/i.exec(code)
  return match ? Number(match[1]) : 0
}

function csClosedReason(
  cycle: Pick<CycleRow, 'closedDates' | 'openHours'>,
  date: string,
): string | null {
  const closed = cleanDates(cycle.closedDates)
  if (closed.includes(date)) return 'Tanggal ini ditutup admin'
  if (closed.includes(`${date}@CS`)) return 'Sesi CS ini ditutup admin'
  if (!(cycle.openHours ?? []).length) return 'CS sedang ditutup admin'
  return null
}

/** CS tidak memakai jam: satu hari memiliki antrean C1, C2, C3, dan seterusnya. */
function cycleOpenNow(cycle: Pick<CycleRow, 'code' | 'gameMode' | 'closedDates' | 'openHours'>): boolean {
  const today = todayWib()
  if (cycle.gameMode === 'CS') return csClosedReason(cycle, today) === null
  return (cycle.openHours ?? []).some(
    (hour) =>
      cycleIsOpen(cycle, today, sessionTime(hour)) || (hour === 0 && cycleIsOpen(cycle, addDays(today, -1), '00:00'))
  )
}

function cycleView(row: CycleRow): SlotCycleView {
  return {
    id: row.id,
    code: row.code,
    gameMode: row.gameMode === 'CS' ? 'CS' : 'BR',
    maxSlots: row.maxSlots,
    fee: row.fee,
    closedDates: plainDates(row.closedDates),
    openHours: cleanHours(row.openHours),
    openNow: cycleOpenNow(row),
  }
}

/** Seri otomatis per sesi: BR satu seri per siklus per hari; CS satu seri bersama per hari */
function autoSeriesName(cycle: Pick<CycleRow, 'code' | 'gameMode'>, date: string, slotTime: string): string {
  const [y, m, d] = date.split('-')
  const stamp = `${d}/${m}/${y}`
  const format = /\b([1-4])\s*v(?:s)?\s*([1-4])\b/i.exec(cycle.code)
  const csName = format ? `Clash Squad ${format[1]}v${format[2]}` : 'Clash Squad'
  return (cycle.gameMode === 'CS' ? `${csName} · ${stamp}` : `${slotTime} ${cycle.code} · ${stamp}`).slice(0, 60)
}

async function ensureSeries(name: string): Promise<string> {
  const find = async () => {
    const [row] = await sessionDb.select({ id: tournaments.id }).from(tournaments).where(eq(tournaments.name, name)).limit(1)
    return row?.id ?? null
  }
  const existing = await find()
  if (existing) return existing
  await sessionDb
    .insert(tournaments)
    .values({ id: newId(), name, createdAt: new Date(), status: 'BERLANGSUNG' })
    .onConflictDoNothing()
  const created = await find()
  if (!created) throw new SlotError('Seri otomatis gagal dibuat.', 'VALIDASI')
  return created
}

let lastCycleSync = 0
const CYCLE_SYNC_MS = 10_000

/**
 * Pastikan tiap siklus punya jadwal untuk HARI INI (WIB) dan status BUKA/TUTUP-nya
 * mengikuti tanggal tutup + jam buka. Dipanggil saat jadwal dibaca (tanpa cron);
 * `force` melewati jeda 10 detik, dipakai saat peserta mendaftar.
 */
export async function syncCycleSchedules(force = false): Promise<void> {
  const nowMs = Date.now()
  if (!force && nowMs - lastCycleSync < CYCLE_SYNC_MS) return
  lastCycleSync = nowMs
  try {
    await runCycleSync()
  } catch (error) {
    // Jangan sampai pendaftaran/daftar jadwal ikut gagal bila tabel siklus belum siap
    console.error('Sinkronisasi siklus slot gagal:', error)
  }
}

/**
 * Sesi siklus yang sudah lebih dari 5 jam lewat jam main dan TIDAK punya riwayat match dihapus supaya daftar tidak penuh.
 * Sesi yang punya match (atau pendaftar yang masih menunggu verifikasi admin) dibiarkan.
 */
async function purgeOldCycleSessions(now: Date): Promise<void> {
  const rows = await sessionDb
    .select({ id: slotSchedules.id, tournamentId: slotSchedules.tournamentId, slotDate: slotSchedules.slotDate, slotTime: slotSchedules.slotTime })
    .from(slotSchedules)
    .where(and(isNotNull(slotSchedules.cycleId), lte(slotSchedules.slotDate, todayWib())))
  const old = rows.filter((row) => {
    const [h = 0, m = 0] = row.slotTime.split(':').map(Number)
    const play = isMidnightSession(row.slotTime) ? 24 * 60 : h * 60 + m
    return minutesSince(row.slotDate, now) > play + 5 * 60
  })
  if (old.length === 0) return
  const pending = await sessionDb
    .select({ scheduleId: slotRegistrations.scheduleId })
    .from(slotRegistrations)
    .where(and(inArray(slotRegistrations.scheduleId, old.map((r) => r.id)), eq(slotRegistrations.status, 'MENUNGGU_VERIFIKASI')))
  const pendingIds = new Set(pending.map((r) => r.scheduleId))
  const seriesIds = Array.from(new Set(old.map((r) => r.tournamentId)))
  const withMatches = await sessionDb.select({ id: matches.tournamentId }).from(matches).where(inArray(matches.tournamentId, seriesIds))
  const hasMatches = new Set(withMatches.map((r) => r.id))
  const doomed = old.filter((r) => !pendingIds.has(r.id) && !hasMatches.has(r.tournamentId))
  if (doomed.length === 0) return
  const doomedIds = doomed.map((r) => r.id)
  await sessionDb.delete(slotRegistrations).where(inArray(slotRegistrations.scheduleId, doomedIds))
  await sessionDb.delete(slotSchedules).where(inArray(slotSchedules.id, doomedIds))
  // Seri otomatis yang jadi kosong (tanpa match, snapshot, atau tautan chat) ikut dihapus
  for (const tournamentId of Array.from(new Set(doomed.map((r) => r.tournamentId)))) {
    const [other] = await sessionDb.select({ id: slotSchedules.id }).from(slotSchedules).where(eq(slotSchedules.tournamentId, tournamentId)).limit(1)
    if (other) continue
    const [snap] = await sessionDb.select({ id: snapshots.id }).from(snapshots).where(eq(snapshots.tournamentId, tournamentId)).limit(1)
    const [chat] = await sessionDb.select({ id: botChatSessions.id }).from(botChatSessions).where(eq(botChatSessions.tournamentId, tournamentId)).limit(1)
    const [bind] = await sessionDb.select({ id: botBindings.id }).from(botBindings).where(eq(botBindings.tournamentId, tournamentId)).limit(1)
    const [pair] = await sessionDb.select({ id: botPairings.id }).from(botPairings).where(eq(botPairings.tournamentId, tournamentId)).limit(1)
    if (snap || chat || bind || pair) continue
    await sessionDb.delete(teams).where(eq(teams.tournamentId, tournamentId))
    await sessionDb.delete(audits).where(eq(audits.tournamentId, tournamentId))
    await sessionDb.delete(tournaments).where(eq(tournaments.id, tournamentId))
  }
}

async function runCycleSync(): Promise<void> {
  const cycles = await sessionDb.select().from(slotCycles)
  if (cycles.length === 0) return
  const now = new Date()
  const date = todayWib()
  const yesterday = addDays(date, -1)
  const tomorrow = addDays(date, 1)
  // Sesi yang sudah lewat harinya (sesi 00.00 baru lewat setelah tanggal esoknya berakhir)
  const olderRows = await sessionDb
    .select({ id: slotSchedules.id, slotDate: slotSchedules.slotDate, slotTime: slotSchedules.slotTime, status: slotSchedules.status })
    .from(slotSchedules)
    .where(and(isNotNull(slotSchedules.cycleId), lt(slotSchedules.slotDate, date)))
  const pastRows = olderRows.filter((row) => sessionEndDate(row.slotDate, row.slotTime) < date)
  const pastOpen = pastRows.filter((row) => row.status === 'BUKA').map((row) => row.id)
  if (pastOpen.length > 0) {
    await sessionDb.update(slotSchedules).set({ status: 'TUTUP', updatedAt: new Date() }).where(inArray(slotSchedules.id, pastOpen))
  }
  // Reset hari: pendaftar sesi yang sudah lewat (termasuk yang berhasil/DITERIMA) dihapus supaya daftar tidak penuh.
  // Yang masih MENUNGGU_VERIFIKASI dibiarkan agar bukti bayar peserta tidak hilang sebelum admin memutuskan.
  if (pastRows.length > 0) {
    await sessionDb
      .delete(slotRegistrations)
      .where(
        and(
          inArray(slotRegistrations.scheduleId, pastRows.map((row) => row.id)),
          ne(slotRegistrations.status, 'MENUNGGU_VERIFIKASI')
        )
      )
  }
  await purgeOldCycleSessions(now)
  const existing = await sessionDb
    .select()
    .from(slotSchedules)
    .where(and(isNotNull(slotSchedules.cycleId), inArray(slotSchedules.slotDate, [yesterday, date, tomorrow])))
  const byKey = new Map(existing.map((row) => [`${row.cycleId}|${row.slotDate}|${row.slotTime}`, row]))
  const hasSessionRow = new Set(byKey.keys())
  for (const cycle of cycles) {
    if (cycle.gameMode === 'CS') {
      // CS tidak memakai jam. Hanya satu antrean harian per format; batch berikutnya
      // dibuat saat batch terakhir mencapai kapasitas 4 tim.
      const dayRows = existing.filter((row) => row.cycleId === cycle.id && row.slotDate === date)
      const legacyRows = dayRows.filter((row) => !/^C\d+\b/i.test(row.code))
      if (legacyRows.length) {
        await sessionDb.update(slotSchedules).set({ status: 'TUTUP', updatedAt: new Date() }).where(inArray(slotSchedules.id, legacyRows.map((row) => row.id)))
      }
      const batches = dayRows.filter((row) => /^C\d+\b/i.test(row.code)).sort((a, b) => csBatchNumber(a.code) - csBatchNumber(b.code))
      const closedReason = csClosedReason(cycle, date)
      if (!batches.length) {
        const tournamentId = await ensureSeries(autoSeriesName(cycle, date, '00:00'))
        await sessionDb.insert(slotSchedules).values({
          id: newId(), tournamentId, slotDate: date, slotTime: '00:00',
          code: `C1 ${csFormatOf(cycle.code)}`.slice(0, 40), gameMode: 'CS', maxSlots: cycle.maxSlots,
          fee: cycle.fee, status: closedReason ? 'TUTUP' : 'BUKA', cycleId: cycle.id,
        }).onConflictDoNothing()
      } else {
        const last = batches[batches.length - 1]!
        const [{ n }] = await sessionDb.select({ n: sql<number>`count(*)::int` }).from(slotRegistrations).where(and(
          eq(slotRegistrations.scheduleId, last.id),
          inArray(slotRegistrations.status, ['MENUNGGU_BUKTI', 'MENUNGGU_VERIFIKASI', 'DITERIMA'])
        ))
        const desiredStatus = closedReason ? 'TUTUP' : 'BUKA'
        if (last.status !== desiredStatus) await sessionDb.update(slotSchedules).set({ status: desiredStatus, updatedAt: new Date() }).where(eq(slotSchedules.id, last.id))
        if (!closedReason && Number(n ?? 0) >= last.maxSlots) {
          const nextNumber = csBatchNumber(last.code) + 1
          const tournamentId = last.tournamentId
          await sessionDb.insert(slotSchedules).values({
            id: newId(), tournamentId, slotDate: date, slotTime: '00:00',
            code: `C${nextNumber} ${csFormatOf(cycle.code)}`.slice(0, 40), gameMode: 'CS', maxSlots: cycle.maxSlots,
            fee: cycle.fee, status: 'BUKA', cycleId: cycle.id,
          }).onConflictDoNothing()
        }
      }
      continue
    }
    // BR: perbarui status sesi berbasis jam seperti sebelumnya.
    for (const row of existing) {
      if (row.cycleId !== cycle.id) continue
      if (sessionEndDate(row.slotDate, row.slotTime) < date) continue
      const status = cycleIsOpen(cycle, row.slotDate, row.slotTime, now) ? 'BUKA' : 'TUTUP'
      if (row.status !== status) {
        await sessionDb.update(slotSchedules).set({ status, updatedAt: new Date() }).where(eq(slotSchedules.id, row.id))
      }
    }
    // 2) Buat sesi yang jendelanya sedang berjalan. Tiap jam main punya tepat satu sesi aktif (rolling 24 jam),
    //    termasuk sesi yang ditutup admin supaya alasannya tampil di bot/web.
    for (let hour = 0; hour < 24; hour++) {
      const slotTime = sessionTime(hour)
      const win = registrationWindow(slotTime)
      for (const d of [yesterday, date, tomorrow]) {
        if (hasSessionRow.has(`${cycle.id}|${d}|${slotTime}`)) continue
        // Sesi yang dihapus admin (…@JJ:MM) tidak dibuat ulang
        if (cleanDates(cycle.closedDates).includes(`${d}@${slotTime}`)) continue
        const minute = minutesSince(d, now)
        if (minute < win.open || minute > win.close) continue
        const tournamentId = await ensureSeries(autoSeriesName(cycle, d, slotTime))
        await sessionDb
          .insert(slotSchedules)
          .values({
            id: newId(),
            tournamentId,
            slotDate: d,
            slotTime,
            code: `${slotTime} ${cycle.code}`.slice(0, 40),
            gameMode: cycle.gameMode,
            maxSlots: cycle.maxSlots,
            fee: cycle.fee,
            status: cycleIsOpen(cycle, d, slotTime, now) ? 'BUKA' : 'TUTUP',
            cycleId: cycle.id,
          })
          .onConflictDoNothing()
      }
    }
  }
}

export interface CycleInput {
  code: string
  gameMode: 'BR' | 'CS'
  fee: number
  /** Format Clash Squad (1v1..4v4); hanya untuk CS */
  format?: string
}

export function validateCycleInput(raw: Record<string, unknown>): { ok: true; value: CycleInput } | { ok: false; error: string } {
  const rawMode = String(raw.gameMode ?? 'BR').toUpperCase()
  if (rawMode !== 'BR' && rawMode !== 'CS') return { ok: false, error: 'Mode permainan harus BR atau CS.' }
  const fee = Number(raw.fee)
  if (!Number.isInteger(fee) || fee < 1 || fee > 100_000_000) return { ok: false, error: 'Biaya harus 1-100.000.000 rupiah.' }
  const code = sanitizeTeamLabel(String(raw.code ?? '')).slice(0, 40)
  const rawFormat = String(raw.format ?? '').toLowerCase().replace(/\s|vs/g, (x) => (x === 'vs' ? 'v' : ''))
  const format = rawMode === 'CS' && /^[1-4]v[1-4]$/.test(rawFormat) ? rawFormat : undefined
  return { ok: true, value: { code, gameMode: rawMode, fee, format } }
}

export async function listCycles(): Promise<SlotCycleView[]> {
  const rows = await sessionDb.select().from(slotCycles).orderBy(asc(slotCycles.createdAt)).limit(100)
  return rows.map(cycleView)
}

export async function createCycle(input: CycleInput): Promise<SlotCycleView> {
  // Clash Squad tanpa format tertentu: otomatis membuat 1v1, 2v2, 3v3 dan 4v4 sekaligus (tiap format punya jam buka sendiri)
  if (input.gameMode === 'CS' && !input.format && !input.code) {
    let first: SlotCycleView | null = null
    for (const format of ['1v1', '2v2', '3v3', '4v4']) {
      const created = await createCycle({ ...input, format })
      first = first ?? created
    }
    return first!
  }
  let code = input.code
  if (!code) {
    const same = await sessionDb.select({ id: slotCycles.id, code: slotCycles.code }).from(slotCycles).where(eq(slotCycles.gameMode, input.gameMode))
    const prefix = input.gameMode === 'CS' && input.format ? input.format : input.gameMode
    const sameFormat = same.filter((row) => (row.code ?? '').toLowerCase().startsWith(prefix.toLowerCase()))
    code = `${prefix} C${(input.format ? sameFormat.length : same.length) + 1}`
  }
  const id = newId()
  await sessionDb.insert(slotCycles).values({
    id,
    code,
    gameMode: input.gameMode,
    // Kolom lama; siklus kini mencakup semua jam main
    slotTime: '00:00',
    maxSlots: input.gameMode === 'CS' ? 4 : 12,
    fee: input.fee,
    // Siklus baru aktif di semua jam main (hijau); admin tinggal menutup sesi/tanggal tertentu
    openHours: Array.from({ length: 24 }, (_, hour) => hour),
  })
  await syncCycleSchedules(true)
  const [row] = await sessionDb.select().from(slotCycles).where(eq(slotCycles.id, id))
  return cycleView(row!)
}

/** Ubah tanggal tutup dan/atau jam buka satu siklus */
export async function updateCycle(id: string, patch: { closedDates?: unknown; openHours?: unknown }): Promise<SlotCycleView> {
  const set: Partial<typeof slotCycles.$inferInsert> = { updatedAt: new Date() }
  if (patch.closedDates !== undefined) {
    // Tanggal biasa diganti sesuai kiriman admin; sesi tunggal yang dihapus (…@JJ:MM) tetap dipertahankan
    const [current] = await sessionDb.select({ closedDates: slotCycles.closedDates }).from(slotCycles).where(eq(slotCycles.id, id))
    const keep = cleanDates(current?.closedDates).filter((v) => v.includes('@'))
    set.closedDates = cleanDates([...plainDates(patch.closedDates), ...keep])
  }
  if (patch.openHours !== undefined) set.openHours = cleanHours(patch.openHours)
  const updated = await sessionDb.update(slotCycles).set(set).where(eq(slotCycles.id, id)).returning()
  if (updated.length === 0) throw new SlotError('Siklus tidak ditemukan.', 'TIDAK_ADA')
  await syncCycleSchedules(true)
  return cycleView(updated[0]!)
}

/**
 * Hapus siklus. Jadwal hari ini yang belum punya pendaftar ikut dihapus; yang sudah
 * punya pendaftar dilepas dari siklus dan ditutup (hapus lewat daftar jadwal bila perlu).
 */
export async function deleteCycle(id: string): Promise<void> {
  await sessionDb.transaction(async (tx) => {
    const [cycle] = await tx.select().from(slotCycles).where(eq(slotCycles.id, id)).for('update')
    if (!cycle) throw new SlotError('Siklus tidak ditemukan.', 'TIDAK_ADA')
    const instances = await tx.select().from(slotSchedules).where(eq(slotSchedules.cycleId, id))
    for (const instance of instances) {
      const [{ n }] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(slotRegistrations)
        .where(eq(slotRegistrations.scheduleId, instance.id))
      if (Number(n ?? 0) > 0) {
        await tx.update(slotSchedules).set({ cycleId: null, status: 'TUTUP', updatedAt: new Date() }).where(eq(slotSchedules.id, instance.id))
      } else {
        await tx.delete(slotSchedules).where(eq(slotSchedules.id, instance.id))
      }
    }
    await tx.delete(slotCycles).where(eq(slotCycles.id, id))
  })
}

// ============================================================
// Pendaftaran
// ============================================================

/** Satu pendaftaran + info jadwalnya. Bukti pembayaran hanya untuk admin / lapisan bot. */
export interface SlotRegistrationRecord {
  id: string
  scheduleId: string
  scheduleCode: string
  slotDate: string
  slotTime: string
  scheduleStatus: 'BUKA' | 'TUTUP'
  maxSlots: number
  fee: number
  /** Posisi slot yang dipegang (1 = terawal), 0 = di luar kuota */
  slotNumber: number
  tournamentId: string
  tournamentName: string
  provider: string
  chatId: string
  userId: string
  userName: string | null
  userHandle: string | null
  teamName: string
  representative: string
  whatsappNumber: string | null
  /** Nomor lain yang masuk grup menggantikan nomor profil (opsional) */
  groupWhatsappNumber: string | null
  gameMode: 'BR' | 'CS'
  status: SlotRegStatus
  code: string
  heldUntil: Date | null
  overQuota: boolean
  hasProof: boolean
  proofFileId: string | null
  proofAsDocument: boolean
  /** Data URL bukti — hanya untuk provider tanpa file_id (mis. WhatsApp nanti) */
  proofImage: string | null
  proofSentAt: Date | null
  decidedAt: Date | null
  decidedBy: string | null
  rejectReason: string | null
  adminNotices: SlotAdminNotice[]
  createdAt: Date
  /** Waktu perubahan terakhir — saat kedaluwarsa, ini adalah waktu slot dilepas */
  updatedAt: Date
}

/** Hitung pendaftaran yang memakai slot pada satu jadwal (harus di dalam transaksi yang mengunci jadwal) */
async function countActive(tx: SessionTx, scheduleId: string): Promise<number> {
  const [{ n }] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(slotRegistrations)
    .where(
      and(
        eq(slotRegistrations.scheduleId, scheduleId),
        or(
          eq(slotRegistrations.status, 'DITERIMA'),
          and(eq(slotRegistrations.status, 'MENUNGGU_VERIFIKASI'), eq(slotRegistrations.overQuota, false))
        )
      )
    )
  return Number(n ?? 0)
}

/**
 * Dipakai saat pembayaran masuk: apakah jadwal masih punya tempat? (pendaftaran ini sendiri belum dihitung
 * karena statusnya masih MENUNGGU_BUKTI/KEDALUWARSA). Tidak ada penahanan slot sebelum bayar.
 */
export async function scheduleHasRoom(tx: SessionTx, scheduleId: string): Promise<boolean> {
  const [schedule] = await tx.select().from(slotSchedules).where(eq(slotSchedules.id, scheduleId)).for('update')
  if (!schedule) return false
  return (await countActive(tx, scheduleId)) < schedule.maxSlots
}

/** Nomor slot berdasarkan urutan waktu daftar di antara pendaftaran yang dihitung */
async function slotNumberMap(scheduleIds: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>()
  if (scheduleIds.length === 0) return out
  const rows = await sessionDb
    .select({ id: slotRegistrations.id, scheduleId: slotRegistrations.scheduleId })
    .from(slotRegistrations)
    .where(
      and(
        inArray(slotRegistrations.scheduleId, scheduleIds),
        or(
          eq(slotRegistrations.status, 'DITERIMA'),
          and(eq(slotRegistrations.status, 'MENUNGGU_VERIFIKASI'), eq(slotRegistrations.overQuota, false))
        )
      )
    )
    .orderBy(asc(slotRegistrations.createdAt), asc(slotRegistrations.id))
  const perSchedule = new Map<string, number>()
  for (const row of rows) {
    const next = (perSchedule.get(row.scheduleId) ?? 0) + 1
    perSchedule.set(row.scheduleId, next)
    out.set(row.id, next)
  }
  return out
}

async function registrationRecords(rows: RegistrationRow[]): Promise<SlotRegistrationRecord[]> {
  if (rows.length === 0) return []
  const scheduleRows = await sessionDb
    .select()
    .from(slotSchedules)
    .where(inArray(slotSchedules.id, Array.from(new Set(rows.map((r) => r.scheduleId)))))
  const views = new Map((await scheduleViews(scheduleRows)).map((v) => [v.id, v]))
  const numbers = await slotNumberMap(scheduleRows.map((s) => s.id))
  return rows.map((row) => {
    const s = views.get(row.scheduleId)
    return {
      id: row.id,
      scheduleId: row.scheduleId,
      scheduleCode: s?.code ?? '(jadwal dihapus)',
      slotDate: s?.slotDate ?? '',
      slotTime: s?.slotTime ?? '',
      scheduleStatus: s?.status ?? 'TUTUP',
      maxSlots: s?.maxSlots ?? 0,
      fee: s?.fee ?? 0,
      slotNumber: row.overQuota ? 0 : (numbers.get(row.id) ?? 0),
      tournamentId: s?.tournamentId ?? '',
      tournamentName: s?.tournamentName ?? '-',
      provider: row.provider,
      chatId: row.chatId,
      userId: row.userId,
      userName: row.userName,
      userHandle: row.userHandle,
      teamName: row.teamName,
      representative: row.representative,
      whatsappNumber: row.whatsappNumber,
      groupWhatsappNumber: row.groupWhatsappNumber ?? null,
      gameMode: s?.gameMode ?? 'BR',
      status: row.status as SlotRegStatus,
      code: row.code,
      heldUntil: row.heldUntil,
      overQuota: row.overQuota,
      hasProof: Boolean(row.proofFileId || row.proofImage),
      proofFileId: row.proofFileId,
      proofAsDocument: row.proofAsDocument,
      proofImage: row.proofImage,
      proofSentAt: row.proofSentAt,
      decidedAt: row.decidedAt,
      decidedBy: row.decidedBy,
      rejectReason: row.rejectReason,
      adminNotices: row.adminNotices ?? [],
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    }
  })
}

export async function getRegistrationRecord(id: string): Promise<SlotRegistrationRecord | null> {
  const [row] = await sessionDb.select().from(slotRegistrations).where(eq(slotRegistrations.id, id))
  if (!row) return null
  return (await registrationRecords([row]))[0] ?? null
}

/** Pendaftaran pada satu jadwal untuk panel admin (terbaru dulu) */
export async function listRegistrationsForAdmin(scheduleId: string): Promise<SlotRegistrationRecord[]> {
  const rows = await sessionDb
    .select()
    .from(slotRegistrations)
    .where(eq(slotRegistrations.scheduleId, scheduleId))
    .orderBy(desc(slotRegistrations.createdAt), desc(slotRegistrations.id))
    .limit(500)
  return registrationRecords(rows)
}

/** Bukti yang menunggu keputusan admin (terbaru dulu) */
export async function listPendingVerifications(limit = 10): Promise<SlotRegistrationRecord[]> {
  const rows = await sessionDb
    .select()
    .from(slotRegistrations)
    .where(eq(slotRegistrations.status, 'MENUNGGU_VERIFIKASI'))
    .orderBy(asc(slotRegistrations.proofSentAt), asc(slotRegistrations.id))
    .limit(limit)
  return registrationRecords(rows)
}

/** Pendaftaran milik satu chat (chat pribadi peserta) */
export async function listMyRegistrations(provider: string, chatId: string): Promise<SlotRegistrationRecord[]> {
  const rows = await sessionDb
    .select()
    .from(slotRegistrations)
    .where(and(eq(slotRegistrations.provider, provider), eq(slotRegistrations.chatId, chatId)))
    .orderBy(desc(slotRegistrations.createdAt), desc(slotRegistrations.id))
    .limit(10)
  return registrationRecords(rows)
}

/**
 * Pendaftaran yang masih boleh menerima bukti: belum kirim bukti, atau
 * baru kedaluwarsa (di bawah 24 jam) — uang mungkin sudah ditransfer.
 */
export async function findProofTargets(provider: string, chatId: string): Promise<SlotRegistrationRecord[]> {
  const since = new Date(Date.now() - LATE_PROOF_WINDOW_MS)
  const rows = await sessionDb
    .select()
    .from(slotRegistrations)
    .where(
      and(
        eq(slotRegistrations.provider, provider),
        eq(slotRegistrations.chatId, chatId),
        or(
          eq(slotRegistrations.status, 'MENUNGGU_BUKTI'),
          and(eq(slotRegistrations.status, 'KEDALUWARSA'), gt(slotRegistrations.updatedAt, since))
        )
      )
    )
    .orderBy(desc(slotRegistrations.createdAt))
    .limit(5)
  return registrationRecords(rows)
}

/** Normalisasi nomor Indonesia ke format internasional untuk notifikasi WhatsApp. */
export function normalizeWhatsappNumber(raw: unknown): string | null {
  const source = String(raw ?? '').trim()
  if (!source) return null
  // Spasi, tanda -, titik, kurung, dan + tidak berpengaruh; "+62 0812…" dan "0812…" dianggap sama
  let digits = source.replace(/\D/g, '')
  if (source.startsWith('00')) digits = digits.slice(2)
  if (digits.startsWith('62')) digits = `62${digits.slice(2).replace(/^0+/, '')}`
  else if (digits.startsWith('0')) digits = `62${digits.replace(/^0+/, '')}`
  else if (digits.startsWith('8')) digits = `62${digits}`
  if (digits.length < 10 || digits.length > 15 || digits.startsWith('0')) return null
  return `+${digits}`
}

export interface RegisterSlotInput {
  provider: string
  chatId: string
  userId: string
  userName?: string | null
  userHandle?: string | null
  scheduleId: string
  teamName: string
  representative: string
  whatsappNumber?: string | null
  groupWhatsappNumber?: string | null
}

export interface RegisterSlotResult {
  record: SlotRegistrationRecord
  holdMinutes: number
}

function randomSlotCode(): string {
  let out = ''
  for (let i = 0; i < 6; i++) out += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]
  return out
}

async function newRegistrationCode(tx: SessionTx): Promise<string> {
  for (let attempt = 0; attempt < 8; attempt++) {
    const code = randomSlotCode()
    const [hit] = await tx.select({ id: slotRegistrations.id }).from(slotRegistrations).where(eq(slotRegistrations.code, code))
    if (!hit) return code
  }
  throw new SlotError('Kode daftar tidak dapat dibuat. Coba lagi.', 'VALIDASI')
}

/**
 * Daftarkan tim ke satu jadwal. Satu transaksi mengunci baris jadwal,
 * lalu memeriksa: jadwal buka, belum terdaftar, nama tim belum dipakai,
 * batas lintas jadwal bila dikonfigurasi, batas kecepatan, dan slot tersisa.
 */
export async function registerSlot(input: RegisterSlotInput): Promise<RegisterSlotResult> {
  await syncCycleSchedules(true)
  const config = await getSlotConfig()
  const now = new Date()
  const heldUntil = null
  const id = await sessionDb.transaction(async (tx) => {
    let [schedule] = await tx.select().from(slotSchedules).where(eq(slotSchedules.id, input.scheduleId)).for('update')
    if (!schedule) throw new SlotError('Jadwal tidak ditemukan.', 'TIDAK_ADA')
    if (schedule.status !== 'BUKA') throw new SlotError('Jadwal ini sudah ditutup.', 'TUTUP')
    const [cycle] = schedule.cycleId
      ? await tx.select().from(slotCycles).where(eq(slotCycles.id, schedule.cycleId)).for('update')
      : []
    // CS adalah antrean batch, bukan jadwal jam. Bila batch terpilih sudah penuh
    // oleh pendaftar sebelumnya, arahkan pendaftar ini ke C berikutnya.
    if (schedule.gameMode === 'CS' && cycle) {
      const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(slotRegistrations).where(and(
        eq(slotRegistrations.scheduleId, schedule.id),
        inArray(slotRegistrations.status, ['MENUNGGU_BUKTI', 'MENUNGGU_VERIFIKASI', 'DITERIMA'])
      ))
      if (Number(n ?? 0) >= schedule.maxSlots) {
        const candidates = await tx.select().from(slotSchedules).where(and(
          eq(slotSchedules.cycleId, cycle.id), eq(slotSchedules.slotDate, schedule.slotDate), eq(slotSchedules.gameMode, 'CS')
        ))
        const nextNumber = Math.max(0, ...candidates.map((row) => csBatchNumber(row.code))) + 1
        let next = candidates.find((row) => csBatchNumber(row.code) === nextNumber)
        if (!next) {
          const id = newId()
          await tx.insert(slotSchedules).values({
            id, tournamentId: schedule.tournamentId, slotDate: schedule.slotDate, slotTime: '00:00',
            code: `C${nextNumber} ${csFormatOf(cycle.code)}`.slice(0, 40), gameMode: 'CS', maxSlots: cycle.maxSlots,
            fee: cycle.fee, status: 'BUKA', cycleId: cycle.id,
          }).onConflictDoNothing()
          ;[next] = await tx.select().from(slotSchedules).where(eq(slotSchedules.id, id))
        }
        if (next) schedule = next
      }
    }
    const cutoffReason = cycle
      ? (schedule.gameMode === 'CS' ? csClosedReason(cycle, schedule.slotDate) : cycleClosedReason(cycle, schedule.slotDate, schedule.slotTime, now))
      : (() => {
          const minute = minutesSince(schedule.slotDate, now)
          const win = registrationWindow(schedule.slotTime)
          if (minute < win.open) return 'Pendaftaran belum dibuka'
          if (minute > win.close) return `Lewat jam main ${schedule.slotTime}+15 mnt, pendaftaran sudah tutup`
          return null
        })()
    if (cutoffReason) throw new SlotError(cutoffReason, 'TUTUP')
    const [tournament] = await tx
      .select({ name: tournaments.name, status: tournaments.status })
      .from(tournaments)
      .where(eq(tournaments.id, schedule.tournamentId))
    if (!tournament) throw new SlotError('Jadwal tidak ditemukan.', 'TIDAK_ADA')
    if (tournament.status === 'SELESAI') {
      throw new SlotError('Seri tujuan jadwal ini sudah selesai, jadi pendaftaran tidak bisa dibuka.', 'SERI_DITUTUP')
    }

    // Satu pendaftaran aktif per pengguna per jadwal
    const mine = await tx
      .select()
      .from(slotRegistrations)
      .where(
        and(
          eq(slotRegistrations.scheduleId, schedule.id),
          eq(slotRegistrations.userId, input.userId),
          inArray(slotRegistrations.status, ACTIVE_STATUSES)
        )
      )
    if (mine.length > 0) {
      throw new SlotError(
        `Kamu sudah terdaftar di jadwal ini (tim ${mine[0]!.teamName}, kode ${mine[0]!.code}). Cek statusnya lewat tombol "Cek Status".`,
        'SUDAH_DAFTAR'
      )
    }

    // Nama tim ganda di jadwal yang sama
    const key = teamKey(input.teamName)
    const activeTeams = await tx
      .select({ teamName: slotRegistrations.teamName })
      .from(slotRegistrations)
      .where(and(eq(slotRegistrations.scheduleId, schedule.id), inArray(slotRegistrations.status, ACTIVE_STATUSES)))
    if (activeTeams.some((r) => teamKey(r.teamName) === key)) {
      throw new SlotError(`Nama tim "${input.teamName}" sudah terdaftar di jadwal ini. Pakai nama lain, atau hubungi admin bila itu tim kamu.`, 'DUPLIKAT_TIM')
    }

    // Batas slot aktif opsional per pengguna lintas jadwal (0 berarti tanpa batas)
    const [{ n: myActive }] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(slotRegistrations)
      .where(
        and(
          eq(slotRegistrations.provider, input.provider),
          eq(slotRegistrations.userId, input.userId),
          inArray(slotRegistrations.status, ACTIVE_STATUSES)
        )
      )
    if (config.maxPerUser > 0 && Number(myActive ?? 0) >= config.maxPerUser) {
      throw new SlotError(
        `Kamu masih memegang ${Number(myActive ?? 0)} slot aktif (batas ${config.maxPerUser}). Kirim bukti pembayaran atau batalkan salah satu dulu, lalu daftar lagi.`,
        'BATAS_USER'
      )
    }

    // Batas kecepatan: cegah satu orang mengulang daftar-batal untuk memblokir slot
    const [{ n: recent }] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(slotRegistrations)
      .where(
        and(
          eq(slotRegistrations.provider, input.provider),
          eq(slotRegistrations.userId, input.userId),
          gt(slotRegistrations.createdAt, new Date(now.getTime() - RATE_LIMIT_WINDOW_MS))
        )
      )
    if (Number(recent ?? 0) >= RATE_LIMIT_COUNT) {
      throw new SlotError(`Terlalu sering mendaftar. Tunggu 10 menit, lalu coba lagi.`, 'CEPAT_SEKALI')
    }

    // Kuota — diperiksa TERAKHIR setelah semua cek milik pengguna
    const taken = await countActive(tx, schedule.id)
    if (taken >= schedule.maxSlots) {
      throw new SlotError(`Slot jadwal ini sudah PENUH (${schedule.maxSlots} dari ${schedule.maxSlots}).`, 'PENUH')
    }

    const regId = newId()
    const code = await newRegistrationCode(tx)
    await tx.insert(slotRegistrations).values({
      id: regId,
      scheduleId: schedule.id,
      provider: input.provider,
      chatId: input.chatId,
      userId: input.userId,
      userName: (input.userName ?? '').slice(0, 64) || null,
      userHandle: (input.userHandle ?? '').replace(/^@/, '').slice(0, 32) || null,
      teamName: input.teamName,
      representative: input.representative,
      whatsappNumber: input.whatsappNumber ?? null,
      groupWhatsappNumber: input.groupWhatsappNumber ?? null,
      status: 'MENUNGGU_BUKTI',
      code,
      heldUntil,
    })
    return regId
  })
  const record = await getRegistrationRecord(id)
  if (!record) throw new SlotError('Pendaftaran tidak dapat disimpan. Coba lagi.', 'VALIDASI')
  return { record, holdMinutes: config.holdMinutes }
}

export interface ProofInput {
  fileId?: string | null
  dataUrl?: string | null
  /** true = bukti dikirim sebagai file (dokumen), bukan foto */
  asDocument?: boolean
}

export interface AttachProofResult {
  record: SlotRegistrationRecord
  /** Bukti datang setelah waktu tahan habis */
  late: boolean
  /** Slot sudah terisi orang lain — bukti tetap diteruskan ke admin */
  overQuota: boolean
}

/** Simpan bukti pembayaran satu pendaftaran (hanya dari chat pemiliknya). */
export async function attachProof(
  regId: string,
  proof: ProofInput,
  owner: { provider: string; chatId: string; userId: string },
  options: { allowExpired?: boolean } = {},
): Promise<AttachProofResult> {
  if (!proof.fileId && !proof.dataUrl) throw new SlotError('Bukti pembayaran kosong.', 'VALIDASI')
  const now = new Date()
  const outcome = await sessionDb.transaction(async (tx) => {
    const [reg] = await tx.select().from(slotRegistrations).where(eq(slotRegistrations.id, regId)).for('update')
    if (!reg) throw new SlotError('Pendaftaran tidak ditemukan.', 'TIDAK_ADA')
    if (reg.provider !== owner.provider || reg.chatId !== owner.chatId || reg.userId !== owner.userId) {
      throw new SlotError('Bukti pembayaran hanya bisa dikirim dari chat tempat pendaftaran dibuat.', 'BUKAN_PEMILIK')
    }
    if (reg.status === 'MENUNGGU_VERIFIKASI') {
      throw new SlotError('Bukti untuk pendaftaran ini sudah diterima dan sedang menunggu pengecekan admin.', 'SUDAH_ADA')
    }
    let late = false
    let overQuota = false
    if (reg.status === 'KEDALUWARSA') {
      if (options.allowExpired === false || now.getTime() - reg.updatedAt.getTime() > LATE_PROOF_WINDOW_MS) {
        const message = options.allowExpired === false
          ? 'Waktu pembayaran pendaftaran ini sudah habis. Bukti tidak dapat dikirim.'
          : 'Batas waktu kirim bukti untuk pendaftaran ini sudah lewat (24 jam). Hubungi admin.'
        throw new SlotError(message, 'TUTUP')
      }
      const [schedule] = await tx.select().from(slotSchedules).where(eq(slotSchedules.id, reg.scheduleId)).for('update')
      if (!schedule) throw new SlotError('Jadwal slot tidak ditemukan.', 'TIDAK_ADA')
      overQuota = (await countActive(tx, schedule.id)) >= schedule.maxSlots
      late = true
    } else if (reg.status === 'MENUNGGU_BUKTI'
      && options.allowExpired === false
      && reg.heldUntil
      && reg.heldUntil.getTime() <= now.getTime()) {
      throw new SlotError('Waktu pembayaran pendaftaran ini sudah habis. Bukti tidak dapat dikirim.', 'TUTUP')
    } else if (reg.status !== 'MENUNGGU_BUKTI') {
      throw new SlotError(
        `Pendaftaran ini sudah berstatus ${statusLabel(reg.status)}, jadi bukti tidak bisa ditambahkan. Hubungi admin bila perlu.`,
        'TUTUP'
      )
    }
    const patch: Partial<typeof slotRegistrations.$inferInsert> = {
      status: 'MENUNGGU_VERIFIKASI',
      heldUntil: null,
      overQuota,
      proofSentAt: now,
      updatedAt: now,
    }
    if (proof.fileId) {
      patch.proofFileId = proof.fileId
      patch.proofAsDocument = Boolean(proof.asDocument)
    } else {
      patch.proofImage = proof.dataUrl ?? null
    }
    await tx.update(slotRegistrations).set(patch).where(eq(slotRegistrations.id, reg.id))
    return { late, overQuota }
  })
  const record = await getRegistrationRecord(regId)
  if (!record) throw new SlotError('Pendaftaran tidak ditemukan.', 'TIDAK_ADA')
  return { record, ...outcome }
}

export interface DecideResult {
  record: SlotRegistrationRecord
}

/**
 * Putusan admin atas bukti pembayaran. Hanya keputusan PERTAMA yang
 * dihitung (baris pendaftaran dikunci lalu statusnya diperiksa).
 * TERIMA: tim masuk Daftar Tim Resmi seri tujuan dalam transaksi yang
 * sama. Bila seri sudah SELESAI, transaksi batal (SessionError) dan
 * pendaftaran tetap menunggu pengecekan.
 */
export async function decideRegistration(
  id: string,
  decision: 'TERIMA' | 'TOLAK',
  actor: string,
  reason?: string,
  options: { movedFromLabel?: string } = {}
): Promise<DecideResult> {
  const trimmedReason = (reason ?? '').trim().slice(0, 200)
  if (decision === 'TOLAK' && !trimmedReason) throw new SlotError('Alasan penolakan wajib diisi.', 'ALASAN')
  await sessionDb.transaction(async (tx) => {
    const [reg] = await tx.select().from(slotRegistrations).where(eq(slotRegistrations.id, id)).for('update')
    if (!reg) throw new SlotError('Pendaftaran tidak ditemukan.', 'TIDAK_ADA')
    if (reg.status !== 'MENUNGGU_VERIFIKASI') {
      throw new SlotError(
        `Pendaftaran ini sudah diputuskan (${statusLabel(reg.status)}). Hanya keputusan pertama yang dihitung.`,
        'SUDAH_DIPUTUSKAN',
        { status: reg.status, decidedBy: reg.decidedBy }
      )
    }
    const [schedule] = await tx.select().from(slotSchedules).where(eq(slotSchedules.id, reg.scheduleId)).for('update')
    if (!schedule) throw new SlotError('Jadwal slot tidak ditemukan.', 'TIDAK_ADA')
    const now = new Date()
    if (decision === 'TERIMA') {
      // BR masuk roster resmi untuk hitung poin; CS hanya dicatat sebagai peserta sesi.
      if (schedule.gameMode !== 'CS') {
        // lockEditableSession (di dalam upsertRosterTx) melempar SessionError bila seri SELESAI
        await upsertRosterTx(tx, schedule.tournamentId, [{ name: reg.teamName, players: [reg.representative] }], {
          mergePlayers: true,
        })
      }
      await tx
        .update(slotRegistrations)
        .set({ status: 'DITERIMA', decidedAt: now, decidedBy: actor, updatedAt: now })
        .where(eq(slotRegistrations.id, reg.id))
    } else {
      await tx
        .update(slotRegistrations)
        .set({
          status: 'DITOLAK',
          decidedAt: now,
          decidedBy: actor,
          rejectReason: trimmedReason,
          updatedAt: now,
        })
        .where(eq(slotRegistrations.id, reg.id))
    }
  })
  const record = await getRegistrationRecord(id)
  if (!record) throw new SlotError('Pendaftaran tidak ditemukan.', 'TIDAK_ADA')
  // Akun demo (verifikasi payment gateway): pembayaran tetap diproses, tetapi bot tidak memasukkan nomor ke grup
  const isDemo = decision === 'TERIMA' && record.provider === 'web' && (await isDemoMember(record.userId))
  if (decision === 'TERIMA' && record.whatsappNumber && !isDemo) {
    const schedule = await getSchedule(record.scheduleId)
    const demoIds = await demoMemberIds()
    const acceptedRegistrations = (await listRegistrationsForAdmin(record.scheduleId))
      .filter((registration) => registration.status === 'DITERIMA')
      // Nomor akun demo tidak pernah dikirim ke bot supaya tidak ikut dimasukkan ke grup
      .filter((registration) => !(registration.provider === 'web' && demoIds.has(registration.userId)))
      .map((registration) => ({
        registrationId: registration.id,
        teamName: registration.teamName,
        representative: registration.representative,
        whatsappNumber: registration.groupWhatsappNumber ?? registration.whatsappNumber,
      }))
    const webhookUrl = process.env.BOTWA_WEBHOOK_URL?.trim()
    const webhookToken = process.env.BOTWA_WEBHOOK_TOKEN?.trim()
    if (webhookUrl && webhookToken) {
      try {
        const response = await fetch(webhookUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${webhookToken}` },
          body: JSON.stringify({
            registrationId: record.id,
            scheduleId: record.scheduleId,
            /** Siklus harian (ID tetap tiap hari) — bot menautkan grup ke siklus, bukan ke jadwal harian */
            cycleId: schedule?.cycleId ?? null,
            slotDate: record.slotDate,
            slotTime: record.slotTime,
            /** Kode sesi (mis. "09:00 BR C2"), dipakai bot sebagai nama grup otomatis untuk C2 dan seterusnya */
            scheduleCode: record.scheduleCode,
            /** Terisi bila pendaftar dipindah otomatis dari sesi yang sudah penuh */
            movedFrom: options.movedFromLabel ?? null,
            scheduleLabel: `${record.gameMode} · ${record.scheduleCode} · ${record.slotDate} ${record.slotTime}`,
            gameMode: record.gameMode,
            teamName: record.teamName,
            representative: record.representative,
            whatsappNumber: record.groupWhatsappNumber ?? record.whatsappNumber,
            registrationStatus: record.status,
            paymentStatus: 'TERVERIFIKASI',
            scheduleFull: Boolean(schedule && schedule.accepted >= schedule.maxSlots),
            scheduleCapacity: schedule?.maxSlots,
            acceptedRegistrations,
          }),
          signal: AbortSignal.timeout(7000),
        })
        if (!response.ok) console.error(`[slot] bot WA menolak pendaftaran ${record.code}: ${response.status} ${await response.text().catch(() => '')}`)
      } catch (error) {
        console.error(`[slot] notifikasi bot WA gagal untuk ${record.code}:`, error)
      }
    }
  }
  return { record }
}

/** Urutan "C berikutnya": jam main lalu kode (angka dibandingkan sebagai angka, C2 sebelum C10) */
function compareScheduleOrder(a: Pick<ScheduleRow, 'slotTime' | 'code'>, b: Pick<ScheduleRow, 'slotTime' | 'code'>): number {
  return a.slotTime.localeCompare(b.slotTime) || a.code.localeCompare(b.code, 'id', { numeric: true })
}

/**
 * Pembayaran masuk saat jadwal sudah penuh (slot sudah diambil orang lain): pindahkan pendaftaran ke
 * siklus BERIKUTNYA yang masih buka dan masih punya slot di hari dan mode yang sama. Tidak ada
 * kandidat = tetap menunggu keputusan admin seperti biasa.
 */
export async function moveToNextSchedule(
  registrationId: string
): Promise<{ moved: false } | { moved: true; fromLabel: string; toLabel: string }> {
  return sessionDb.transaction(async (tx) => {
    const [reg] = await tx.select().from(slotRegistrations).where(eq(slotRegistrations.id, registrationId)).for('update')
    if (!reg || reg.status !== 'MENUNGGU_VERIFIKASI' || !reg.overQuota) return { moved: false as const }
    const [from] = await tx.select().from(slotSchedules).where(eq(slotSchedules.id, reg.scheduleId))
    if (!from) return { moved: false as const }
    const later = (
      await tx
        .select()
        .from(slotSchedules)
        .where(
          and(
            eq(slotSchedules.slotDate, from.slotDate),
            eq(slotSchedules.gameMode, from.gameMode),
            eq(slotSchedules.status, 'BUKA'),
            ne(slotSchedules.id, from.id)
          )
        )
    )
      .filter((c) => compareScheduleOrder(c, from) > 0)
      .sort(compareScheduleOrder)
    for (const candidate of later) {
      const [target] = await tx.select().from(slotSchedules).where(eq(slotSchedules.id, candidate.id)).for('update')
      if (!target || target.status !== 'BUKA') continue
      const [series] = await tx
        .select({ status: tournaments.status })
        .from(tournaments)
        .where(eq(tournaments.id, target.tournamentId))
      if (!series || series.status === 'SELESAI') continue
      if ((await countActive(tx, target.id)) >= target.maxSlots) continue
      const active = await tx
        .select({ userId: slotRegistrations.userId, teamName: slotRegistrations.teamName })
        .from(slotRegistrations)
        .where(and(eq(slotRegistrations.scheduleId, target.id), inArray(slotRegistrations.status, ACTIVE_STATUSES)))
      if (active.some((r) => r.userId === reg.userId || teamKey(r.teamName) === teamKey(reg.teamName))) continue
      await tx
        .update(slotRegistrations)
        .set({ scheduleId: target.id, overQuota: false, updatedAt: new Date() })
        .where(eq(slotRegistrations.id, reg.id))
      return {
        moved: true as const,
        fromLabel: `${from.code} (${from.slotTime} WIB)`,
        toLabel: `${target.code} (${target.slotTime} WIB)`,
      }
    }
    return { moved: false as const }
  })
}

/**
 * Dipanggil setelah pembayaran masuk di luar kuota: coba pindah ke C berikutnya lalu terima otomatis
 * (bot WhatsApp ikut memberi tahu peserta). Mengembalikan false bila tidak ada tempat — admin yang memutuskan.
 */
export async function autoMoveAndApprove(registrationId: string, actor: string): Promise<boolean> {
  try {
    const moved = await moveToNextSchedule(registrationId)
    if (!moved.moved) return false
    await decideRegistration(registrationId, 'TERIMA', actor, undefined, { movedFromLabel: moved.fromLabel })
    return true
  } catch (error) {
    console.error('[slot] pindah otomatis ke jadwal berikutnya gagal:', error)
    return false
  }
}

/**
 * Batalkan pendaftaran. Peserta hanya boleh membatalkan selama bukti
 * belum dikirim; admin boleh membatalkan pendaftaran yang masih aktif.
 */
export async function cancelRegistration(
  regId: string,
  who: { kind: 'owner'; provider: string; chatId: string; userId: string } | { kind: 'admin'; actor: string }
): Promise<SlotRegistrationRecord> {
  await sessionDb.transaction(async (tx) => {
    const [reg] = await tx.select().from(slotRegistrations).where(eq(slotRegistrations.id, regId)).for('update')
    if (!reg) throw new SlotError('Pendaftaran tidak ditemukan.', 'TIDAK_ADA')
    const now = new Date()
    if (who.kind === 'owner') {
      if (reg.provider !== who.provider || reg.chatId !== who.chatId || reg.userId !== who.userId) {
        throw new SlotError('Pendaftaran ini bukan milik chat ini.', 'BUKAN_PEMILIK')
      }
      if (reg.status === 'MENUNGGU_VERIFIKASI') {
        throw new SlotError('Bukti pembayaran sudah dikirim, jadi pembatalan hanya bisa oleh admin. Hubungi admin.', 'TUTUP')
      }
      if (reg.status !== 'MENUNGGU_BUKTI') {
        throw new SlotError(`Pendaftaran ini sudah berstatus ${statusLabel(reg.status)}.`, 'TUTUP')
      }
      await tx
        .update(slotRegistrations)
        .set({ status: 'DIBATALKAN', heldUntil: null, decidedAt: now, decidedBy: 'peserta', updatedAt: now })
        .where(eq(slotRegistrations.id, reg.id))
    } else {
      if (!ACTIVE_STATUSES.includes(reg.status)) {
        throw new SlotError(`Pendaftaran ini sudah berstatus ${statusLabel(reg.status)}.`, 'TUTUP')
      }
      await tx
        .update(slotRegistrations)
        .set({ status: 'DIBATALKAN', heldUntil: null, decidedAt: now, decidedBy: who.actor, updatedAt: now })
        .where(eq(slotRegistrations.id, reg.id))
    }
  })
  const record = await getRegistrationRecord(regId)
  if (!record) throw new SlotError('Pendaftaran tidak ditemukan.', 'TIDAK_ADA')
  return record
}

/** Catat pesan bukti yang sudah dikirim ke chat admin (dipakai memperbaruinya setelah putusan) */
export async function addAdminNotice(regId: string, notice: SlotAdminNotice): Promise<void> {
  const [row] = await sessionDb
    .select({ adminNotices: slotRegistrations.adminNotices })
    .from(slotRegistrations)
    .where(eq(slotRegistrations.id, regId))
  if (!row) return
  const notices = [...(row.adminNotices ?? []), notice]
  await sessionDb
    .update(slotRegistrations)
    .set({ adminNotices: notices.slice(-20), updatedAt: new Date() })
    .where(eq(slotRegistrations.id, regId))
}

// ============================================================
// Kedaluwarsa slot (dihitung saat data dibaca/ditulis — tanpa cron)
// ============================================================

export interface ExpiredSlot {
  id: string
  provider: string
  chatId: string
  teamName: string
  code: string
  scheduleCode: string
  slotDate: string
  slotTime: string
}

/**
 * Tandai pendaftaran yang waktu tahannya sudah habis sebagai KEDALUWARSA.
 * Pendaftaran yang SUDAH mengirim bukti tidak pernah kedaluwarsa.
 * Mengembalikan baris yang baru saja kedaluwarsa (untuk memberi tahu peserta).
 */
export async function expireStaleRegistrations(): Promise<ExpiredSlot[]> {
  const now = new Date()
  const rows = await expireStaleRegistrationsInner(now)
  await purgeStaleRegistrations(now).catch((error) => console.error('Pembersihan pendaftaran lama gagal:', error))
  return rows
}

/** Berapa lama pendaftaran batal/kedaluwarsa/belum bayar dibiarkan sebelum dihapus otomatis */
export const STALE_REGISTRATION_TTL_MS = 60 * 60 * 1000

/**
 * Hapus pendaftaran DIBATALKAN / KEDALUWARSA yang sudah lebih dari 1 jam sejak berubah status,
 * dan pendaftaran yang masih MENUNGGU_BUKTI lebih dari 1 jam sejak dibuat. Yang sudah mengirim bukti
 * (MENUNGGU_VERIFIKASI) tidak pernah dihapus otomatis supaya pembayaran peserta tidak hilang.
 */
export async function purgeStaleRegistrations(now: Date = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - STALE_REGISTRATION_TTL_MS)
  const removed = await sessionDb
    .delete(slotRegistrations)
    .where(
      or(
        and(inArray(slotRegistrations.status, ['DIBATALKAN', 'KEDALUWARSA']), lt(slotRegistrations.updatedAt, cutoff)),
        and(eq(slotRegistrations.status, 'MENUNGGU_BUKTI'), lt(slotRegistrations.createdAt, cutoff))
      )
    )
    .returning({ id: slotRegistrations.id })
  return removed.length
}

/** Pendaftaran belum bayar dilepas setelah link BinderPay habis (5 menit) + 1 menit toleransi. */
export const UNPAID_REGISTRATION_TTL_MS = 6 * 60 * 1000

async function expireStaleRegistrationsInner(now: Date): Promise<ExpiredSlot[]> {
  if (getActivePaymentGateway() === 'binderpay') {
    const cutoff = new Date(now.getTime() - UNPAID_REGISTRATION_TTL_MS)
    const expired = await sessionDb
      .update(slotRegistrations)
      .set({ status: 'KEDALUWARSA', updatedAt: now })
      .where(
        and(
          eq(slotRegistrations.status, 'MENUNGGU_BUKTI'),
          lt(slotRegistrations.createdAt, cutoff),
          // Jangan lepas bila masih ada invoice BinderPay yang baru dibuat / masih berlaku.
          sql`NOT EXISTS (SELECT 1 FROM "BinderPayPayment" b WHERE b."registrationId" = ${slotRegistrations.id} AND b.status IN ('CREATING','PENDING') AND b."createdAt" > ${cutoff})`
        )
      )
      .returning({
        id: slotRegistrations.id,
        provider: slotRegistrations.provider,
        chatId: slotRegistrations.chatId,
        teamName: slotRegistrations.teamName,
        code: slotRegistrations.code,
        scheduleId: slotRegistrations.scheduleId,
      })
    if (expired.length) {
      const schedules = await sessionDb.select().from(slotSchedules)
        .where(inArray(slotSchedules.id, Array.from(new Set(expired.map((r) => r.scheduleId)))))
      const byId = new Map(schedules.map((row) => [row.id, row]))
      const mapped = expired.map((r) => ({
        id: r.id, provider: r.provider, chatId: r.chatId, teamName: r.teamName, code: r.code,
        scheduleCode: byId.get(r.scheduleId)?.code ?? '-',
        slotDate: byId.get(r.scheduleId)?.slotDate ?? '',
        slotTime: byId.get(r.scheduleId)?.slotTime ?? '',
      }))
      const legacy = await expireByHeldUntil(now)
      return [...mapped, ...legacy]
    }
  }
  return expireByHeldUntil(now)
}

async function expireByHeldUntil(now: Date): Promise<ExpiredSlot[]> {
  const rows = await sessionDb
    .update(slotRegistrations)
    .set({ status: 'KEDALUWARSA', updatedAt: now })
    .where(
      and(
        eq(slotRegistrations.status, 'MENUNGGU_BUKTI'),
        isNotNull(slotRegistrations.heldUntil),
        lte(slotRegistrations.heldUntil, now)
      )
    )
    .returning({
      id: slotRegistrations.id,
      provider: slotRegistrations.provider,
      chatId: slotRegistrations.chatId,
      teamName: slotRegistrations.teamName,
      code: slotRegistrations.code,
      scheduleId: slotRegistrations.scheduleId,
    })
  if (rows.length === 0) return []
  const schedules = await sessionDb
    .select()
    .from(slotSchedules)
    .where(inArray(slotSchedules.id, Array.from(new Set(rows.map((r) => r.scheduleId)))))
  const byId = new Map(schedules.map((s) => [s.id, s]))
  return rows.map((r) => ({
    id: r.id,
    provider: r.provider,
    chatId: r.chatId,
    teamName: r.teamName,
    code: r.code,
    scheduleCode: byId.get(r.scheduleId)?.code ?? '-',
    slotDate: byId.get(r.scheduleId)?.slotDate ?? '',
    slotTime: byId.get(r.scheduleId)?.slotTime ?? '',
  }))
}

// ============================================================
// Langkah percakapan per chat (menunggu nama tim / bukti / alasan)
// ============================================================

export type SlotFlowStep = 'TIM' | 'BUKTI' | 'ALASAN'

export interface SlotFlowState {
  step: SlotFlowStep
  scheduleId?: string | null
  registrationId?: string | null
}

const FLOW_TTL_MS: Record<SlotFlowStep, number> = {
  TIM: 15 * 60 * 1000,
  BUKTI: 30 * 60 * 1000,
  ALASAN: 5 * 60 * 1000,
}

/** Langkah yang sedang ditunggu di chat ini (null = tidak ada / sudah lewat waktu) */
export async function getSlotFlow(provider: string, chatId: string): Promise<SlotFlowState | null> {
  const [row] = await sessionDb
    .select()
    .from(slotFlows)
    .where(and(eq(slotFlows.provider, provider), eq(slotFlows.chatId, chatId)))
  if (!row) return null
  if (row.expiresAt.getTime() <= Date.now()) {
    await clearSlotFlow(provider, chatId)
    return null
  }
  return { step: row.step as SlotFlowStep, scheduleId: row.scheduleId, registrationId: row.registrationId }
}

export async function setSlotFlow(provider: string, chatId: string, state: SlotFlowState): Promise<void> {
  const updatedAt = new Date()
  const values = {
    step: state.step,
    scheduleId: state.scheduleId ?? null,
    registrationId: state.registrationId ?? null,
    expiresAt: new Date(updatedAt.getTime() + FLOW_TTL_MS[state.step]),
    updatedAt,
  }
  await sessionDb
    .insert(slotFlows)
    .values({ provider, chatId, ...values })
    .onConflictDoUpdate({
      target: [slotFlows.provider, slotFlows.chatId],
      set: values,
    })
}

export async function clearSlotFlow(provider: string, chatId: string): Promise<void> {
  await sessionDb.delete(slotFlows).where(and(eq(slotFlows.provider, provider), eq(slotFlows.chatId, chatId)))
}
