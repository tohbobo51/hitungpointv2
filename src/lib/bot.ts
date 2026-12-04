// ============================================================
// Bot WhatsApp/Telegram — panitia kirim screenshot ke bot,
// bot membaca papan skor via AI dan langsung menyimpan match.
// ============================================================

import { and, eq } from 'drizzle-orm'
import { GeminiError } from '@/lib/gemini'
import { parseScoreboard } from '@/lib/parse-service'
import { saveMatch } from '@/lib/match-service'
import type { RosterAlias, RosterTeam } from '@/lib/roster'
import {
  aliases as aliasesTable,
  botBindings,
  botPairings,
  botPending,
  matches,
  newId,
  sessionDb,
  SessionError,
  teams,
  tournaments,
} from '@/lib/session-db'

export type BotProvider = 'telegram' | 'whatsapp'

const PENDING_TTL_MS = 15 * 60 * 1000

export function botProviderConfigured(provider: BotProvider): boolean {
  if (provider === 'telegram') return Boolean(process.env.TELEGRAM_BOT_TOKEN)
  return Boolean(process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID)
}

/** Kirim pesan teks ke chat (Telegram / WhatsApp Cloud API) */
export async function sendBotMessage(provider: BotProvider, chatId: string, text: string): Promise<void> {
  if (provider === 'telegram') {
    const token = process.env.TELEGRAM_BOT_TOKEN
    if (!token) return
    await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text: text.slice(0, 4000) }),
    })
    return
  }
  const token = process.env.WHATSAPP_TOKEN
  const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID
  if (!token || !phoneId) return
  const version = process.env.WHATSAPP_API_VERSION || 'v21.0'
  await fetch(`https://graph.facebook.com/${version}/${phoneId}/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      to: chatId,
      type: 'text',
      text: { body: text.slice(0, 4000) },
    }),
  })
}

/** Unduh file gambar dari Telegram menjadi data URL */
export async function downloadTelegramFile(fileId: string): Promise<string> {
  const token = process.env.TELEGRAM_BOT_TOKEN
  if (!token) throw new Error('TELEGRAM_BOT_TOKEN belum diisi.')
  const info = await fetch(`https://api.telegram.org/bot${token}/getFile?file_id=${encodeURIComponent(fileId)}`)
    .then((r) => r.json())
  const path: string | undefined = info?.result?.file_path
  if (!path) throw new Error('Gagal mengambil file dari Telegram.')
  const res = await fetch(`https://api.telegram.org/file/bot${token}/${path}`)
  const mime = path.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg'
  const buf = Buffer.from(await res.arrayBuffer())
  return `data:${mime};base64,${buf.toString('base64')}`
}

/** Unduh media WhatsApp Cloud API menjadi data URL */
export async function downloadWhatsAppMedia(mediaId: string): Promise<string> {
  const token = process.env.WHATSAPP_TOKEN
  if (!token) throw new Error('WHATSAPP_TOKEN belum diisi.')
  const version = process.env.WHATSAPP_API_VERSION || 'v21.0'
  const info = await fetch(`https://graph.facebook.com/${version}/${mediaId}`, {
    headers: { Authorization: `Bearer ${token}` },
  }).then((r) => r.json())
  if (!info?.url) throw new Error('Gagal mengambil media WhatsApp.')
  const res = await fetch(info.url, { headers: { Authorization: `Bearer ${token}` } })
  const buf = Buffer.from(await res.arrayBuffer())
  return `data:${info.mime_type || 'image/jpeg'};base64,${buf.toString('base64')}`
}

async function getBinding(provider: BotProvider, chatId: string) {
  const [row] = await sessionDb
    .select()
    .from(botBindings)
    .where(and(eq(botBindings.provider, provider), eq(botBindings.chatId, chatId)))
  return row ?? null
}

async function getTournamentName(tournamentId: string): Promise<string> {
  const [row] = await sessionDb.select({ name: tournaments.name }).from(tournaments).where(eq(tournaments.id, tournamentId))
  return row?.name ?? 'seri ini'
}

async function nextMatchNumber(tournamentId: string): Promise<number> {
  const rows = await sessionDb
    .select({ matchNumber: matches.matchNumber })
    .from(matches)
    .where(and(eq(matches.tournamentId, tournamentId)))
  const max = rows.reduce((acc, r) => Math.max(acc, r.matchNumber), 0)
  return max + 1
}

function parseMatchNumber(text: string): number | null {
  const match = text.match(/\d{1,2}/)
  if (!match) return null
  const num = Math.round(Number(match[0]))
  return num >= 1 && num <= 50 ? num : null
}

