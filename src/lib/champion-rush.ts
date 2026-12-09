// ============================================================
// CHAMPION RUSH — sistem juara opsional per seri (Tournament).
//
// Konfigurasi (kolom Tournament):
//   • rushPoint    : 0 = sistem BIASA (tanpa Champion Rush).
//                    10-500 = target poin (mis. 80/90).
//   • rushMaxMatch : 0 = UNLIMITED (main terus sampai ada Booyah).
//                    1-30 = batas total match seri (mis. 8).
//
// Aturan penentuan juara (sistem aktif):
//   1. BOOYAH — tim meraih Booyah (rank 1) pada sebuah match sementara
//      total poin kumulatifnya (termasuk match itu) mencapai target.
//      Termasuk kasus Booyah yang sekaligus membawa tim melewati target.
//      Tim pertama yang melakukannya otomatis menjadi JUARA.
//   2. POIN — bila batas match diisi dan tercapai tanpa juara BOOYAH,
//      juara = peringkat 1 klasemen pada match batas (tiebreaker
//      standar: TP → Kill → placement Match 3 → nama).
//   • Setelah juara ditetapkan, match berikutnya tidak mengubahnya.
//   • Tim dengan total poin ≥ target disebut "Champion Rush"
//      (kontender): menang bila meraih Booyah berikutnya.
//
// Fungsi murni (tanpa I/O) supaya mudah diuji dan dipakai bersama
// oleh API standings, halaman web, dan bot Telegram/WhatsApp.
// ============================================================

import { computeStandings, type MatchWithResults, type StandingRow } from '@/lib/tournament'

export interface RushConfig {
  /** 0 = sistem biasa; 10-500 = target poin Champion Rush */
  rushPoint: number
  /** 0 = unlimited; 1-30 = batas total match seri */
  rushMaxMatch: number
}

export interface RushChampion {
  teamName: string
  /** 'BOOYAH' = Booyah setelah/bareng target poin; 'POIN' = poin terbanyak di batas match */
  reason: 'BOOYAH' | 'POIN'
  /** Nomor match saat juara ditentukan */
  matchNumber: number
}

export interface RushContender {
  teamName: string
  totalPoints: number
}

export interface RushState {
  enabled: boolean
  /** Target poin (0 bila sistem biasa) */
  threshold: number
  /** Batas total match (0 = unlimited) */
  cap: number
  champion: RushChampion | null
  /** Tim yang sudah mencapai target tapi belum menjadi juara */
  contenders: RushContender[]
  matchesPlayed: number
}

/** Kunci pembanding nama tim — sama dengan normalisasi computeStandings */
export function teamKey(teamName: string): string {
  return teamName.trim().replace(/\s+/g, ' ').toLowerCase()
}

function clampInt(value: unknown, min: number, max: number): number | null {
  const n = Math.round(Number(value))
  if (!Number.isFinite(n)) return null
  return Math.min(max, Math.max(min, n))
}

/** Rapikan konfigurasi dari input admin/API.
 *  rushPoint tidak valid / ≤ 0 → 0 (sistem biasa);
 *  rushPoint valid → dijepit 10..500.
 *  rushMaxMatch tidak valid / ≤ 0 → 0 (unlimited); valid → 1..30. */
export function normalizeRushConfig(raw: { rushPoint?: unknown; rushMaxMatch?: unknown }): RushConfig {
  const pointRaw = clampInt(raw.rushPoint, 0, 500)
  const capRaw = clampInt(raw.rushMaxMatch, 0, 30)
  const rushPoint = pointRaw !== null && pointRaw >= 10 ? pointRaw : 0
  const rushMaxMatch = capRaw !== null && capRaw >= 1 ? capRaw : 0
  return { rushPoint, rushMaxMatch }
}

/** Hitung status Champion Rush sebuah seri dari daftar matchnya.
 *  `standings` boleh dilewatkan bila klasemen final sudah dihitung
 *  (menghindari hitung ulang); otherwise dihitung dari match. */
export function computeChampionRush(
  matches: MatchWithResults[],
  cfg: RushConfig,
  standings?: StandingRow[]
): RushState {
  const played = matches.length
  const threshold = cfg.rushPoint
  const cap = cfg.rushMaxMatch
  if (threshold < 10) {
    return { enabled: false, threshold: 0, cap: 0, champion: null, contenders: [], matchesPlayed: played }
  }

  // Urutan kronologis match (matchNumber unik per seri).
  const sorted = [...matches].sort((a, b) => a.matchNumber - b.matchNumber)

  const totals = new Map<string, number>()
  const addResult = (teamName: string, totalPoint: number) => {
    const key = teamKey(teamName)
    totals.set(key, (totals.get(key) ?? 0) + totalPoint)
  }

  let champion: RushChampion | null = null
  for (let i = 0; i < sorted.length; i++) {
    const m = sorted[i]
    for (const r of m.results) addResult(r.teamName, r.totalPoint)
    if (champion) continue // juara sudah mengunci — match berikutnya pameran

    // 1) Booyah tim yang totalnya sudah mencapai target (termasuk lewat match ini)
    const booyah = m.results.find((r) => r.rank === 1)
    if (booyah && (totals.get(teamKey(booyah.teamName)) ?? 0) >= threshold) {
      champion = { teamName: booyah.teamName.trim().replace(/\s+/g, ' '), reason: 'BOOYAH', matchNumber: m.matchNumber }
      continue
    }

    // 2) Batas match tercapai tanpa Booyah → juara poin terbanyak saat itu
    if (cap > 0 && i + 1 >= cap) {
      const atCap = computeStandings(sorted.slice(0, i + 1))
      if (atCap.length > 0) {
        champion = { teamName: atCap[0].teamName, reason: 'POIN', matchNumber: m.matchNumber }
      }
    }
  }

  const champKey = champion ? teamKey(champion.teamName) : null
  const finalRows = standings ?? computeStandings(sorted)
  const contenders = finalRows
    .filter((r) => r.totalPoints >= threshold && teamKey(r.teamName) !== champKey)
    .map((r) => ({ teamName: r.teamName, totalPoints: r.totalPoints }))

  return { enabled: true, threshold, cap, champion, contenders, matchesPlayed: played }
}

/** Baris status singkat untuk ditampilkan (web/bot) */
export function rushSummaryLine(state: RushState): string | null {
  if (!state.enabled) return null
  if (state.champion) {
    return state.champion.reason === 'BOOYAH'
      ? `🏆 JUARA: ${state.champion.teamName} — Booyah setelah Champion Rush (match ${state.champion.matchNumber})`
      : `🏆 JUARA: ${state.champion.teamName} — poin terbanyak di batas ${state.cap} match`
  }
  const capNote = state.cap > 0 ? ` · batas ${state.cap} match` : ' · unlimited match'
  return `⚡ Champion Rush: target ${state.threshold} poin${capNote}`
}
