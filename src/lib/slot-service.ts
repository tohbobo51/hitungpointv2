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

import { randomInt } from 'crypto'
import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, lte, or, sql, type SQL } from 'drizzle-orm'
import { normalizeName, sanitizeTeamLabel } from '@/lib/roster'
import { upsertRosterTx } from '@/lib/roster-service'
import {
  newId,
  normalizeTeam,
  sessionDb,
  slotConfig,
  slotFlows,
  slotRegistrations,
  slotSchedules,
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
  dailyEnabled: boolean
  dailyTournamentId: string | null
  dailySlotTime: string
  dailyGameMode: 'BR' | 'CS'
  dailyFee: number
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
    holdMinutes: clampInt(Number(row?.holdMinutes), 5, 240, 30),
    maxPerUser: clampInt(Number(row?.maxPerUser), 0, 5, 0),
    dailyEnabled: Boolean(row?.dailyEnabled),
    dailyTournamentId: row?.dailyTournamentId ?? null,
    dailySlotTime: isValidSlotTime(row?.dailySlotTime ?? '') ? row!.dailySlotTime : '20:00',
    dailyGameMode: row?.dailyGameMode === 'CS' ? 'CS' : 'BR',
    dailyFee: clampInt(Number(row?.dailyFee), 0, 100_000_000, 0),
  }
}

export interface SlotConfigInput {
  merchantName?: string
  /** Data URL gambar QRIS (sudah diperkecil di browser). null/'' = hapus gambar. */
  qrisImage?: string | null
  holdMinutes?: number
  maxPerUser?: number
  dailyEnabled?: boolean
  dailyTournamentId?: string | null
  dailySlotTime?: string
  dailyGameMode?: 'BR' | 'CS'
  dailyFee?: number
}

const QRIS_MAX_CHARS = 3_000_000

