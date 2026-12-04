// ============================================================
// Pencocokan nama tim terhadap Daftar Tim Resmi (roster) seri.
// Tujuan:
//   1. Mencegah tim dari seri lain (mis. C2) ikut terhitung di seri C1.
//   2. Mengenali NAMA PEMAIN (IGN) di screenshot lalu menerjemahkannya
//      menjadi NAMA TIM resmi, mis. "ONIC Siycho" -> "ONIC RAVEN".
// Pure TypeScript — aman dipakai di server & client.
// ============================================================

export type RosterStatus = 'ok' | 'similar' | 'unknown'

/** Satu baris daftar tim resmi: nama tim + nama pemain/perwakilan */
export interface RosterTeam {
  name: string
  players?: string[]
}

/** Alias nama tim per seri: "EVOS" -> "EVOS Legends" */
export interface RosterAlias {
  alias: string
  officialName: string
}

export interface RosterMatchResult {
  status: RosterStatus
  /** Nama resmi di roster (ada saat status ok/similar) */
  officialName?: string
  /** Skor kemiripan 0-1 */
  score: number
  /** Kebetulan lewat mana nama dikenali */
  matchedBy?: 'team' | 'player' | 'alias'
  /** Nama pemain yang cocok (jika matchedBy = player) */
  matchedPlayer?: string
}

export interface MatchRosterOptions {
  /** Ambang auto-match untuk kemiripan nama tim/alias (default 0.8) */
  autoThreshold?: number
}

/** Normalisasi nama: lowercase, buang tanda baca, rapikan spasi */
export function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Jarak Levenshtein klasik (dinamis, O(n*m) memori ringkas) */
export function levenshtein(a: string, b: string): number {
  if (a === b) return 0
  if (a.length === 0) return b.length
  if (b.length === 0) return a.length
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const curr: number[] = [i]
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      curr[j] = Math.min(
        curr[j - 1] + 1, // insertion
        prev[j] + 1, // deletion
        prev[j - 1] + cost // substitution
      )
    }
    prev = curr
  }
  return prev[b.length]
}

/** Kemiripan 0-1 berdasarkan Levenshtein (1 = identik) */
export function similarity(a: string, b: string): number {
  const na = normalizeName(a)
  const nb = normalizeName(b)
  if (!na || !nb) return 0
  if (na === nb) return 1
  const maxLen = Math.max(na.length, nb.length)
  return 1 - levenshtein(na, nb) / maxLen
}

// Ambang kemiripan
const AUTO_MATCH_THRESHOLD = 0.8 // >= ini → dianggap tim yang sama (ejaan dikoreksi otomatis)
const SIMILAR_THRESHOLD = 0.6 // >= ini < auto → dicurigai sama, minta konfirmasi admin
const PLAYER_FUZZY_THRESHOLD = 0.92 // nama pemain hampir sama (typo ringan) → auto
const PLAYER_SIMILAR_THRESHOLD = 0.85 // nama pemain mirip → hanya saran
const MIN_PHRASE_LENGTH = 3 // nama pemain terlalu pendek rawan salah cocok

/**
 * Apakah `target` memuat `phrase` sebagai kata/frasa utuh?
 * Contoh: "onic siycho" memuat "siycho", tapi "onicus" tidak memuat "onic".
 */
function containsPhrase(target: string, phrase: string): boolean {
  if (!target || !phrase || phrase.length < MIN_PHRASE_LENGTH) return false
  if (target === phrase) return true
  return ` ${target} `.includes(` ${phrase} `)
}

/** Bersihkan daftar pemain: trim, buang kosong & duplikat, maks 8 nama */
function cleanPlayers(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const players: string[] = []
  for (const item of raw) {
    const player = String(item ?? '')
      .trim()
      .replace(/\s+/g, ' ')
      .slice(0, 40)
    const key = normalizeName(player)
    if (!key || seen.has(key)) continue
    seen.add(key)
    players.push(player)
    if (players.length >= 8) break
  }
  return players
}

/**
 * Ubah input API (string[] lama ATAU [{name, players}]) menjadi RosterTeam[].
 * Dipakai di server agar client lama tetap kompatibel.
 */
