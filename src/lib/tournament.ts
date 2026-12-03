// ============================================================
// Library Inti Sistem Turnamen Free Fire
// Matriks poin resmi + kalkulasi akumulasi klasemen
// ============================================================

export const PLACEMENT_POINT_MATRIX: Record<number, number> = {
  1: 12,
  2: 9,
  3: 8,
  4: 7,
  5: 6,
  6: 5,
  7: 4,
  8: 3,
  9: 2,
  10: 1,
  11: 0,
  12: 0,
}

export const KILL_POINT_PER_KILL = 1

/** Placement Point berdasarkan rank (rank di luar 1-12 = 0) */
export function placementPoint(rank: number): number {
  return PLACEMENT_POINT_MATRIX[rank] ?? 0
}

export interface RawTeamResult {
  rank: number
  teamName: string
  kills: number
}

export interface CalculatedResult extends RawTeamResult {
  placementPoint: number
  killPoint: number
  totalPoint: number
  /** ID baris dari database (ada pada data hasil fetch API) */
  id?: string
}

/** Hitung PP, KP, dan TP untuk satu tim (deterministik, bukan dari AI) */
export function calculateResult(r: RawTeamResult): CalculatedResult {
  const pp = placementPoint(r.rank)
  const kp = Math.max(0, Math.round(r.kills)) * KILL_POINT_PER_KILL
  return {
    ...r,
    placementPoint: pp,
    killPoint: kp,
    totalPoint: pp + kp,
  }
}

export interface StandingRow {
  position: number
  teamName: string
  matchesPlayed: number
  kills: number
  placementPoints: number
  killPoints: number
  totalPoints: number
  bestRank: number
  wins: number
}

export interface MatchWithResults {
  id: number
  matchNumber: number
  createdAt: string
  results: CalculatedResult[]
}

/**
 * Agregasi klasemen dari semua match.
 * Tiebreaker: TP desc -> Total Kill desc -> placement di Match 3 asc.
 */
export function computeStandings(matches: MatchWithResults[]): StandingRow[] {
  const map = new Map<
    string,
    {
      teamName: string
      matchesPlayed: number
      kills: number
      placementPoints: number
      killPoints: number
      totalPoints: number
      bestRank: number
      wins: number
    }
  >()

  for (const m of matches) {
    for (const r of m.results) {
      // Normalisasi nama tim: trim + rapikan spasi ganda (case-insensitive key)
      const displayName = r.teamName.trim().replace(/\s+/g, ' ')
      if (!displayName) continue
      const key = displayName.toLowerCase()

      let row = map.get(key)
      if (!row) {
        row = {
          teamName: displayName,
          matchesPlayed: 0,
          kills: 0,
          placementPoints: 0,
          killPoints: 0,
          totalPoints: 0,
          bestRank: 99,
          wins: 0,
        }
        map.set(key, row)
      }
      row.matchesPlayed += 1
      row.kills += r.kills
      row.placementPoints += r.placementPoint
      row.killPoints += r.killPoint
      row.totalPoints += r.totalPoint
      row.bestRank = Math.min(row.bestRank, r.rank)
      if (r.rank === 1) row.wins += 1
    }
  }

  // Placement tiap tim di Match 3, untuk memutus seri
  const third = new Map<string, number>()
  for (const r of matches.find((m) => m.matchNumber === 3)?.results ?? []) {
    third.set(r.teamName.trim().replace(/\s+/g, ' ').toLowerCase(), r.rank)
  }
  const thirdRank = (name: string) => third.get(name.toLowerCase()) ?? Infinity

  const rows = Array.from(map.values())
  rows.sort(
    (a, b) =>
      b.totalPoints - a.totalPoints ||
      b.kills - a.kills ||
      thirdRank(a.teamName) - thirdRank(b.teamName) ||
      a.teamName.localeCompare(b.teamName)
  )

  return rows.map((row, i) => ({ position: i + 1, ...row }))
}

export interface TrendInfo {
  /** Selisih posisi vs sebelum match terakhir; + = naik, - = turun, null = tim baru */
  delta: number | null
}

/**
 * Tren posisi per tim: bandingkan klasemen saat ini dengan klasemen
 * sebelum match terakhir diterbitkan (untuk kolom trend ▲▼).
 * Butuh minimal 2 match; selain itu kembalikan map kosong.
 */
export function computeTrend(
  current: StandingRow[],
  matches: MatchWithResults[]
): Map<string, TrendInfo> {
  const result = new Map<string, TrendInfo>()
  if (matches.length < 2 || current.length === 0) return result

  const prev = computeStandings(matches.slice(0, matches.length - 1))
  const prevPos = new Map(prev.map((r) => [r.teamName.toLowerCase(), r.position]))

  for (const row of current) {
    const before = prevPos.get(row.teamName.toLowerCase())
    result.set(row.teamName.toLowerCase(), {
      delta: before === undefined ? null : before - row.position,
    })
  }
  return result
}
