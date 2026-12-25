import { randomUUID } from 'crypto'
import { drizzle } from 'drizzle-orm/node-postgres'
import { pgTable, pgEnum, text, integer, serial, timestamp, jsonb, boolean } from 'drizzle-orm/pg-core'
import { Pool } from 'pg'
import { eq } from 'drizzle-orm'

/** Struktur kill per pemain pada satu match (dipakai untuk statistik MVP) */
export interface PlayerKill {
  name: string
  kills: number
}

const status = pgEnum('SessionStatus', ['AKAN_DATANG', 'BERLANGSUNG', 'SELESAI'])
export const tournaments = pgTable('Tournament', {
  id: text('id').primaryKey(), name: text('name').notNull(), createdAt: timestamp('createdAt').notNull(), status: status('status').notNull(),
  startedAt: timestamp('startedAt'), closedAt: timestamp('closedAt'), reopenedAt: timestamp('reopenedAt'), reopenedBy: text('reopenedBy'),
  // Champion Rush: 0 = sistem biasa; target poin (mis. 80/90) + batas total match (0 = unlimited)
  rushPoint: integer('rushPoint').notNull().default(0), rushMaxMatch: integer('rushMaxMatch').notNull().default(0),
})
export const teams = pgTable('Team', { id: text('id').primaryKey(), tournamentId: text('tournamentId').notNull(), name: text('name').notNull(), timId: text('timId'), players: text('players').array().notNull().default([]) })
export const matches = pgTable('Match', { id: serial('id').primaryKey(), tournamentId: text('tournamentId').notNull(), matchNumber: integer('matchNumber').notNull(), createdAt: timestamp('createdAt').notNull(), deletedAt: timestamp('deletedAt'), deletedBy: text('deletedBy') })
export const results = pgTable('TeamResult', { id: text('id').primaryKey(), matchId: integer('matchId').notNull(), rank: integer('rank').notNull(), teamName: text('teamName').notNull(), kills: integer('kills').notNull(), placementPoint: integer('placementPoint').notNull(), killPoint: integer('killPoint').notNull(), totalPoint: integer('totalPoint').notNull(), timId: text('timId'), playerKills: jsonb('playerKills').$type<PlayerKill[] | null>() })
export const matchLogs = pgTable('MatchLog', { id: text('id').primaryKey(), tournamentId: text('tournamentId').notNull(), matchNumber: integer('matchNumber').notNull(), action: text('action').notNull(), actor: text('actor').notNull(), before: text('before'), after: text('after') })
export const identities = pgTable('Tim', { id: text('id').primaryKey(), name: text('name').notNull(), normalizedName: text('normalizedName').notNull() })
export const snapshots = pgTable('SessionSnapshot', { id: text('id').primaryKey(), tournamentId: text('tournamentId').notNull(), version: integer('version').notNull(), tournamentName: text('tournamentName').notNull(), matches: jsonb('matches').notNull(), closedAt: timestamp('closedAt').notNull(), closedBy: text('closedBy').notNull() })
export const sessionResults = pgTable('HasilSesi', { id: text('id').primaryKey(), snapshotId: text('snapshotId').notNull(), timId: text('timId').notNull(), teamName: text('teamName').notNull(), position: integer('position').notNull(), matchesPlayed: integer('matchesPlayed').notNull(), kills: integer('kills').notNull(), placementPoints: integer('placementPoints').notNull(), killPoints: integer('killPoints').notNull(), totalPoints: integer('totalPoints').notNull(), bestRank: integer('bestRank').notNull(), wins: integer('wins').notNull() })
export const audits = pgTable('SessionAudit', { id: text('id').primaryKey(), tournamentId: text('tournamentId').notNull(), action: text('action').notNull(), actor: text('actor').notNull() })
export const screenshotHashes = pgTable('ScreenshotHash', { id: text('id').primaryKey(), tournamentId: text('tournamentId').notNull(), matchNumber: integer('matchNumber'), hash: text('hash').notNull(), createdAt: timestamp('createdAt').notNull().defaultNow() })
export const botBindings = pgTable('BotBinding', { id: text('id').primaryKey(), provider: text('provider').notNull(), chatId: text('chatId').notNull(), tournamentId: text('tournamentId').notNull(), createdAt: timestamp('createdAt').notNull().defaultNow() })
/**
 * Seri yang terhubung ke satu chat bot. Satu chat boleh punya BANYAK seri;
 * tepat satu yang aktif (dipakai klasemen/match/draf/hapus di chat itu).
 * Baris tidak pernah dihapus: melepas seri = mengisi removedAt. Tabel
 * BotBinding lama (satu seri per chat) tidak diubah — isinya disalin ke
 * sini satu kali saat chat pertama kali dipakai (lihat bot-sessions.ts).
 */
