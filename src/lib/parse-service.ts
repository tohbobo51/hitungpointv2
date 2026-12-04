// ============================================================
// Layanan parsing papan skor via Gemini — dipakai bersama oleh
// POST /api/parse dan bot WhatsApp/Telegram.
// Hasil: rank, nama tim, total kill, dan (bila terlihat) kill per pemain.
// ============================================================

import { extractJson, generateJson, type GeminiPart } from '@/lib/gemini'
import { matchRosterRow, normalizeName, normalizeRosterInput, type RosterTeam } from '@/lib/roster'

const SYSTEM_PROMPT = `Kamu adalah sistem AI parser otomatis khusus untuk turnamen Free Fire. Tugas utama kamu adalah membaca screenshot papan skor (leaderboard) match, mengekstrak data pemain/tim, dan mengembalikan hasil dalam format JSON murni.

ATURAN EKSTRAKSI:
1. Baca setiap baris tim pada papan skor: nomor peringkat (rank), nama tim (atau nama pemain utama/kapten jika nama tim tidak terlihat), dan jumlah kill.
2. Kill tim = jumlah total kill dari keempat anggota (4 pemain) di dalam tim tersebut. Jika papan skor menampilkan kill per pemain, JUMLAHKAN kill 4 anggotanya. Jika sudah ada kolom total kill tim, gunakan angka tersebut.
3. KILL PER PEMAIN: jika nama pemain dan kill masing-masing terlihat, sertakan juga daftar "players": [{"name":"nama pemain","kills":4}] maksimal 4 pemain. Jika tidak terlihat, biarkan players kosong. JANGAN mengarang nama pemain.
4. ATURAN PENGGABUNGAN: User bisa mengirim 1 atau 2 screenshot untuk 1 match (screenshot pertama biasanya memperlihatkan Rank 1-10/11, screenshot kedua memperlihatkan rank sisanya). Gabungkan data dari semua gambar menjadi 1 list lengkap hingga 12 tim (Rank 1 sampai 12).
5. Jika ada tim yang terduplikasi di antara gambar, ambil data dari posisi rank yang paling tepat dan JANGAN dihitung dua kali.
6. Abaikan elemen UI lain (avatar, badge, ikon, header, tombol) — hanya fokus pada data rank, nama tim, dan kill.
7. Jika nama tim tidak terbaca sama sekali, gunakan tulisan "TIM ?" sebagai nama.
8. JANGAN menghitung placement point / kill point / total point — sistem akan menghitungnya otomatis. Kamu HANYA mengekstrak rank, nama tim, dan kill.

ATURAN DAFTAR TIM RESMI (HANYA jika daftar diberikan di bawah):
9. Daftar resmi berisi NAMA TIM beserta nama pemain/perwakilannya. Papan skor Free Fire SERING menampilkan NAMA PEMAIN (IGN) di baris tim, bukan nama tim. Jika nama yang terbaca adalah salah satu PEMAIN pada daftar, keluarkan NAMA TIM resminya pada kolom team_name, BUKAN nama pemain. Contoh: terbaca "ONIC Siycho", daftar tim ONIC RAVEN berisi pemain Siycho → team_name = "ONIC RAVEN".
10. SETIAP baris papan skor WAJIB dipetakan ke SALAH SATU tim pada daftar resmi — cocokkan lewat nama tim ATAU salah satu nama pemainnya. JANGAN PERNAH mengarang nama tim yang tidak ada di daftar. Semua tim di seri ini pasti ada di daftar; tidak ada tim lain.
11. Cocokkan ejaan ke daftar resmi: jika sama atau mirip (beda huruf besar/kecil, spasi, tanda baca, simbol, atau typo ringan seperti "SPIDERMAN\`" vs "SPIDERMAN"), gunakan EJAAN PERSIS seperti yang tertera di daftar.
12. Jika nama pada sebuah baris benar-benar tidak bisa dipastikan milik tim mana (bukan nama tim dan bukan nama pemain di daftar), tulis "TIM ?" saja untuk baris itu — JANGAN menduga-duga nama baru. Sistem akan menandainya untuk diperiksa admin.
13. Satu tim hanya boleh muncul SEKALI di hasil. Dua baris berbeda TIDAK mungkin milik tim resmi yang sama; jika ejaan dua baris tampak mirip, periksa ulang angka rank dan kill masing-masing sebelum memutuskan.
14. Batasi jumlah hasil maksimal sebesar jumlah tim di daftar resmi.

FORMAT OUTPUT (WAJIB):
Kembalikan HANYA objek JSON murni tanpa teks pengantar, tanpa markdown, tanpa code block. Struktur:
{"results": [{"rank": 1, "team_name": "Nama Tim", "kills": 15, "players": [{"name": "Pemain 1", "kills": 4}]}]}
Urutkan "results" berdasarkan rank dari kecil ke besar.`

