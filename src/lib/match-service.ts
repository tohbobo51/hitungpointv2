// ============================================================
// Layanan inti penyimpanan match — dipakai bersama oleh:
//   - POST /api/matches (web admin/panitia)
//   - Bot WhatsApp/Telegram (/api/bot/*)
// Fitur: roster + nama pemain, deteksi duplikat antar match,
// soft delete friendly, riwayat MatchLog.
// ============================================================

import { and, asc, eq, isNull, ne } from 'drizzle-orm'
import { calculateResult, type RawTeamResult } from '@/lib/tournament'
import {
  matchRosterByComposition,
  matchRosterEntry,
  resolveOfficialName,
  sanitizeTeamLabel,
  type RosterTeam,
} from '@/lib/roster'
import {
  ensureIdentity,
  lockEditableSession,
  matches,
  matchLogs,
  newId,
  normalizeTeam,
  results,
  sessionDb,
  SessionError,
  teams,
  type PlayerKill,
} from '@/lib/session-db'

export interface SaveMatchInput {
  tournamentId: string
  matchNumber: number
  results: Array<RawTeamResult & { playerKills?: PlayerKill[] | null }>
  /** Label untuk MatchLog, mis. "admin:x@y", "panitia", "bot:telegram" */
  actor: string
  /** Terima hasil yang identik dengan match lain (konfirmasi admin) */
  confirmDuplicate?: boolean
}

export interface SaveMatchOutput {
  match: {
    id: number
    tournamentId: string
    matchNumber: number
    createdAt: string
  }
  /** Nomor match lain yang hasilnya identik (bila ada dan diterima) */
  duplicateOf: number | null
}

/** Ambil daftar nama pemain dari satu baris hasil (untuk pencocokan komposisi) */
function playerNamesOf(r: RawTeamResult & { playerKills?: PlayerKill[] | null }): string[] {
  if (!Array.isArray(r?.playerKills)) return []
  return r.playerKills
    .map((p) => sanitizeTeamLabel(String(p?.name ?? '')))
    .filter(Boolean)
}

/** Cari match lain (belum dihapus) dengan susunan hasil yang identik */
async function findDuplicateMatch(
  tx: Parameters<Parameters<typeof sessionDb.transaction>[0]>[0],
  tournamentId: string,
  matchNumber: number,
  signature: string
): Promise<number | null> {
  const rows = await tx
    .select({
      matchNumber: matches.matchNumber,
      rank: results.rank,
      teamName: results.teamName,
      kills: results.kills,
    })
    .from(results)
    .innerJoin(matches, eq(results.matchId, matches.id))
    .where(
      and(
        eq(matches.tournamentId, tournamentId),
        isNull(matches.deletedAt),
        ne(matches.matchNumber, matchNumber)
      )
    )
    .orderBy(asc(matches.matchNumber), asc(results.rank))

  if (rows.length === 0) return null
  const byMatch = new Map<number, string>()
  for (const row of rows) {
    const prev = byMatch.get(row.matchNumber) ?? ''
    byMatch.set(row.matchNumber, prev + JSON.stringify([row.rank, normalizeTeam(row.teamName), row.kills]))
  }
  for (const [num, sig] of byMatch) {
    if (sig === signature) return num
  }
  return null
}

/**
 * Simpan (upsert) satu match lengkap dengan validasi ketat.
 * - Nama tim dicocokkan ke Daftar Tim Resmi (ejaan baku, IGN → nama tim).
 * - Tim di luar daftar resmi DITOLAK bila seri punya daftar resmi — supaya
 *   pembacaan AI yang salah tidak menciptakan tim ganda/tambahan.
 * - Match dengan susunan hasil identik ditolak kecuali confirmDuplicate.
 * - Match yang sebelumnya dihapus lunak akan dipulihkan otomatis saat disimpan ulang.
 */