export function normalizeRosterInput(input: unknown): RosterTeam[] {
  if (!Array.isArray(input)) return []
  const map = new Map<string, RosterTeam>()
  for (const raw of input) {
    const rec = (typeof raw === 'string' ? { name: raw } : raw ?? {}) as Record<string, unknown>
    const name = String(rec.name ?? '')
      .trim()
      .replace(/\s+/g, ' ')
      .slice(0, 60)
    const key = normalizeName(name)
    if (!key) continue
    const players = cleanPlayers(rec.players)
    const existing = map.get(key)
    if (existing) {
      const merged = new Map((existing.players ?? []).map((p) => [normalizeName(p), p]))
      for (const p of players) {
        const pk = normalizeName(p)
        if (pk && !merged.has(pk)) merged.set(pk, p)
      }
      existing.players = Array.from(merged.values()).slice(0, 8)
    } else {
      map.set(key, { name, players })
    }
    if (map.size >= 50) break
  }
  return Array.from(map.values())
}

/**
 * Baca textarea daftar tim. Format per baris:
 *   NamaTim                          -> hanya nama tim
 *   NamaTim=Perwakilan1, Perwakilan2 -> tim + nama pemain
 * Separator juga boleh ":" atau "-". Pemisah pemain: koma / titik koma / |
 */
export function parseRosterLines(text: string): RosterTeam[] {
  const entries: Array<{ name: string; players: string[] }> = []
  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue
    const sepIdx = trimmed.search(/[=:]/)
    if (sepIdx === -1) {
      entries.push({ name: trimmed, players: [] })
      continue
    }
    const name = trimmed.slice(0, sepIdx).trim()
    const players = trimmed
      .slice(sepIdx + 1)
      .split(/[,;|]/)
      .map((p) => p.trim())
      .filter(Boolean)
    if (name) entries.push({ name, players })
  }
  return normalizeRosterInput(entries)
}

/** Format balik ke textarea: "NamaTim=Pemain1, Pemain2" */
export function formatRosterLine(team: RosterTeam): string {
  const players = team.players ?? []
  return players.length > 0 ? `${team.name}=${players.join(', ')}` : team.name
}

/** Baca textarea alias: "EVOS = EVOS Legends" (separator = atau :) */
export function parseAliasLines(text: string): RosterAlias[] {
  const map = new Map<string, RosterAlias>()
  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue
    const sepIdx = trimmed.search(/[=:]/)
    if (sepIdx === -1) continue
    const alias = trimmed.slice(0, sepIdx).trim().replace(/\s+/g, ' ').slice(0, 60)
    const officialName = trimmed.slice(sepIdx + 1).trim().replace(/\s+/g, ' ').slice(0, 60)
    const key = normalizeName(alias)
    if (!alias || !officialName || !key || map.has(key)) continue
    map.set(key, { alias, officialName })
    if (map.size >= 100) break
  }
  return Array.from(map.values())
}

/**
 * Cocokkan satu nama (bisa nama tim, nama pemain, atau alias) ke roster resmi.
 * Urutan keputusan:
 *   1. Nama tim persis / mengandung nama resmi  -> ok (ejaan dikoreksi)
 *   2. Nama pemain muncul di baris              -> ok (diterjemahkan ke nama tim)
 *   3. Alias persis                             -> ok
 *   4. Kemiripan fuzzy (tim, pemain, alias)     -> ok / similar / unknown
 */