export interface ParsedPlayerKill {
  name: string
  kills: number
}

export interface ParsedTeamResult {
  rank: number
  /** Nama tim setelah koreksi roster (ejaan resmi) */
  teamName: string
  /** Nama asli hasil bacaan AI sebelum koreksi */
  rawName: string
  kills: number
  players: ParsedPlayerKill[]
  rosterStatus: 'ok' | 'similar' | 'unknown' | 'none'
  rosterName: string | null
  matchedBy: 'team' | 'player' | null
  matchedPlayer: string | null
}

export interface ParseScoreboardOptions {
  roster?: RosterTeam[]
}

export interface ParseScoreboardResult {
  results: ParsedTeamResult[]
  unknownCount: number
  raw: string
}

interface RawParsedTeam {
  rank?: number
  team_name?: string
  kills?: number
  players?: unknown
}

function cleanPlayerKills(raw: unknown): ParsedPlayerKill[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const players: ParsedPlayerKill[] = []
  for (const item of raw) {
    const rec = (item ?? {}) as Record<string, unknown>
    const name = String(rec.name ?? rec.player ?? '').trim().replace(/\s+/g, ' ').slice(0, 40)
    const kills = Math.max(0, Math.min(100, Math.round(Number(rec.kills ?? rec.kill) || 0)))
    const key = name.toLowerCase()
    if (!name || seen.has(key)) continue
    seen.add(key)
    players.push({ name, kills })
    if (players.length >= 6) break
  }
  return players
}

export function buildRosterPrompt(roster: RosterTeam[]): string {
  const list = roster
    .map((team, i) => {
      const players = team.players ?? []
      return players.length > 0
        ? `${i + 1}. ${team.name} — pemain/perwakilan: ${players.join(', ')}`
        : `${i + 1}. ${team.name}`
    })
    .join('\n')
  return `\n\nDAFTAR TIM RESMI untuk match ini (wajib dipakai sebagai ejaan baku):\n${list}`
}

export function toDataUrlParts(images: string[]): GeminiPart[] {
  return images.map((url) => {
    const comma = url.indexOf(',')
    return {
      inlineData: {
        mimeType: url.slice('data:'.length, url.indexOf(';')),
        data: url.slice(comma + 1),
      },
    }
  })
}

/**
 * Baca 1-2 screenshot papan skor menjadi daftar hasil terurut rank.
 * Melempar GeminiError bila model/API gagal.
 */
