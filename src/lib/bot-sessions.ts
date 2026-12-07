// ============================================================
// Seri yang terhubung ke satu chat bot (Telegram / WhatsApp).
//
// Satu chat boleh terhubung ke BANYAK seri. Tepat SATU yang aktif:
// seri aktif dipakai klasemen, daftar match, draf screenshot, dan
// hapus match di chat itu. Ganti seri aktif = lewat tombol /sesi.
//
// Penyimpanan: tabel BotChatSession (tabel baru, tambah-saja).
//  • Baris tidak pernah dihapus — melepas seri = mengisi removedAt.
//    Karena itu chat yang sudah pernah dicatat tidak akan pernah
//    disalin ulang dari tabel lama BotBinding.
//  • Tabel LAMA BotBinding tidak diubah sama sekali. Isinya disalin
//    ke sini satu kali, pada saat chat itu pertama kali dipakai
//    setelah fitur ini rilis (supaya chat lama tetap terhubung).
//  • "Hanya satu seri aktif per chat" dijaga dua lapis: kunci
//    antrean per chat (pg_advisory_xact_lock) di setiap transaksi,
//    dan indeks unik parsial BotChatSession_active_key di database.
// ============================================================

import { and, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm'
import {
  botBindings,
  botChatSessions,
  matches,
  newId,
  sessionDb,
  tournaments,
  type SessionTx,
} from '@/lib/session-db'

export type ChatProvider = 'telegram' | 'whatsapp'

export type ChatSessionStatus = 'AKAN_DATANG' | 'BERLANGSUNG' | 'SELESAI'

/** Satu seri yang terhubung ke sebuah chat, lengkap dengan info tampilannya */
export interface ChatSession {
  id: string
  tournamentId: string
  name: string
  status: ChatSessionStatus
  /** Jumlah match tersimpan (belum dihapus) di seri ini */
  matchCount: number
  /** Seri yang sedang dipakai chat ini */
  active: boolean
  createdAt: Date
}

type SessionRow = typeof botChatSessions.$inferSelect

/** Urutan tetap: seri yang paling baru ditambah ada di atas */
const newestFirst = [desc(botChatSessions.createdAt), desc(botChatSessions.id)] as const

function chatWhere(provider: ChatProvider, chatId: string) {
  return and(eq(botChatSessions.provider, provider), eq(botChatSessions.chatId, chatId))!
}

async function chatSessionRows(provider: ChatProvider, chatId: string): Promise<SessionRow[]> {
  return sessionDb.select().from(botChatSessions).where(chatWhere(provider, chatId)).orderBy(...newestFirst)
}

/** Kunci antrean per chat: perubahan seri aktif untuk chat yang sama selalu berurutan */
async function lockChat(tx: SessionTx, provider: ChatProvider, chatId: string): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`botchat:${provider}:${chatId}`}))`)
}

/**
 * Salin binding lama (tabel BotBinding, satu seri per chat) ke tabel baru
 * bila chat ini belum pernah dicatat di tabel baru. Harus dipanggil di
 * dalam transaksi yang sudah memegang lockChat.
 */
async function importLegacyBinding(tx: SessionTx, provider: ChatProvider, chatId: string): Promise<void> {
  const [{ n }] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(botChatSessions)
    .where(chatWhere(provider, chatId))
  if (n > 0) return
  const [legacy] = await tx
    .select()
    .from(botBindings)
    .where(and(eq(botBindings.provider, provider), eq(botBindings.chatId, chatId)))
  if (!legacy) return
  await tx
    .insert(botChatSessions)
    .values({
      id: newId(),
      provider,
      chatId,
      tournamentId: legacy.tournamentId,
      active: true,
      addedBy: null,
    })
    .onConflictDoNothing()
}

/** Lengkapi baris tabel dengan nama/status seri + jumlah match; lewati seri yang sudah dihapus */
async function hydrateSessions(rows: SessionRow[]): Promise<ChatSession[]> {
  const bound = rows.filter((r) => r.removedAt === null)
  if (bound.length === 0) return []

  // Satu query (satu koneksi pool) untuk semua seri: nama, status, dan jumlah match hidup
  const txId = sql.raw('"Tournament"."id"')
  const infos = await sessionDb
    .select({
      id: tournaments.id,
      name: tournaments.name,
      status: tournaments.status,
      matchCount: sql<number>`(select count(*)::int from ${matches} m where m."tournamentId" = ${txId} and m."deletedAt" is null)`,
    })
    .from(tournaments)
    .where(inArray(tournaments.id, bound.map((r) => r.tournamentId)))
  const infoById = new Map(infos.map((t) => [t.id, t]))

  const out: ChatSession[] = []
  for (const r of bound) {
    const info = infoById.get(r.tournamentId)
    if (!info) continue // seri sudah tidak ada di website
    out.push({
      id: r.id,
      tournamentId: r.tournamentId,
      name: info.name,
      status: info.status,
      matchCount: Number(info.matchCount ?? 0),
      active: r.active,
      createdAt: r.createdAt,
    })
  }
  return out
}

/**
 * Semua seri yang MASIH terhubung ke chat ini (paling baru di atas),
 * termasuk penanda seri aktif. Sekaligus merapikan seri aktif bila
 * jumlahnya bukan tepat satu (mis. seri aktif dihapus dari website).
 */
export async function listChatSessions(provider: ChatProvider, chatId: string): Promise<ChatSession[]> {
  let rows = await chatSessionRows(provider, chatId)
  if (rows.length === 0) {
    // Chat lama yang baru pertama kali dipakai setelah fitur ini rilis
    await sessionDb.transaction(async (tx) => {
      await lockChat(tx, provider, chatId)
      await importLegacyBinding(tx, provider, chatId)
    })
    rows = await chatSessionRows(provider, chatId)
  }

  let sessions = await hydrateSessions(rows)
  if (sessions.length === 0) return []

  const activeIds = sessions.filter((s) => s.active).map((s) => s.id)
  if (activeIds.length !== 1) {
    // Tidak ada yang aktif → aktifkan yang paling baru.
    // Lebih dari satu aktif (tidak seharusnya) → simpan yang paling baru.
    const keep = activeIds[0] ?? sessions[0].id
    await sessionDb.transaction(async (tx) => {
      await lockChat(tx, provider, chatId)
      await tx
        .update(botChatSessions)
        .set({ active: false })
        .where(and(chatWhere(provider, chatId), eq(botChatSessions.active, true), ne(botChatSessions.id, keep)))
      await tx.update(botChatSessions).set({ active: true }).where(eq(botChatSessions.id, keep))
    })
    rows = await chatSessionRows(provider, chatId)
    sessions = await hydrateSessions(rows)
  }
  return sessions
}

/** Seri yang sedang dipakai chat ini (null = chat belum terhubung ke seri mana pun) */
export async function getActiveSession(provider: ChatProvider, chatId: string): Promise<ChatSession | null> {
  const sessions = await listChatSessions(provider, chatId)
  return sessions.find((s) => s.active) ?? null
}

/**
 * Tambahkan seri ke chat ini dan langsung menjadikannya seri aktif.
 * Seri yang sudah terhubung tidak diduplikasi (hanya diaktifkan lagi).
 */
export async function addChatSession(
  provider: ChatProvider,
  chatId: string,
  tournamentId: string,
  addedBy: string | null
): Promise<{ alreadyBound: boolean; boundCount: number }> {
  return sessionDb.transaction(async (tx) => {
    await lockChat(tx, provider, chatId)
    await importLegacyBinding(tx, provider, chatId)

    const [existing] = await tx
      .select()
      .from(botChatSessions)
      .where(and(chatWhere(provider, chatId), eq(botChatSessions.tournamentId, tournamentId)))
    const alreadyBound = Boolean(existing && existing.removedAt === null)

    // Nonaktifkan seri lain lebih dulu — indeks unik hanya mengizinkan
    // satu baris aktif per chat.
    await tx
      .update(botChatSessions)
      .set({ active: false })
      .where(and(chatWhere(provider, chatId), eq(botChatSessions.active, true)))
    await tx
      .insert(botChatSessions)
      .values({ id: newId(), provider, chatId, tournamentId, active: true, addedBy })
      .onConflictDoUpdate({
        target: [botChatSessions.provider, botChatSessions.chatId, botChatSessions.tournamentId],
        set: { active: true, removedAt: null, addedBy },
      })

    const [{ n }] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(botChatSessions)
      .where(and(chatWhere(provider, chatId), isNull(botChatSessions.removedAt)))
    return { alreadyBound, boundCount: Number(n) }
  })
}

/** Jadikan salah satu seri yang sudah terhubung sebagai seri aktif. */
export async function setActiveSession(
  provider: ChatProvider,
  chatId: string,
  tournamentId: string
): Promise<boolean> {
  return sessionDb.transaction(async (tx) => {
    await lockChat(tx, provider, chatId)
    const [row] = await tx
      .select()
      .from(botChatSessions)
      .where(and(chatWhere(provider, chatId), eq(botChatSessions.tournamentId, tournamentId)))
    if (!row || row.removedAt !== null) return false
    await tx
      .update(botChatSessions)
      .set({ active: false })
      .where(and(chatWhere(provider, chatId), eq(botChatSessions.active, true), ne(botChatSessions.id, row.id)))
    await tx.update(botChatSessions).set({ active: true }).where(eq(botChatSessions.id, row.id))
    return true
  })
}

export interface RemoveSessionResult {
  /** true = seri memang terhubung dan sekarang dilepas */
  removed: boolean
  /** Seri yang dilepas kebetulan seri aktif */
  wasActive: boolean
  /** Seri aktif setelah pelepasan (null = chat tidak punya seri aktif lagi) */
  nextActiveTournamentId: string | null
}

/**
 * Lepas satu seri dari chat. Bila yang dilepas adalah seri aktif, seri
 * lain yang paling baru otomatis menjadi aktif.
 */
export async function removeChatSession(
  provider: ChatProvider,
  chatId: string,
  tournamentId: string
): Promise<RemoveSessionResult> {
  return sessionDb.transaction(async (tx) => {
    await lockChat(tx, provider, chatId)
    const [row] = await tx
      .select()
      .from(botChatSessions)
      .where(and(chatWhere(provider, chatId), eq(botChatSessions.tournamentId, tournamentId)))
      .for('update')
    if (!row || row.removedAt !== null) {
      return { removed: false, wasActive: false, nextActiveTournamentId: null }
    }
    const wasActive = row.active
    await tx
      .update(botChatSessions)
      .set({ removedAt: new Date(), active: false })
      .where(eq(botChatSessions.id, row.id))

    let nextActiveTournamentId: string | null = null
    if (wasActive) {
      const [next] = await tx
        .select()
        .from(botChatSessions)
        .where(and(chatWhere(provider, chatId), isNull(botChatSessions.removedAt)))
        .orderBy(...newestFirst)
        .limit(1)
      if (next) {
        await tx.update(botChatSessions).set({ active: true }).where(eq(botChatSessions.id, next.id))
        nextActiveTournamentId = next.tournamentId
      }
    }
    return { removed: true, wasActive, nextActiveTournamentId }
  })
}

/** Lepas semua seri dari chat ini. Mengembalikan jumlah seri yang dilepas. */
export async function removeAllChatSessions(provider: ChatProvider, chatId: string): Promise<number> {
  return sessionDb.transaction(async (tx) => {
    await lockChat(tx, provider, chatId)
    const removed = await tx
      .update(botChatSessions)
      .set({ removedAt: new Date(), active: false })
      .where(and(chatWhere(provider, chatId), isNull(botChatSessions.removedAt)))
      .returning({ id: botChatSessions.id })
    return removed.length
  })
}

/**
 * Aktifkan seri ke-n (mulai dari 1) sesuai urutan daftar — dipakai
 * perintah ketik seperti "SESI 2" (berguna di WhatsApp yang tidak
 * punya tombol). Mengembalikan null bila nomornya tidak ada.
 */
export async function activateNthSession(
  provider: ChatProvider,
  chatId: string,
  nth: number
): Promise<ChatSession | null> {
  const sessions = await listChatSessions(provider, chatId)
  const target = sessions[nth - 1]
  if (!target) return null
  await setActiveSession(provider, chatId, target.tournamentId)
  return { ...target, active: true }
}