const HELP_TEXT = [
  '🤖 *Cara pakai bot skor:*',
  '1. Admin membuat KODE PAIRING di panel admin (menu Admin).',
  '2. Kirim pesan: `BIND <KODE>` untuk menghubungkan chat ini ke sebuah seri.',
  '3. Kirim screenshot papan skor (1-2 gambar). Match langsung tersimpan otomatis.',
  '',
  'Perintah lain:',
  '• `SIMPAN <nomor>` — proses screenshot yang sudah dikirim dengan nomor match tertentu',
  '• `STATUS` — lihat seri yang terhubung',
  '• `BATAL` — buang screenshot yang menunggu',
  '• `UNBIND` — putuskan hubungan chat ini',
].join('\n')

async function bindChat(provider: BotProvider, chatId: string, text: string): Promise<string> {
  const code = text.replace(/^\/?(BIND)\b/i, '').trim().toUpperCase()
  if (!code) return 'Kirim: `BIND <KODE>` — kode pairing dibuat admin di panel Admin.'
  const [pairing] = await sessionDb.select().from(botPairings).where(eq(botPairings.code, code))
  if (!pairing || pairing.usedAt || pairing.expiresAt.getTime() < Date.now()) {
    return '❌ Kode tidak valid atau sudah kedaluwarsa. Minta kode baru dari admin.'
  }
  await sessionDb
    .insert(botBindings)
    .values({ id: newId(), provider, chatId, tournamentId: pairing.tournamentId })
    .onConflictDoUpdate({
      target: [botBindings.provider, botBindings.chatId],
      set: { tournamentId: pairing.tournamentId },
    })
  await sessionDb.update(botPairings).set({ usedAt: new Date() }).where(eq(botPairings.id, pairing.id))
  await sessionDb.delete(botPending).where(and(eq(botPending.provider, provider), eq(botPending.chatId, chatId)))
  const name = await getTournamentName(pairing.tournamentId)
  return `✅ Chat terhubung ke seri *${name}*. Kirim screenshot papan skor (1-2 gambar) dan match akan tersimpan otomatis.`
}

async function clearPending(provider: BotProvider, chatId: string): Promise<void> {
  await sessionDb.delete(botPending).where(and(eq(botPending.provider, provider), eq(botPending.chatId, chatId)))
}

async function appendPending(provider: BotProvider, chatId: string, images: string[]): Promise<void> {
  const [existing] = await sessionDb
    .select()
    .from(botPending)
    .where(and(eq(botPending.provider, provider), eq(botPending.chatId, chatId)))
  const fresh = existing && Date.now() - existing.updatedAt.getTime() <= PENDING_TTL_MS
  const merged = fresh ? [...(existing?.images ?? []), ...images].slice(0, 2) : images
  if (existing) {
    await sessionDb
      .update(botPending)
      .set({ images: merged, updatedAt: new Date() })
      .where(eq(botPending.id, existing.id))
  } else {
    await sessionDb.insert(botPending).values({
      id: newId(),
      provider,
      chatId,
      images: merged,
      updatedAt: new Date(),
    })
  }
}

async function loadRosterAndAliases(tournamentId: string): Promise<{ roster: RosterTeam[]; aliasList: RosterAlias[] }> {
  const rosterRows = await sessionDb.select().from(teams).where(eq(teams.tournamentId, tournamentId))
  const aliasRows = await sessionDb.select().from(aliasesTable).where(eq(aliasesTable.tournamentId, tournamentId))
  return {
    roster: rosterRows.map((t) => ({ name: t.name, players: t.players ?? [] })),
    aliasList: aliasRows.map((a) => ({ alias: a.alias, officialName: a.officialName })),
  }
}

function formatSummary(
  matchNumber: number,
  tournamentName: string,
  results: Array<{ rank: number; teamName: string; kills: number }>,
  placementPointOf: (rank: number) => number,
  unknownCount: number,
  duplicateOf: number | null
): string {
  const lines = results.slice(0, 12).map((r) => {
    const tp = r.kills + placementPointOf(r.rank)
    return `${r.rank}. ${r.teamName} — ${r.kills} kill (TP ${tp})`
  })
  const warnings: string[] = []
  if (unknownCount > 0) warnings.push(`⚠️ ${unknownCount} tim di luar daftar resmi — periksa di website.`)
  if (duplicateOf !== null) warnings.push(`ℹ️ Hasil identik dengan Match ${duplicateOf} (disimpan dengan konfirmasi otomatis tidak dilakukan — cek website).`)
  return [
    `✅ *Match ${matchNumber} tersimpan* di seri ${tournamentName}`,
    '',
    ...lines,
    ...(warnings.length > 0 ? ['', ...warnings] : []),
  ].join('\n')
}