/** Simpan pengaturan. Ganti gambar QRIS = file_id lama dibuang supaya diunggah ulang. */
export async function updateSlotConfig(input: SlotConfigInput): Promise<SlotConfigView> {
  const set: Partial<typeof slotConfig.$inferInsert> = { updatedAt: new Date() }
  if (input.merchantName !== undefined) set.merchantName = sanitizeTeamLabel(input.merchantName).slice(0, 40)
  if (input.holdMinutes !== undefined) set.holdMinutes = clampInt(input.holdMinutes, 5, 240, 30)
  if (input.maxPerUser !== undefined) set.maxPerUser = clampInt(input.maxPerUser, 0, 5, 0)
  if (input.dailyEnabled !== undefined) set.dailyEnabled = input.dailyEnabled
  if (input.dailyTournamentId !== undefined) set.dailyTournamentId = input.dailyTournamentId?.trim() || null
  if (input.dailySlotTime !== undefined) {
    if (!isValidSlotTime(input.dailySlotTime)) throw new SlotError('Jam jadwal harian harus berformat JJ:MM.', 'VALIDASI')
    set.dailySlotTime = input.dailySlotTime
  }
  if (input.dailyGameMode !== undefined) {
    if (input.dailyGameMode !== 'BR' && input.dailyGameMode !== 'CS') throw new SlotError('Mode harian harus BR atau CS.', 'VALIDASI')
    set.dailyGameMode = input.dailyGameMode
  }
  if (input.dailyFee !== undefined) {
    if (!Number.isInteger(input.dailyFee) || input.dailyFee < 0 || input.dailyFee > 100_000_000) throw new SlotError('Biaya harian harus 0–100.000.000 rupiah.', 'VALIDASI')
    set.dailyFee = input.dailyFee
  }
  const current = await getSlotConfig()
  const dailyEnabled = input.dailyEnabled ?? current.dailyEnabled
  const dailyTournamentId = input.dailyTournamentId !== undefined ? input.dailyTournamentId?.trim() || null : current.dailyTournamentId
  const dailyFee = input.dailyFee ?? current.dailyFee
  if (dailyEnabled && (!dailyTournamentId || dailyFee < 1)) {
    throw new SlotError('Pilih seri dan isi biaya harian sebelum mengaktifkan pendaftaran.', 'VALIDASI')
  }
  if (dailyTournamentId) {
    const [target] = await sessionDb.select({ id: tournaments.id }).from(tournaments).where(eq(tournaments.id, dailyTournamentId)).limit(1)
    if (!target) throw new SlotError('Seri tujuan jadwal harian tidak ditemukan.', 'TIDAK_ADA')
  }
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
  await ensureDailySchedulesForToday()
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
  dailyTier: number | null
  gateMessage: string | null
  maxSlots: number
  fee: number
  gameMode: 'BR' | 'CS'
  status: 'BUKA' | 'TUTUP'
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
      paidAt: slotRegistrations.paidAt,
      n: sql<number>`count(*)::int`,
    })
    .from(slotRegistrations)
    .where(inArray(slotRegistrations.scheduleId, rows.map((r) => r.id)))
    .groupBy(slotRegistrations.scheduleId, slotRegistrations.status, slotRegistrations.overQuota, slotRegistrations.paidAt)
  const [config] = await sessionDb.select({ dailyEnabled: slotConfig.dailyEnabled }).from(slotConfig).where(eq(slotConfig.id, 'main'))
  const stat = new Map<string, ScheduleCount>()
  for (const row of counts) {
    const s = stat.get(row.scheduleId) ?? { ...EMPTY_COUNT }
    const n = Number(row.n ?? 0)
    if (row.status === 'MENUNGGU_BUKTI') {
      s.waitingProof += n
    } else if (row.status === 'MENUNGGU_VERIFIKASI') {
      if (row.overQuota) s.overQuota += n
      else {
        s.verifying += n
        if (row.paidAt) s.taken += n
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
      dailyTier: r.dailyTier,
      gateMessage: r.dailyTier && !config?.dailyEnabled
        ? 'Pendaftaran harian sedang OFF.'
        : r.dailyTier && r.dailyTier > 1 && r.status !== 'BUKA' && s.taken < r.maxSlots
          ? `C${r.dailyTier} terkunci — C${r.dailyTier - 1} harus penuh terlebih dahulu.`
          : null,
      gameMode: r.gameMode === 'CS' ? 'CS' : 'BR',
      maxSlots: r.maxSlots,
      fee: r.fee,
      status: r.status === 'BUKA' ? 'BUKA' : 'TUTUP',
    }
  })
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
  options: { onlyOpen?: boolean; tournamentId?: string; includeDailyHistory?: boolean } = {}
): Promise<SlotScheduleView[]> {
  await ensureDailySchedulesForToday()
  const conds: SQL[] = []
  if (options.onlyOpen) conds.push(eq(slotSchedules.status, 'BUKA'))
  if (options.tournamentId) conds.push(eq(slotSchedules.tournamentId, options.tournamentId))
  if (!options.includeDailyHistory) conds.push(or(isNull(slotSchedules.dailyTier), eq(slotSchedules.slotDate, todayWib()))!)
  const rows = await sessionDb
    .select()
    .from(slotSchedules)
    .where(conds.length > 0 ? and(...conds) : undefined)
    .orderBy(asc(slotSchedules.slotDate), asc(slotSchedules.slotTime), asc(slotSchedules.createdAt))
    .limit(200)
  return scheduleViews(rows)
}

