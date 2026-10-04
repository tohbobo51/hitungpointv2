// ============================================================
// Pencocokan nama tim terhadap Daftar Tim Resmi (roster) seri.
// Tujuan: mencegah tim dari seri lain (mis. C2) ikut terhitung
// di seri yang dipilih (mis. C1).
// Pure TypeScript — aman dipakai di server & client.
// ============================================================

export type RosterStatus = 'ok' | 'similar' | 'unknown'

export interface RosterMatchResult {
  status: RosterStatus
  /** Nama resmi di roster (ada saat status ok/similar) */
  officialName?: string
  /** Skor kemiripan 0-1 */
  score: number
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

/**
 * Cocokkan satu nama tim ke roster resmi.
 * - 'ok'      : cocok (persis / typo ringan / ada kata kunci) → pakai ejaan resmi
 * - 'similar' : mirip tapi tidak yakin → sarankan koreksi, admin yang memutuskan
 * - 'unknown' : tidak ada di roster → kemungkinan tim dari seri lain
 */
export function matchRoster(teamName: string, roster: string[]): RosterMatchResult {
  const target = normalizeName(teamName)
  if (!target || roster.length === 0) {
    return { status: 'unknown', score: 0 }
  }

  let bestName = ''
  let bestScore = 0

  for (const official of roster) {
    const cand = normalizeName(official)
    if (!cand) continue

    let score: number
    if (cand === target) {
      return { status: 'ok', officialName: official, score: 1 }
    }

    // Satu nama memuat yang lain (mis. "TIM ALFA" vs "ALFA") → anggap sama
    const contained = target.includes(cand) || cand.includes(target)
    if (contained && Math.min(cand.length, target.length) >= 3) {
      // Skor tinggi tapi proporsional panjang agar pilih kandidat terbaik
      score = 0.9 + Math.min(cand.length, target.length) / (maxLen(cand, target) * 20)
      if (score > bestScore) {
        bestScore = score
        bestName = official
      }
      continue
    }

    score = similarity(target, cand)
    if (score > bestScore) {
      bestScore = score
      bestName = official
    }
  }

  if (bestScore >= AUTO_MATCH_THRESHOLD) {
    return { status: 'ok', officialName: bestName, score: bestScore }
  }
  if (bestScore >= SIMILAR_THRESHOLD) {
    return { status: 'similar', officialName: bestName, score: bestScore }
  }
  return { status: 'unknown', score: bestScore }
}

function maxLen(a: string, b: string): number {
  return Math.max(a.length, b.length)
}