export async function saveMatch(input: SaveMatchInput): Promise<SaveMatchOutput> {
  const { tournamentId, matchNumber, actor } = input
  const raw = input.results
  if (!tournamentId) throw new SessionError('Turnamen belum dipilih.', 400)
  if (!Number.isFinite(matchNumber) || matchNumber < 1 || matchNumber > 50)
    throw new SessionError('Nomor match tidak valid (1-50).', 400)
  if (!raw.length || raw.length > 50) throw new SessionError('Hasil match harus berisi 1–50 tim.', 400)

  return sessionDb.transaction(async (tx) => {
    await lockEditableSession(tx, tournamentId)

    const rosterRows = await tx.select().from(teams).where(eq(teams.tournamentId, tournamentId))
    const rosterTeams: RosterTeam[] = rosterRows.map((t) => ({ name: t.name, players: t.players ?? [] }))
    const rosterNames = new Set(rosterRows.map((t) => normalizeTeam(t.name)))

    const seenRanks = new Set<number>()
    const cleaned: Array<RawTeamResult & { inputName: string; playerKills: PlayerKill[] | null }> = raw
      .map((r) => {
        const rank = Math.round(Number(r?.rank))
        // Simbol sulit (emoji, backtick, bintang, dll.) dibuang supaya ejaan
        // yang tersimpan sederhana dan cocok antar match.
        const inputName = sanitizeTeamLabel(String(r?.teamName ?? ''))
        let teamName = resolveOfficialName(inputName, rosterTeams)
        if (teamName === inputName && rosterTeams.length > 0) {
          // Belum cocok lewat ejaan — coba kenali lewat KOMPOSISI rekan setim
          // (papan skor sering menampilkan IGN, rekan setimnya yang sama).
          const comp = matchRosterByComposition(
            playerNamesOf(r),
            rosterTeams
          )
          if (comp?.officialName) {
            teamName = comp.officialName
          } else {
            // Terakhir: kemiripan longgar (varian simbol/kapital) 0.85
            const loose = matchRosterEntry(inputName, rosterTeams, { autoThreshold: 0.85 })
            if (loose.status === 'ok' && loose.officialName) teamName = loose.officialName
          }
        }
        const kills = Math.round(Number(r?.kills))
        if (!Number.isFinite(rank) || rank < 1 || rank > 50)
          throw new SessionError(`Rank tidak valid pada tim "${teamName || '?'}".`, 400)
        if (!teamName) throw new SessionError(`Nama tim kosong pada rank ${rank}.`, 400)
        if (!Number.isFinite(kills) || kills < 0 || kills > 100)
          throw new SessionError(`Jumlah kill tidak valid pada tim "${teamName}".`, 400)
        if (seenRanks.has(rank)) throw new SessionError(`Rank ${rank} muncul lebih dari satu kali.`, 400)
        seenRanks.add(rank)
        const rawPlayers: Array<{ name?: unknown; kills?: unknown }> = Array.isArray(r?.playerKills) ? r.playerKills : []
        const playerKills: PlayerKill[] = rawPlayers
          .map((p) => ({
            name: sanitizeTeamLabel(String(p?.name ?? '')),
            kills: Math.max(0, Math.min(100, Math.round(Number(p?.kills) || 0))),
          }))
          .filter((p) => p.name)
          .slice(0, 6)
        return { rank, teamName, kills, inputName, playerKills }
      })
      .sort((a, b) => a.rank - b.rank)

    const names = new Set<string>()
    for (const row of cleaned) {
      const key = normalizeTeam(row.teamName)
      if (names.has(key)) {
        const twin = cleaned.find((r) => normalizeTeam(r.teamName) === key && r !== row)
        throw new SessionError(
          `Dua baris terdeteksi sebagai tim yang sama: "${twin?.inputName ?? row.teamName}" (rank ${twin?.rank ?? '?'}) dan "${row.inputName}" (rank ${row.rank}). Satu tim hanya punya satu rank — perbaiki/hapus baris yang salah di review, atau kirim ulang screenshot yang lebih jelas.`,
          400
        )
      }
      names.add(key)
    }

    // Pengaman daftar resmi: bila seri punya daftar tim resmi, tidak boleh ada
    // tim di luar daftar. Ini mencegah bacaan AI yang salah (mis. nama pemain
    // dianggap tim) menciptakan tim baru sehingga klasemen jadi lebih banyak
    // dari jumlah tim resmi.
    if (rosterNames.size > 0) {
      const foreign = cleaned.filter((row) => !rosterNames.has(normalizeTeam(row.teamName)))
      if (foreign.length > 0) {
        const list = foreign.map((row) => `rank ${row.rank}: "${row.teamName}"`).join(', ')
        throw new SessionError(
          `Tim berikut tidak ada di Daftar Tim Resmi: ${list}. Perbaiki namanya di tabel review (pilih dari daftar resmi), atau perbarui daftar: di bot kirim ADDDAFTARTEAM, di website kartu Daftar Tim Resmi.`,
          422
        )
      }
    }

    // Deteksi hasil identik dengan match lain (screen shot sama dipakai dua kali)
    const signature = cleaned.map((r) => JSON.stringify([r.rank, normalizeTeam(r.teamName), r.kills])).join('')
    const duplicateOf = await findDuplicateMatch(tx, tournamentId, matchNumber, signature)
    if (duplicateOf !== null && !input.confirmDuplicate) {
      throw new SessionError(
        `Hasil identik dengan Match ${duplicateOf} — kemungkinan screenshot sama dipakai dua kali. Ubah nomor match, atau simpan ulang dengan konfirmasi bila memang benar.`,
        409
      )
    }

    // Auto-seed daftar tim: bila seri BELUM punya daftar tim sama sekali,
    // tim + rekan setim yang tersimpan di match ini menjadi daftar awal.
    // Match berikutnya otomatis dikenali lewat ejaan dan komposisi rekan
    // setimnya (mis. "acaaa☂" dan "acaaa†" jadi satu tim), dan tim di luar
    // daftar mulai ditolak supaya klasemen tidak melebihi jumlah tim resmi.
    if (rosterNames.size === 0) {
      for (const row of cleaned) {
        const timId = await ensureIdentity(tx, row.teamName)
        await tx.insert(teams).values({
          id: newId(),
          tournamentId,
          name: row.teamName,
          players: row.playerKills?.map((p) => p.name) ?? [],
          timId,
        })
      }
    }

    // Identitas tim (Tim) dari roster dan hasil match sebelumnya
    const roster = rosterRows
    const existingResults = await tx
      .select({ teamName: results.teamName, timId: results.timId })
      .from(results)
      .innerJoin(matches, eq(results.matchId, matches.id))
      .where(eq(matches.tournamentId, tournamentId))
    const linked = new Map<string, Set<string>>()
    for (const row of [...roster, ...existingResults]) {
      const name = 'name' in row ? row.name : row.teamName
      if (!row.timId) continue
      const key = normalizeTeam(name)
      const ids = linked.get(key) ?? new Set<string>()
      ids.add(row.timId)
      linked.set(key, ids)
    }

    const [old] = await tx
      .select()
      .from(matches)
      .where(and(eq(matches.tournamentId, tournamentId), eq(matches.matchNumber, matchNumber)))
    const before = old
      ? await tx.select().from(results).where(eq(results.matchId, old.id)).orderBy(asc(results.rank))
      : null
    // Kill per pemain dari hasil lama dipertahankan bila edit dari web
    // (tabel review web tidak membawa data per pemain)
    const oldPlayerKills = new Map<string, PlayerKill[] | null>()
    for (const row of before ?? []) {
      if (row.playerKills) oldPlayerKills.set(normalizeTeam(row.teamName), row.playerKills as PlayerKill[])
    }

    let saved = old
    if (old) {
      await tx.delete(results).where(eq(results.matchId, old.id))
      // Jika match sebelumnya dihapus lunak, simpan ulang berarti memulihkannya
      if (old.deletedAt) {
        await tx.update(matches).set({ deletedAt: null, deletedBy: null }).where(eq(matches.id, old.id))
      }
    } else {
      ;[saved] = await tx.insert(matches).values({ tournamentId, matchNumber, createdAt: new Date() }).returning()
    }

    const inserted: Array<{ rank: number; teamName: string; kills: number }> = []
    for (const row of cleaned) {
      const value = calculateResult(row)
      const candidates = linked.get(normalizeTeam(value.teamName))
      if (candidates && candidates.size > 1)
        throw new SessionError(`Identitas tim "${value.teamName}" ambigu; periksa backfill sebelum menyimpan.`, 409)
      const timId = candidates?.values().next().value ?? (await ensureIdentity(tx, value.teamName))
      const [created] = await tx
        .insert(results)
        .values({
          id: newId(),
          matchId: saved.id,
          rank: value.rank,
          teamName: value.teamName,
          kills: value.kills,
          placementPoint: value.placementPoint,
          killPoint: value.killPoint,
          totalPoint: value.totalPoint,
          timId,
          playerKills:
            row.playerKills && row.playerKills.length > 0
              ? row.playerKills
              : oldPlayerKills.get(normalizeTeam(value.teamName)) ?? null,
        })
        .returning()
      inserted.push({ rank: created.rank, teamName: created.teamName, kills: created.kills })
    }

    await tx.insert(matchLogs).values({
      id: newId(),
      tournamentId,
      matchNumber,
      action: old ? 'UPDATE' : 'CREATE',
      actor,
      before: before
        ? JSON.stringify(before.map(({ rank, teamName, kills }) => ({ rank, teamName, kills })))
        : null,
      after: JSON.stringify(cleaned.map(({ rank, teamName, kills, inputName: _input }) => ({ rank, teamName, kills }))),
    })

    return {
      match: {
        id: saved.id,
        tournamentId,
        matchNumber,
        createdAt: saved.createdAt.toISOString(),
      },
      duplicateOf,
    }
  })
}