export async function getSchedule(id: string): Promise<SlotScheduleView | null> {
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
 * Hapus jadwal yang BELUM punya pendaftar. Jadwal yang sudah ada
 * pendaftarnya cukup ditutup. Mengunci baris jadwal dengan cara yang sama
 * seperti registerSlot, sehingga pendaftar yang masuk bersamaan tidak bisa
 * "hilang" bersama jadwalnya.
 */
export async function deleteSchedule(id: string): Promise<void> {
  await sessionDb.transaction(async (tx) => {
    const [schedule] = await tx.select().from(slotSchedules).where(eq(slotSchedules.id, id)).for('update')
    if (!schedule) throw new SlotError('Jadwal tidak ditemukan.', 'TIDAK_ADA')
    const [{ n }] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(slotRegistrations)
      .where(eq(slotRegistrations.scheduleId, id))
    if (Number(n ?? 0) > 0) {
      throw new SlotError(
        'Jadwal ini sudah punya pendaftar, jadi tidak bisa dihapus. Tutup jadwalnya saja (status TUTUP).',
        'VALIDASI'
      )
    }
    await tx.delete(slotSchedules).where(eq(slotSchedules.id, id))
  })
}

// ============================================================
// Pendaftaran
// ============================================================

/** Satu pendaftaran + info jadwalnya. Bukti pembayaran hanya untuk admin / lapisan bot. */
export interface SlotRegistrationRecord {
  id: string
  scheduleId: string
  originalScheduleId: string | null
  allocationNotice: string | null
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
  gameMode: 'BR' | 'CS'
  status: SlotRegStatus
  code: string
  heldUntil: Date | null
  paidAt: Date | null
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
          and(eq(slotRegistrations.status, 'MENUNGGU_VERIFIKASI'), eq(slotRegistrations.overQuota, false), isNotNull(slotRegistrations.paidAt))
        )
      )
    )
  return Number(n ?? 0)
}

/**
 * Buat C1 dan satu C-tier berikutnya yang terkunci untuk tanggal WIB saat ini.
 * Penguncian satu baris SlotConfig membuat pembuatan tier aman saat banyak
 * request atau callback pembayaran datang bersamaan.
 */
async function syncDailyScheduleRowsTx(tx: SessionTx, date: string): Promise<void> {
  const [settings] = await tx.select().from(slotConfig).where(eq(slotConfig.id, 'main')).for('update')
  const dailyRows = await tx.select().from(slotSchedules)
    .where(and(eq(slotSchedules.slotDate, date), isNotNull(slotSchedules.dailyTier)))
    .orderBy(asc(slotSchedules.dailyTier))
    .for('update')

  const closeDailyRows = async () => {
    if (dailyRows.length) {
      await tx.update(slotSchedules).set({ status: 'TUTUP', updatedAt: new Date() })
        .where(inArray(slotSchedules.id, dailyRows.map((row) => row.id)))
    }
  }

  const tournamentId = settings?.dailyTournamentId?.trim() ?? ''
  const mode = settings?.dailyGameMode === 'CS' ? 'CS' : 'BR'
  // C-tier adalah siklus tanggal, bukan jadwal pertandingan pada jam tertentu.
  // Simpan nilai netral untuk kolom lama yang masih wajib di database.
  const slotTime = '00:00'
  const fee = Number(settings?.dailyFee ?? 0)
  if (!settings?.dailyEnabled || !tournamentId || fee < 1) {
    await closeDailyRows()
    return
  }
  const [tournament] = await tx.select({ id: tournaments.id, status: tournaments.status })
    .from(tournaments).where(eq(tournaments.id, tournamentId)).limit(1)
  if (!tournament || tournament.status === 'SELESAI') {
    await closeDailyRows()
    return
  }

  const maxSlots = mode === 'CS' ? 4 : 12
  let tierRows = dailyRows.filter((row) => row.tournamentId === tournamentId && row.gameMode === mode)
  const rowForTier = (tier: number) => tierRows.find((row) => row.dailyTier === tier)
  const createTier = async (tier: number) => {
    const id = newId()
    await tx.insert(slotSchedules).values({
      id, tournamentId, slotDate: date, slotTime, code: `C${tier}`,
      gameMode: mode, dailyTier: tier, maxSlots, fee, status: 'TUTUP',
    })
    const [created] = await tx.select().from(slotSchedules).where(eq(slotSchedules.id, id))
    if (created) tierRows = [...tierRows, created]
    return created
  }

  if (!rowForTier(1)) await createTier(1)
  tierRows.sort((a, b) => Number(a.dailyTier) - Number(b.dailyTier))
  let openTier = 1
  while (true) {
    const current = rowForTier(openTier) ?? await createTier(openTier)
    if (!current || await countActive(tx, current.id) < current.maxSlots) break
    openTier += 1
  }
  if (!rowForTier(openTier + 1)) await createTier(openTier + 1)

  const keepOpenId = rowForTier(openTier)?.id
  const updates = dailyRows.filter((row) => row.status !== 'TUTUP')
  if (updates.length) {
    await tx.update(slotSchedules).set({ status: 'TUTUP', updatedAt: new Date() })
      .where(inArray(slotSchedules.id, updates.map((row) => row.id)))
  }
  if (keepOpenId) {
    await tx.update(slotSchedules).set({ status: 'BUKA', updatedAt: new Date() })
      .where(eq(slotSchedules.id, keepOpenId))
  }
}