export const botChatSessions = pgTable('BotChatSession', {
  id: text('id').primaryKey(),
  provider: text('provider').notNull(),
  chatId: text('chatId').notNull(),
  tournamentId: text('tournamentId').notNull(),
  active: boolean('active').notNull().default(false),
  addedBy: text('addedBy'),
  removedAt: timestamp('removedAt'),
  createdAt: timestamp('createdAt').notNull().defaultNow(),
})
export const botPairings = pgTable('BotPairing', { id: text('id').primaryKey(), code: text('code').notNull(), tournamentId: text('tournamentId').notNull(), expiresAt: timestamp('expiresAt').notNull(), usedAt: timestamp('usedAt'), createdAt: timestamp('createdAt').notNull().defaultNow() })
export const botPending = pgTable('BotPending', { id: text('id').primaryKey(), provider: text('provider').notNull(), chatId: text('chatId').notNull(), images: jsonb('images').$type<string[]>().notNull(), updatedAt: timestamp('updatedAt').notNull().defaultNow() })

/** Satu baris hasil dalam draf bot (masuk klasemen hanya setelah konfirmasi) */
export interface DraftResultRow {
  rank: number
  teamName: string
  kills: number
  players: { name: string; kills: number }[]
}
export const botDrafts = pgTable('BotDraft', {
  id: text('id').primaryKey(),
  provider: text('provider').notNull(),
  chatId: text('chatId').notNull(),
  messageId: text('messageId'),
  userId: text('userId'),
  tournamentId: text('tournamentId').notNull(),
  matchNumber: integer('matchNumber'),
  results: jsonb('results').$type<DraftResultRow[]>().notNull(),
  status: text('status').notNull().default('AKTIF'),
  createdAt: timestamp('createdAt').notNull().defaultNow(),
  updatedAt: timestamp('updatedAt').notNull().defaultNow(),
  expiresAt: timestamp('expiresAt').notNull(),
})

/**
 * DAFTAR SLOT ONLINE (Tahap 2) — empat tabel baru, tambah saja.
 * SlotConfig: pengaturan (satu baris id='main'); SlotSchedule: jadwal slot;
 * SlotRegistration: pendaftaran tim; SlotFlow: langkah percakapan per chat.
 */
export const slotConfig = pgTable('SlotConfig', {
  id: text('id').primaryKey(),
  merchantName: text('merchantName').notNull().default(''),
  qrisImage: text('qrisImage'),
  qrisFileId: text('qrisFileId'),
  qrisUpdatedAt: timestamp('qrisUpdatedAt'),
  holdMinutes: integer('holdMinutes').notNull().default(30),
  maxPerUser: integer('maxPerUser').notNull().default(0),
  updatedAt: timestamp('updatedAt').notNull().defaultNow(),
})
export const slotSchedules = pgTable('SlotSchedule', {
  id: text('id').primaryKey(),
  tournamentId: text('tournamentId').notNull(),
  slotDate: text('slotDate').notNull(),
  slotTime: text('slotTime').notNull(),
  code: text('code').notNull(),
  gameMode: text('gameMode').notNull().default('BR'),
  maxSlots: integer('maxSlots').notNull().default(12),
  fee: integer('fee').notNull().default(0),
  status: text('status').notNull().default('TUTUP'),
  /** Siklus harian yang menghasilkan jadwal ini (null = jadwal manual lama) */
  cycleId: text('cycleId'),
  createdAt: timestamp('createdAt').notNull().defaultNow(),
  updatedAt: timestamp('updatedAt').notNull().defaultNow(),
})
/**
 * Siklus harian: dibuat sekali, lalu sistem menghasilkan jadwal slot (SlotSchedule)
 * otomatis tiap hari. closedDates = tanggal libur (YYYY-MM-DD); openHours = jam WIB (0-23)
 * saat pendaftaran dibuka (ON). Jam yang tidak ada di daftar = tutup; kosong = tutup semua.
 */