/** Hapus lunak: hasil dipertahankan agar bisa dipulihkan */
export async function softDeleteMatch(
  tournamentId: string,
  matchNumber: number,
  actor: string
): Promise<void> {
  return sessionDb.transaction(async (tx) => {
    await lockEditableSession(tx, tournamentId)
    const [match] = await tx
      .select()
      .from(matches)
      .where(and(eq(matches.tournamentId, tournamentId), eq(matches.matchNumber, matchNumber)))
    if (!match) throw new SessionError(`Match ${matchNumber} tidak ditemukan.`, 404)
    if (match.deletedAt) throw new SessionError(`Match ${matchNumber} sudah dihapus.`, 409)
    const before = await tx.select().from(results).where(eq(results.matchId, match.id)).orderBy(asc(results.rank))
    await tx.insert(matchLogs).values({
      id: newId(),
      tournamentId,
      matchNumber,
      action: 'DELETE',
      actor,
      before: JSON.stringify(before.map(({ rank, teamName, kills }) => ({ rank, teamName, kills }))),
      after: null,
    })
    await tx
      .update(matches)
      .set({ deletedAt: new Date(), deletedBy: actor })
      .where(eq(matches.id, match.id))
  })
}

/** Pulihkan match yang dihapus lunak */
export async function restoreMatch(
  tournamentId: string,
  matchNumber: number,
  actor: string
): Promise<void> {
  return sessionDb.transaction(async (tx) => {
    await lockEditableSession(tx, tournamentId)
    const [match] = await tx
      .select()
      .from(matches)
      .where(and(eq(matches.tournamentId, tournamentId), eq(matches.matchNumber, matchNumber)))
    if (!match) throw new SessionError(`Match ${matchNumber} tidak ditemukan.`, 404)
    if (!match.deletedAt) throw new SessionError(`Match ${matchNumber} tidak sedang dihapus.`, 409)
    const snapshot = await tx.select().from(results).where(eq(results.matchId, match.id)).orderBy(asc(results.rank))
    if (snapshot.length === 0) throw new SessionError(`Match ${matchNumber} tidak punya data hasil untuk dipulihkan.`, 409)
    await tx.insert(matchLogs).values({
      id: newId(),
      tournamentId,
      matchNumber,
      action: 'RESTORE',
      actor,
      before: null,
      after: JSON.stringify(snapshot.map(({ rank, teamName, kills }) => ({ rank, teamName, kills }))),
    })
    await tx.update(matches).set({ deletedAt: null, deletedBy: null }).where(eq(matches.id, match.id))
  })
}
