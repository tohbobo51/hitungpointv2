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