export const slotCycles = pgTable('SlotCycle', {
  id: text('id').primaryKey(),
  code: text('code').notNull(),
  gameMode: text('gameMode').notNull().default('BR'),
  slotTime: text('slotTime').notNull(),
  maxSlots: integer('maxSlots').notNull().default(12),
  fee: integer('fee').notNull().default(0),
  closedDates: jsonb('closedDates').$type<string[]>().notNull().default([]),
  openHours: jsonb('openHours').$type<number[]>().notNull().default([]),
  createdAt: timestamp('createdAt').notNull().defaultNow(),
  updatedAt: timestamp('updatedAt').notNull().defaultNow(),
})
/** Pesan bukti yang sudah dikirim ke chat admin (untuk memperbaruinya setelah putusan) */
export interface SlotAdminNotice { chatId: string; messageId: number }
export const slotRegistrations = pgTable('SlotRegistration', {
  id: text('id').primaryKey(),
  scheduleId: text('scheduleId').notNull(),
  provider: text('provider').notNull(),
  chatId: text('chatId').notNull(),
  userId: text('userId').notNull(),
  userName: text('userName'),
  userHandle: text('userHandle'),
  teamName: text('teamName').notNull(),
  representative: text('representative').notNull(),
  whatsappNumber: text('whatsappNumber'),
  groupWhatsappNumber: text('groupWhatsappNumber'),
  status: text('status').notNull().default('MENUNGGU_BUKTI'),
  code: text('code').notNull(),
  heldUntil: timestamp('heldUntil'),
  overQuota: boolean('overQuota').notNull().default(false),
  proofFileId: text('proofFileId'),
  proofAsDocument: boolean('proofAsDocument').notNull().default(false),
  proofImage: text('proofImage'),
  proofSentAt: timestamp('proofSentAt'),
  decidedAt: timestamp('decidedAt'),
  decidedBy: text('decidedBy'),
  rejectReason: text('rejectReason'),
  adminNotices: jsonb('adminNotices').$type<SlotAdminNotice[]>(),
  createdAt: timestamp('createdAt').notNull().defaultNow(),
  updatedAt: timestamp('updatedAt').notNull().defaultNow(),
})
/** Satu invoice Duitku per percobaan pembayaran pendaftaran web. */
export const duitkuPayments = pgTable('DuitkuPayment', {
  id: text('id').primaryKey(),
  registrationId: text('registrationId').notNull(),
  merchantOrderId: text('merchantOrderId').notNull(),
  email: text('email').notNull(),
  amount: integer('amount').notNull(),
  reference: text('reference'),
  paymentUrl: text('paymentUrl'),
  paymentCode: text('paymentCode'),
  status: text('status').notNull().default('CREATING'),
  createdAt: timestamp('createdAt').notNull().defaultNow(),
  updatedAt: timestamp('updatedAt').notNull().defaultNow(),
})
/** Satu Snap transaction Midtrans per percobaan pembayaran pendaftaran web. */
export const midtransPayments = pgTable('MidtransPayment', {
  id: text('id').primaryKey(),
  registrationId: text('registrationId').notNull(),
  orderId: text('orderId').notNull(),
  email: text('email').notNull(),
  amount: integer('amount').notNull(),
  snapToken: text('snapToken'),
  paymentUrl: text('paymentUrl'),
  transactionId: text('transactionId'),
  paymentType: text('paymentType'),
  status: text('status').notNull().default('CREATING'),
  createdAt: timestamp('createdAt').notNull().defaultNow(),
  updatedAt: timestamp('updatedAt').notNull().defaultNow(),
})
/** Invoice iPaymu; histori percobaan dipertahankan terpisah dari gateway lain. */
export const ipaymuPayments = pgTable('IpaymuPayment', {
  id: text('id').primaryKey(), registrationId: text('registrationId').notNull(), referenceId: text('referenceId').notNull(),
  sessionId: text('sessionId'), email: text('email').notNull(), amount: integer('amount').notNull(), paymentUrl: text('paymentUrl'), status: text('status').notNull().default('CREATING'), createdAt: timestamp('createdAt').notNull().defaultNow(), updatedAt: timestamp('updatedAt').notNull().defaultNow(),
})
/** Hosted payment-link attempt for a web registration. */
export const binderpayPayments = pgTable('BinderPayPayment', {
  id: text('id').primaryKey(),
  registrationId: text('registrationId').notNull(),
  externalId: text('externalId').notNull(),
  linkId: text('linkId'),
  email: text('email').notNull(),
  amount: integer('amount').notNull(),
  paymentUrl: text('paymentUrl'),
  status: text('status').notNull().default('CREATING'),
  callbackExternalId: text('callbackExternalId'),
  kind: text('kind').notNull().default('LINK'),
  qrContent: text('qrContent'),
  qrUrl: text('qrUrl'),
  contractId: text('contractId'),
  payableAmount: integer('payableAmount'),
  feeAmount: integer('feeAmount'),
  expiredAt: timestamp('expiredAt'),
  createdAt: timestamp('createdAt').notNull().defaultNow(),
  updatedAt: timestamp('updatedAt').notNull().defaultNow(),
})
export const slotFlows = pgTable('SlotFlow', {
  provider: text('provider').primaryKey(),
  chatId: text('chatId').primaryKey(),
  step: text('step').notNull(),
  scheduleId: text('scheduleId'),
  registrationId: text('registrationId'),
  expiresAt: timestamp('expiresAt').notNull(),
  updatedAt: timestamp('updatedAt').notNull().defaultNow(),
})