export function matchRosterEntry(
  teamName: string,
  roster: RosterTeam[],
  aliases: RosterAlias[] = [],
  options: MatchRosterOptions = {}
): RosterMatchResult {
  const target = normalizeName(teamName)
  if (!target || roster.length === 0) return { status: 'unknown', score: 0 }

  // 1) Nama tim persis
  for (const entry of roster) {
    const official = entry.name.trim()
    if (normalizeName(official) === target) {
      return { status: 'ok', officialName: official, score: 1, matchedBy: 'team' }
    }
  }

  // 2) Nama pemain muncul di baris (pilih frasa terpanjang = paling spesifik)
  let playerHit: { team: string; player: string } | null = null
  for (const entry of roster) {
    for (const player of entry.players ?? []) {
      const np = normalizeName(player)
      if (containsPhrase(target, np)) {
        if (!playerHit || np.length > normalizeName(playerHit.player).length) {
          playerHit = { team: entry.name.trim(), player }
        }
      }
    }
  }
  if (playerHit) {
    return {
      status: 'ok',
      officialName: playerHit.team,
      score: 1,
      matchedBy: 'player',
      matchedPlayer: playerHit.player,
    }
  }

  // 3) Alias persis
  for (const alias of aliases) {
    if (normalizeName(alias.alias) === target) {
      return { status: 'ok', officialName: alias.officialName.trim(), score: 1, matchedBy: 'alias' }
    }
  }

  // 4) Kemiripan fuzzy
  let bestName = ''
  let bestScore = 0
  let bestBy: RosterMatchResult['matchedBy']
  let bestPlayer: string | undefined

  const consider = (score: number, official: string, by: RosterMatchResult['matchedBy'], player?: string) => {
    if (score > bestScore) {
      bestScore = score
      bestName = official
      bestBy = by
      bestPlayer = player
    }
  }

  for (const entry of roster) {
    const official = entry.name.trim()
    const cand = normalizeName(official)
    if (!cand) continue

    // Satu nama memuat yang lain (mis. "TIM ALFA" vs "ALFA") → anggap sama
    const contained = target.includes(cand) || cand.includes(target)
    if (contained && Math.min(cand.length, target.length) >= 3) {
      // Skor tinggi tapi proporsional panjang agar pilih kandidat terbaik
      consider(0.9 + Math.min(cand.length, target.length) / (Math.max(cand.length, target.length) * 20), official, 'team')
      continue
    }

    consider(similarity(target, cand), official, 'team')

    for (const player of entry.players ?? []) {
      const np = normalizeName(player)
      if (np.length < MIN_PHRASE_LENGTH) continue
      const score = similarity(target, np)
      if (score >= PLAYER_SIMILAR_THRESHOLD) consider(score, official, 'player', player)
    }
  }

  for (const alias of aliases) {
    const official = alias.officialName.trim()
    const cand = normalizeName(alias.alias)
    if (!cand) continue
    const contained = target.includes(cand) || cand.includes(target)
    if (contained && Math.min(cand.length, target.length) >= 3) {
      consider(0.9 + Math.min(cand.length, target.length) / (Math.max(cand.length, target.length) * 20), official, 'alias')
      continue
    }
    consider(similarity(target, cand), official, 'alias')
  }

  // Pencocokan lewat nama pemain butuh keyakinan lebih tinggi sebelum
  // mengganti nama tim secara otomatis.
  const autoThreshold =
    bestBy === 'player' ? Math.max(options.autoThreshold ?? AUTO_MATCH_THRESHOLD, PLAYER_FUZZY_THRESHOLD) : options.autoThreshold ?? AUTO_MATCH_THRESHOLD
  if (bestScore >= autoThreshold) {
    return { status: 'ok', officialName: bestName, score: bestScore, matchedBy: bestBy, matchedPlayer: bestPlayer }
  }
  if (bestScore >= SIMILAR_THRESHOLD) {
    return { status: 'similar', officialName: bestName, score: bestScore, matchedBy: bestBy, matchedPlayer: bestPlayer }
  }
  return { status: 'unknown', score: bestScore }
}

/**
 * Versi lama (string[]) — tetap disediakan agar kode lama tidak rusak.
 * Bisa juga menerima RosterTeam[] dan alias.
 */
export function matchRoster(
  teamName: string,
  roster: string[] | RosterTeam[],
  aliases: RosterAlias[] = []
): RosterMatchResult {
  const teams = normalizeRosterInput(roster)
  return matchRosterEntry(teamName, teams, aliases)
}

/**
 * Terjemahkan nama input menjadi nama resmi bila yakin (dipakai saat menyimpan match).
 * Hanya menerima kecocokan persis / nama pemain / kemiripan sangat tinggi,
 * supaya tim baru yang sengaja diketik admin tidak ikut berubah.
 */
export function resolveOfficialName(
  input: string,
  roster: RosterTeam[],
  aliases: RosterAlias[] = []
): string {
  const m = matchRosterEntry(input, roster, aliases, { autoThreshold: 0.9 })
  return m.status === 'ok' && m.officialName ? m.officialName : input
}
