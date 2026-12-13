// ============================================================
// Pembuat teks "Bagikan ke WhatsApp" — SATU sumber untuk web
// (whatsapp-share.tsx) dan bot (klasemen & setelah match disimpan).
// Format sengaja memakai markdown gaya WhatsApp (*tebal*) dan
// TANPA tag HTML — Telegram mengonversinya di wrapper tersendiri.
// ============================================================

import type { StandingRow } from '@/lib/tournament'

/** Teks rekap juara 1-3 + total poin + link sesi (format WhatsApp) */
export function buildShareText(
  tournamentName: string,
  standings: StandingRow[],
  totalMatches: number,
  sessionUrl: string
): string {
  const medals = ['🥇', '🥈', '🥉']
  const lines: string[] = [`🏆 *${tournamentName.toUpperCase()}* — Rekap Hasil`, '']
  standings.slice(0, 3).forEach((row, i) => {
    lines.push(
      `${medals[i]} Juara ${i + 1}: *${row.teamName}* — ${row.totalPoints} poin (TK ${row.kills})`
    )
  })
  lines.push('')
  lines.push(`Total dihitung dari ${totalMatches} match (PP/K/TP).`)
  if (sessionUrl) lines.push(`Rekap lengkap: ${sessionUrl}`)
  return lines.join('\n')
}

/** Tautan share wa.me — teksnya dari buildShareText di atas */
export function buildWhatsAppUrl(text: string): string {
  return `https://wa.me/?text=${encodeURIComponent(text)}`
}

/** URL tombol "Bagikan ke WhatsApp" di Telegram (pendek, redirect server) */
export function buildShareRedirectUrl(baseUrl: string, tournamentId: string): string {
  return `${baseUrl.replace(/\/$/, '')}/api/share?t=${encodeURIComponent(tournamentId)}`
}