export async function parseScoreboard(
  images: string[],
  options: ParseScoreboardOptions = {}
): Promise<ParseScoreboardResult> {
  const roster: RosterTeam[] = normalizeRosterInput(options.roster ?? [])

  const introText =
    (images.length === 2
      ? 'Berikut 2 screenshot papan skor untuk 1 match Free Fire (gambar 1 lalu gambar 2). Gabungkan keduanya menjadi 1 daftar lengkap tim sesuai aturan, lalu kembalikan JSON murni.'
      : 'Berikut screenshot papan skor match Free Fire. Ekstrak semua tim sesuai aturan, lalu kembalikan JSON murni.') +
    (roster.length > 0
      ? buildRosterPrompt(roster) +
        `\nDaftar resmi berisi ${roster.length} tim — jumlah baris hasil TIDAK BOLEH lebih dari ${roster.length}.`
      : '')

  const { text: messageContent } = await generateJson(SYSTEM_PROMPT, [
    { text: introText },
    ...toDataUrlParts(images),
  ])

  const parsedJson = extractJson(messageContent) as { results?: RawParsedTeam[] } | RawParsedTeam[] | null
  const parsed: RawParsedTeam[] | null = Array.isArray(parsedJson)
    ? parsedJson
    : Array.isArray(parsedJson?.results)
      ? parsedJson.results
      : null

  if (!parsed || parsed.length === 0) {
    const error = new Error('EMPTY_PARSE') as Error & { code?: string }
    error.code = 'EMPTY_PARSE'
    throw error
  }

  const results = parsed
    .map((t) => {
      const players = cleanPlayerKills(t?.players)
      let kills = Math.max(0, Math.round(Number(t?.kills) || 0))
      // Kill per pemain yang terbaca lebih akurat — pakai jumlahnya bila ada
      const playerSum = players.reduce((acc, p) => acc + p.kills, 0)
      if (players.length > 0 && playerSum > 0) kills = playerSum
      return {
        rank: Math.min(50, Math.max(1, Math.round(Number(t?.rank) || 0))),
        rawName: String(t?.team_name ?? 'TIM ?').trim().slice(0, 60) || 'TIM ?',
        kills,
        players,
      }
    })
    .filter((t) => t.rank > 0)
    .sort((a, b) => a.rank - b.rank)

  // Buang rank duplikat (pertahankan entri pertama)
  const seen = new Set<number>()
  const deduped = results.filter((t) => {
    if (seen.has(t.rank)) return false
    seen.add(t.rank)
    return true
  })

  // Koreksi ejaan nama tim + terjemahan nama pemain ke nama tim resmi.
  // Setiap baris dicocokkan memakai label baris DAN daftar pemain yang terbaca
  // AI (kecocokan lewat pemain jauh lebih teliti daripada teks label semata).
  const validated: ParsedTeamResult[] = deduped.map((t) => {
    if (roster.length === 0) {
      return {
        ...t,
        teamName: t.rawName,
        rosterStatus: 'none' as const,
        rosterName: null,
        matchedBy: null,
        matchedPlayer: null,
      }
    }
    const m = matchRosterRow(
      t.rawName,
      t.players.map((p) => p.name),
      roster
    )
    return {
      ...t,
      teamName: m.status === 'ok' && m.officialName ? m.officialName : t.rawName,
      rosterStatus: m.status,
      rosterName: m.officialName ?? null,
      matchedBy: m.matchedBy ?? null,
      matchedPlayer: m.matchedPlayer ?? null,
    }
  })

  // Baris yang sama-sama terpetakan ke satu tim resmi hanya boleh satu:
  // pertahankan baris dengan rank terkecil, sisanya ditandai ulang agar admin
  // memeriksa (mencegah dua baris IGN berbeda membuat tim ganda).
  const claimed = new Set<string>()
  for (const row of validated) {
    if (row.rosterStatus !== 'ok' || !row.rosterName) continue
    const key = normalizeName(row.rosterName)
    if (!claimed.has(key)) {
      claimed.add(key)
      continue
    }
    row.rosterStatus = 'unknown'
    row.rosterName = null
    row.teamName = row.rawName
    row.matchedBy = null
    row.matchedPlayer = null
  }

  const unknownCount = validated.filter((t) => t.rosterStatus === 'unknown').length
  return { results: validated, unknownCount, raw: messageContent }
}