/** Reset dibuat berbasis tanggal WIB saat request pertama hari itu, tanpa cron/jeda. */
async function ensureDailySchedulesForToday(): Promise<void> {
  const today = todayWib()
  await sessionDb.transaction((tx) => syncDailyScheduleRowsTx(tx, today))
}

export interface PaidAllocationResult {
  autoApprove: boolean
  scheduleId: string
  allocationNotice: string | null
  overQuota: boolean
}

/** Finalisasi pembayaran + alokasi C-tier di dalam transaksi callback gateway. */
export async function confirmPaidRegistrationTx(
  tx: SessionTx,
  registrationId: string,
  now = new Date()
): Promise<PaidAllocationResult> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(20261220, 1)`)
  const [reg] = await tx.select().from(slotRegistrations).where(eq(slotRegistrations.id, registrationId)).for('update')
  if (!reg) throw new SlotError('Pendaftaran tidak ditemukan saat pembayaran dikonfirmasi.', 'TIDAK_ADA')
  if (reg.status === 'DITERIMA' || (reg.paidAt && reg.status !== 'KEDALUWARSA')) {
    return {
      autoApprove: reg.status === 'MENUNGGU_VERIFIKASI' && !reg.overQuota,
      scheduleId: reg.scheduleId,
      allocationNotice: reg.allocationNotice,
      overQuota: reg.overQuota,
    }
  }
  if (!['MENUNGGU_BUKTI', 'KEDALUWARSA', 'MENUNGGU_VERIFIKASI'].includes(reg.status)) {
    return { autoApprove: false, scheduleId: reg.scheduleId, allocationNotice: reg.allocationNotice, overQuota: true }
  }

  const [source] = await tx.select().from(slotSchedules).where(eq(slotSchedules.id, reg.scheduleId)).for('update')
  if (!source) throw new SlotError('Jadwal pendaftaran tidak ditemukan saat pembayaran dikonfirmasi.', 'TIDAK_ADA')
  let target = source
  let notice: string | null = null
  let overQuota = false

  if (source.dailyTier !== null) {
    const today = todayWib()
    const rollover = source.slotDate < today
    await syncDailyScheduleRowsTx(tx, today)
    const [settings] = await tx.select().from(slotConfig).where(eq(slotConfig.id, 'main'))
    if (rollover && (!settings?.dailyEnabled || !settings.dailyTournamentId)) {
      overQuota = true
      notice = `Pembayaran berhasil setelah reset pukul 00:00 WIB, tetapi pendaftaran harian sedang OFF. Hubungi admin untuk penempatan sesi.`
    } else {
      const targetTournamentId = rollover ? settings!.dailyTournamentId! : source.tournamentId
      const targetMode = rollover ? (settings!.dailyGameMode === 'CS' ? 'CS' : 'BR') : source.gameMode
      const startTier = rollover ? 1 : source.dailyTier
      const candidates = await tx.select().from(slotSchedules).where(and(
        eq(slotSchedules.slotDate, today),
        eq(slotSchedules.tournamentId, targetTournamentId),
        eq(slotSchedules.gameMode, targetMode),
        isNotNull(slotSchedules.dailyTier)
      )).orderBy(asc(slotSchedules.dailyTier)).for('update')
      const candidate = candidates.find((row) => Number(row.dailyTier) >= startTier && row.dailyTier !== null)
      let available = null as ScheduleRow | null
      for (const row of candidate ? candidates.slice(candidates.indexOf(candidate)) : []) {
        if (row.dailyTier === null) continue
        if (await countActive(tx, row.id) < row.maxSlots) {
          available = row
          break
        }
      }
      if (!available) {
        overQuota = true
        notice = rollover
          ? `Pembayaran masuk setelah reset pukul 00:00 WIB, tetapi semua tier hari ini sudah penuh atau tidak tersedia. Hubungi admin.`
          : `C${source.dailyTier} sudah penuh saat pembayaran dikonfirmasi dan tidak ada tier berikutnya yang tersedia. Hubungi admin.`
      } else {
        target = available
        if (rollover) {
          notice = `Pembayaran masuk setelah reset pukul 00:00 WIB. Pendaftaran dipindahkan dari ${source.code} (${source.slotDate}) ke ${available.code} (${today}) agar mengikuti siklus hari baru.`
        } else if (available.id !== source.id) {
          notice = `${source.code} sudah penuh saat pembayaran dikonfirmasi. Pendaftaran dipindahkan otomatis ke ${available.code} karena tier awal telah penuh.`
        }
      }
    }
  } else if (await countActive(tx, source.id) >= source.maxSlots) {
    overQuota = true
    notice = `Jadwal ${source.code} sudah penuh saat pembayaran dikonfirmasi. Pembayaran tercatat dan menunggu bantuan admin.`
  }

  await tx.update(slotRegistrations).set({
    scheduleId: target.id,
    originalScheduleId: target.id !== source.id ? (reg.originalScheduleId ?? source.id) : reg.originalScheduleId,
    allocationNotice: notice,
    status: 'MENUNGGU_VERIFIKASI',
    paidAt: now,
    heldUntil: null,
    overQuota,
    proofSentAt: now,
    updatedAt: now,
  }).where(eq(slotRegistrations.id, reg.id))
  if (target.dailyTier !== null && target.slotDate === todayWib()) await syncDailyScheduleRowsTx(tx, todayWib())
  return { autoApprove: !overQuota, scheduleId: target.id, allocationNotice: notice, overQuota }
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
          and(eq(slotRegistrations.status, 'MENUNGGU_VERIFIKASI'), eq(slotRegistrations.overQuota, false), isNotNull(slotRegistrations.paidAt))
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
      originalScheduleId: row.originalScheduleId,
      allocationNotice: row.allocationNotice,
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
      gameMode: s?.gameMode ?? 'BR',
      status: row.status as SlotRegStatus,
      code: row.code,
      heldUntil: row.heldUntil,
      paidAt: row.paidAt,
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
  let digits = source.replace(/\D/g, '')
  if (source.startsWith('00')) digits = digits.slice(2)
  else if (digits.startsWith('0')) digits = `62${digits.slice(1)}`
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
  await ensureDailySchedulesForToday()
  const config = await getSlotConfig()
  const now = new Date()
  const heldUntil = new Date(now.getTime() + config.holdMinutes * 60_000)
  const id = await sessionDb.transaction(async (tx) => {
    const [schedule] = await tx.select().from(slotSchedules).where(eq(slotSchedules.id, input.scheduleId)).for('update')
    if (!schedule) throw new SlotError('Jadwal tidak ditemukan.', 'TIDAK_ADA')
    if (schedule.dailyTier !== null && schedule.slotDate !== todayWib()) {
      throw new SlotError('Siklus C-tier ini sudah berganti pada pukul 00:00 WIB. Pilih tier hari ini.', 'TUTUP')
    }
    if (schedule.dailyTier !== null && !config.dailyEnabled) {
      throw new SlotError('Pendaftaran harian sedang OFF. Tunggu admin mengaktifkannya kembali.', 'TUTUP')
    }
    if (schedule.status !== 'BUKA') {
      if (schedule.dailyTier !== null) {
        const taken = await countActive(tx, schedule.id)
        if (taken >= schedule.maxSlots) throw new SlotError(`C${schedule.dailyTier} sudah penuh (${schedule.maxSlots} tim). Pilih tier C berikutnya yang sudah dibuka.`, 'PENUH')
        if (schedule.dailyTier > 1) throw new SlotError(`C${schedule.dailyTier} masih terkunci. Tunggu sampai C${schedule.dailyTier - 1} penuh atau daftar di tier yang sedang dibuka.`, 'TUTUP')
      }
      throw new SlotError('Jadwal ini sudah ditutup.', 'TUTUP')
    }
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
      late = true
    } else if (reg.status === 'MENUNGGU_BUKTI'
      && options.allowExpired === false
      && (!reg.heldUntil || reg.heldUntil.getTime() <= now.getTime())) {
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
      overQuota: false,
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
  reason?: string
): Promise<DecideResult> {
  const trimmedReason = (reason ?? '').trim().slice(0, 200)
  if (decision === 'TOLAK' && !trimmedReason) throw new SlotError('Alasan penolakan wajib diisi.', 'ALASAN')
  await sessionDb.transaction(async (tx) => {
    if (decision === 'TERIMA') await tx.execute(sql`SELECT pg_advisory_xact_lock(20261220, 1)`)
    const [reg] = await tx.select().from(slotRegistrations).where(eq(slotRegistrations.id, id)).for('update')
    if (!reg) throw new SlotError('Pendaftaran tidak ditemukan.', 'TIDAK_ADA')
    if (reg.status !== 'MENUNGGU_VERIFIKASI') {
      throw new SlotError(
        `Pendaftaran ini sudah diputuskan (${statusLabel(reg.status)}). Hanya keputusan pertama yang dihitung.`,
        'SUDAH_DIPUTUSKAN',
        { status: reg.status, decidedBy: reg.decidedBy }
      )
    }
    const now = new Date()
    if (decision === 'TERIMA') {
      if (!reg.paidAt) {
        const allocation = await confirmPaidRegistrationTx(tx, reg.id, now)
        if (allocation.overQuota) throw new SlotError(allocation.allocationNotice ?? 'Tidak ada kapasitas untuk menerima pendaftaran ini.', 'PENUH')
      } else if (reg.overQuota) {
        throw new SlotError(reg.allocationNotice ?? 'Pendaftaran berada di luar kuota dan belum dapat diterima.', 'PENUH')
      }
      const [currentReg] = await tx.select().from(slotRegistrations).where(eq(slotRegistrations.id, reg.id))
      if (!currentReg) throw new SlotError('Pendaftaran tidak ditemukan.', 'TIDAK_ADA')
      const [schedule] = await tx.select().from(slotSchedules).where(eq(slotSchedules.id, currentReg.scheduleId)).for('update')
      if (!schedule) throw new SlotError('Jadwal slot tidak ditemukan.', 'TIDAK_ADA')
      // BR masuk roster resmi untuk hitung poin; CS hanya dicatat sebagai peserta sesi.
      if (schedule.gameMode !== 'CS') {
        // lockEditableSession (di dalam upsertRosterTx) melempar SessionError bila seri SELESAI
        await upsertRosterTx(tx, schedule.tournamentId, [{ name: reg.teamName, players: [reg.representative] }], {
          mergePlayers: true,
        })
      }
      await tx
        .update(slotRegistrations)
        .set({ status: 'DITERIMA', paidAt: now, overQuota: false, decidedAt: now, decidedBy: actor, updatedAt: now })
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
  if (decision === 'TERIMA' && record.whatsappNumber) {
    const schedule = await getSchedule(record.scheduleId)
    const acceptedRegistrations = (await listRegistrationsForAdmin(record.scheduleId))
      .filter((registration) => registration.status === 'DITERIMA')
      .map((registration) => ({
        registrationId: registration.id,
        teamName: registration.teamName,
        representative: registration.representative,
        whatsappNumber: registration.whatsappNumber,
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
            scheduleLabel: `${record.gameMode} · ${record.scheduleCode} · ${record.slotDate} ${record.slotTime}`,
            allocationNotice: record.allocationNotice,
            originalScheduleId: record.originalScheduleId,
            gameMode: record.gameMode,
            teamName: record.teamName,
            representative: record.representative,
            whatsappNumber: record.whatsappNumber,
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