const globalDb = globalThis as unknown as { sessionPool?: Pool }
const pool = globalDb.sessionPool ?? new Pool({ connectionString: process.env.DATABASE_URL })
if (process.env.NODE_ENV !== 'production') globalDb.sessionPool = pool
export const sessionDb = drizzle(pool)
export type SessionTx = Parameters<Parameters<typeof sessionDb.transaction>[0]>[0]
export const newId = () => randomUUID()
export const normalizeTeam = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase()

export class SessionError extends Error {
  constructor(message: string, public status: number) { super(message) }
}

export async function lockSession(tx: SessionTx, id: string) {
  const [session] = await tx.select().from(tournaments).where(eq(tournaments.id, id)).for('update')
  if (!session) throw new SessionError('Sesi tidak ditemukan.', 404)
  return session
}
export async function lockEditableSession(tx: SessionTx, id: string) {
  const session = await lockSession(tx, id)
  if (session.status === 'SELESAI') throw new SessionError('Sesi sudah ditutup. Admin harus membuka kembali sebelum mengubah data.', 409)
  return session
}
export async function ensureIdentity(tx: SessionTx, name: string) {
  const normalizedName = normalizeTeam(name)
  const [identity] = await tx.insert(identities).values({ id: newId(), name, normalizedName }).onConflictDoNothing({ target: identities.normalizedName }).returning()
  if (identity) return identity.id
  const [existing] = await tx.select().from(identities).where(eq(identities.normalizedName, normalizedName))
  if (!existing) throw new SessionError('Identitas tim tidak dapat dibuat.', 409)
  return existing.id
}