async function processAndSave(
  provider: BotProvider,
  chatId: string,
  tournamentId: string,
  images: string[],
  matchNumberHint: number | null
): Promise<string> {
  const tournamentName = await getTournamentName(tournamentId)
  if (images.length === 0) {
    return 'Tidak ada screenshot untuk diproses. Kirim dulu gambarnya.'
  }
  try {
    const { roster, aliasList } = await loadRosterAndAliases(tournamentId)
    const parsed = await parseScoreboard(images, { roster, aliases: aliasList })
    if (parsed.results.length === 0) {
      return '⚠️ AI tidak berhasil membaca papan skor. Kirim gambar yang lebih jelas.'
    }
    const matchNumber = matchNumberHint ?? (await nextMatchNumber(tournamentId))
    const out = await saveMatch({
      tournamentId,
      matchNumber,
      results: parsed.results.map((r) => ({
        rank: r.rank,
        teamName: r.teamName,
        kills: r.kills,
        playerKills: r.players.length > 0 ? r.players : null,
      })),
      actor: `bot:${provider}`,
    })
    // placementPoint dihitung server: 12,9,8,... — tiru matriks resmi
    const matrix = [12, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0, 0]
    const pp = (rank: number) => matrix[rank - 1] ?? 0
    return formatSummary(matchNumber, tournamentName, parsed.results, pp, parsed.unknownCount, out.duplicateOf)
  } catch (error) {
    if (error instanceof SessionError) return `⚠️ ${error.message}`
    if (error instanceof GeminiError) return `⚠️ ${error.message}`
    console.error('Bot processAndSave error:', error)
    return '⚠️ Gagal memproses screenshot. Coba lagi beberapa saat.'
  }
}

/** Pesan teks dari panitia: perintah BIND/STATUS/UNBIND/SIMPAN/BATAL */
export async function handleBotText(provider: BotProvider, chatId: string, text: string): Promise<string> {
  const trimmed = text.trim()
  if (!trimmed) return HELP_TEXT
  const upper = trimmed.toUpperCase()

  if (/^\/?(BIND|PAIR)\b/.test(upper)) return bindChat(provider, chatId, trimmed)

  const binding = await getBinding(provider, chatId)
  if (!binding) {
    return '❌ Chat ini belum terhubung ke seri mana pun.\n\n' + HELP_TEXT
  }

  if (/^\/?STATUS$/.test(upper)) {
    const name = await getTournamentName(binding.tournamentId)
    return `ℹ️ Chat terhubung ke seri *${name}*. Kirim screenshot untuk menyimpan match.`
  }
  if (/^\/?UNBIND$/.test(upper)) {
    await sessionDb.delete(botBindings).where(and(eq(botBindings.provider, provider), eq(botBindings.chatId, chatId)))
    await clearPending(provider, chatId)
    return '✅ Chat diputus dari seri. Gunakan `BIND <KODE>` untuk menghubungkan lagi.'
  }
  if (/^\/?BATAL$/.test(upper)) {
    await clearPending(provider, chatId)
    return '🗑️ Screenshot yang menunggu dibuang.'
  }
  if (/^\/?(SIMPAN|SAVE)\b/.test(upper)) {
    const [pending] = await sessionDb
      .select()
      .from(botPending)
      .where(and(eq(botPending.provider, provider), eq(botPending.chatId, chatId)))
    const fresh = pending && Date.now() - pending.updatedAt.getTime() <= PENDING_TTL_MS
    const images = fresh ? pending?.images ?? [] : []
    const num = parseMatchNumber(trimmed)
    await clearPending(provider, chatId)
    return processAndSave(provider, chatId, binding.tournamentId, images, num)
  }
  return HELP_TEXT
}

/** Screenshot dari panitia: buffer 2 gambar, otomatis proses bila lengkap / caption nomor */
export async function handleBotPhoto(
  provider: BotProvider,
  chatId: string,
  imageDataUrl: string,
  caption?: string
): Promise<string> {
  const binding = await getBinding(provider, chatId)
  if (!binding) {
    return '❌ Chat ini belum terhubung ke seri mana pun.\n\n' + HELP_TEXT
  }
  const num = caption ? parseMatchNumber(caption) : null
  await appendPending(provider, chatId, [imageDataUrl])
  const [pending] = await sessionDb
    .select()
    .from(botPending)
    .where(and(eq(botPending.provider, provider), eq(botPending.chatId, chatId)))
  const images = pending?.images ?? [imageDataUrl]

  if (num !== null || images.length >= 2) {
    await clearPending(provider, chatId)
    return processAndSave(provider, chatId, binding.tournamentId, images, num)
  }
  return [
    '📸 Gambar 1 diterima.',
    'Kirim gambar ke-2 untuk diproses otomatis, atau balas `SIMPAN <nomor match>` untuk memproses dengan 1 gambar ini.',
  ].join('\n')
}
