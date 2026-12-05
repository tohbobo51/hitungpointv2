// ============================================================
// Bot WhatsApp/Telegram — panitia kirim screenshot ke bot,
// bot membaca papan skor via AI dan langsung menyimpan match.
// ============================================================

import { and, asc, eq, isNull } from 'drizzle-orm'
import { GeminiError } from '@/lib/gemini'
import { parseRosterFromImages, parseScoreboard } from '@/lib/parse-service'
import { saveMatch, softDeleteMatch } from '@/lib/match-service'
import { computeStandings, placementPoint, type MatchWithResults } from '@/lib/tournament'
import { sanitizeTeamLabel, type RosterTeam } from '@/lib/roster'
import {
  botBindings,
  botPairings,
  botPending,
  ensureIdentity,
  lockEditableSession,
  matches,
  newId,
  normalizeTeam,
  results,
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
  '• `DAFTARTEAMRESMI` — lihat daftar tim resmi + pemainnya',
  '• `ADDDAFTARTEAM` — tambah/perbarui daftar tim resmi (manual atau gambar)',
  '• `KLASAMEN` — lihat klasemen sementara seri ini',
  '• `MATCH` — daftar match yang sudah tersimpan',
  '• `SIMPAN <nomor>` — proses screenshot yang sudah dikirim dengan nomor match tertentu',
  '• `HAPUS <nomor>` — hapus match salah simpan (bisa dipulihkan admin di website)',
  '• `STATUS` — lihat seri yang terhubung',
  '• `BATAL` — buang screenshot yang menunggu',
  '• `UNBIND` — putuskan hubungan chat ini',
  '• `BANTUAN` — tampilkan pesan ini',
  '',
  'Contoh ADDDAFTARTEAM manual (spasi di sekitar `=` bebas):',
  '`ADDDAFTARTEAM` lalu di baris berikutnya:',
  '`NamaTeam=Contoh, Rekan1, Rekan2`',
  '`NamaTeam2 = Contoh3`',
  '`NamaTeam3 Contoh4`',
  '',
  'Atau kirim GAMBAR daftar tim dengan caption `ADDDAFTARTEAM` — dibaca AI otomatis.',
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

async function loadRoster(tournamentId: string): Promise<RosterTeam[]> {
  const rosterRows = await sessionDb.select().from(teams).where(eq(teams.tournamentId, tournamentId))
  return rosterRows.map((t) => ({ name: t.name, players: t.players ?? [] }))
}

/** Teks perintah daftar tim: satu baris = satu tim */
function formatRosterList(prefix: string, roster: RosterTeam[]): string {
  if (roster.length === 0) return prefix + '\nBelum ada tim di daftar.'
  const lines = roster.map((t, i) => {
    const players = t.players ?? []
    return players.length > 0 ? `${i + 1}. *${t.name}* — ${players.join(', ')}` : `${i + 1}. *${t.name}*`
  })
  return [prefix, '', ...lines].join('\n')
}

/**
 * Baca daftar tim dari teks bot. Format per baris (semuanya setara):
 *   NamaTeam=Pemain1, Pemain2     (spasi di sekitar "=" bebas)
 *   NamaTeam: Pemain1
 *   NamaTeam Pemain1              (2 kata: kata pertama tim, sisanya pemain)
 *   NamaTeam                      (hanya nama tim, tanpa pemain)
 */
function parseBotRosterText(content: string): RosterTeam[] {
  const entries: Array<{ name: string; players: string[] }> = []
  for (const rawLine of content.split('\n')) {
    const line = sanitizeTeamLabel(rawLine)
    if (!line) continue
    const sepIdx = line.search(/[=:]/)
    if (sepIdx !== -1) {
      const name = line.slice(0, sepIdx).trim()
      const players = line
        .slice(sepIdx + 1)
        .split(/[,;|]/)
        .map((p) => p.trim())
        .filter(Boolean)
      if (name) entries.push({ name, players })
      continue
    }
    const tokens = line.split(' ').filter(Boolean)
    if (tokens.length === 2) {
      // "NamaTeam Contoh" — kata pertama nama tim, kata kedua pemain
      entries.push({ name: tokens[0], players: [tokens[1]] })
    } else {
      entries.push({ name: line, players: [] })
    }
  }
  // Dedupe per nama tim + gabungkan pemainnya
  const map = new Map<string, { name: string; players: string[] }>()
  for (const e of entries) {
    const key = normalizeTeam(e.name)
    const existing = map.get(key)
    if (!existing) {
      map.set(key, { name: e.name, players: e.players })
      continue
    }
    const merged = new Set([...(existing.players ?? []), ...e.players])
    existing.players = Array.from(merged).slice(0, 8)
  }
  return Array.from(map.values()).slice(0, 50)
}

/** Tambah/perbarui daftar tim resmi satu seri (dipakai perintah ADDDAFTARTEAM) */
async function upsertRoster(tournamentId: string, input: RosterTeam[]): Promise<void> {
  await sessionDb.transaction(async (tx) => {
    await lockEditableSession(tx, tournamentId)
    const previous = await tx.select().from(teams).where(eq(teams.tournamentId, tournamentId))
    const byName = new Map(previous.map((t) => [normalizeTeam(t.name), t]))
    for (const team of input) {
      const key = normalizeTeam(team.name)
      const existing = byName.get(key)
      if (existing) {
        const players = (team.players ?? []).length > 0 ? team.players ?? [] : existing.players ?? []
        await tx.update(teams).set({ name: team.name, players }).where(eq(teams.id, existing.id))
      } else {
        const timId = await ensureIdentity(tx, team.name)
        await tx.insert(teams).values({
          id: newId(),
          tournamentId,
          name: team.name,
          players: team.players ?? [],
          timId,
        })
      }
    }
  })
}

const ADD_ROSTER_HINT = [
  '📋 Cara menambah Daftar Tim Resmi:',
  '1. Ketik `ADDDAFTARTEAM` lalu tulis daftarnya di baris berikutnya:',
  '   NamaTeam=Contoh, Rekan1, Rekan2',
  '   NamaTeam2 = Contoh3',
  '   NamaTeam3 Contoh4',
  '   NamaTeam4',
  '2. Atau kirim GAMBAR daftar tim dengan caption `ADDDAFTARTEAM` — dibaca AI otomatis.',
  '',
  'Tim yang sudah ada di daftar tidak dihapus, hanya ditambah/diperbarui.',
].join('\n')

async function addRosterReply(tournamentId: string, added: number, content: string): Promise<string> {
  const name = await getTournamentName(tournamentId)
  const roster = await loadRoster(tournamentId)
  return [
    `✅ ${added} tim ditambahkan/diperbarui ke Daftar Tim Resmi *${name}*.`,
    content,
    '',
    formatRosterList(`📋 Total ${roster.length} tim:`, roster),
  ].join('\n')
}

async function handleAddRosterText(tournamentId: string, content: string): Promise<string> {
  if (!content.trim()) return ADD_ROSTER_HINT
  const parsed = parseBotRosterText(content)
  if (parsed.length === 0) return ADD_ROSTER_HINT
  await upsertRoster(tournamentId, parsed)
  return addRosterReply(tournamentId, parsed.length, '')
}

async function handleAddRosterImage(tournamentId: string, imageDataUrl: string): Promise<string> {
  try {
    const parsed = await parseRosterFromImages([imageDataUrl])
    await upsertRoster(tournamentId, parsed)
    return addRosterReply(tournamentId, parsed.length, '(dibaca dari gambar oleh AI)')
  } catch (error) {
    if (error instanceof GeminiError) return `⚠️ ${error.message}`
    if (error instanceof SessionError) return `⚠️ ${error.message}`
    if (error instanceof Error) return `⚠️ ${error.message}`
    console.error('Bot ADDDAFTARTEAM image error:', error)
    return '⚠️ Gagal membaca daftar tim dari gambar. Coba lagi atau ketik manual.'
  }
}

/** Teks perintah DAFTARTEAMRESMI: daftar tim resmi + pemainnya */
async function rosterText(tournamentId: string): Promise<string> {
  const roster = await loadRoster(tournamentId)
  const name = await getTournamentName(tournamentId)
  if (roster.length === 0) {
    return `📋 Belum ada Daftar Tim Resmi di *${name}*.\n\n` + ADD_ROSTER_HINT
  }
  return formatRosterList(`📋 *Daftar Tim Resmi* — ${name} (${roster.length} tim):`, roster)
}

/** Teks perintah KLASAMEN: klasemen sementara dari match tersimpan */
async function standingsText(tournamentId: string): Promise<string> {
  const rows = await sessionDb
    .select({
      matchId: results.matchId,
      matchNumber: matches.matchNumber,
      rank: results.rank,
      teamName: results.teamName,
      kills: results.kills,
      placementPoint: results.placementPoint,
      killPoint: results.killPoint,
      totalPoint: results.totalPoint,
    })
    .from(results)
    .innerJoin(matches, eq(results.matchId, matches.id))
    .where(and(eq(matches.tournamentId, tournamentId), isNull(matches.deletedAt)))
    .orderBy(asc(matches.matchNumber), asc(results.rank))

  if (rows.length === 0) {
    return '🏆 Belum ada match tersimpan di seri ini. Kirim screenshot papan skor untuk mulai.'
  }
  const grouped = new Map<number, MatchWithResults>()
  for (const r of rows) {
    let m = grouped.get(r.matchId)
    if (!m) {
      m = { id: r.matchId, matchNumber: r.matchNumber, createdAt: '', results: [] }
      grouped.set(r.matchId, m)
    }
    m.results.push({
      rank: r.rank,
      teamName: r.teamName,
      kills: r.kills,
      placementPoint: r.placementPoint,
      killPoint: r.killPoint,
      totalPoint: r.totalPoint,
    })
  }
  const standings = computeStandings(Array.from(grouped.values()))
  const name = await getTournamentName(tournamentId)
  const lines = standings.slice(0, 12).map((s) => {
    const delta = s.matchesPlayed > 0 ? `${s.placementPoints} PP · ${s.kills} K` : ''
    return `${s.position}. *${s.teamName}* — ${s.totalPoints} TP${delta ? ` (${delta})` : ''}`
  })
  return [
    `🏆 *Klasemen ${name}* — ${grouped.size} match`,
    '',
    ...lines,
  ].join('\n')
}

/** Teks perintah MATCH: daftar match yang sudah tersimpan */
async function matchListText(tournamentId: string): Promise<string> {
  const rows = await sessionDb
    .select({ matchNumber: matches.matchNumber, rank: results.rank, teamName: results.teamName })
    .from(matches)
    .leftJoin(results, eq(results.matchId, matches.id))
    .where(and(eq(matches.tournamentId, tournamentId), isNull(matches.deletedAt)))
    .orderBy(asc(matches.matchNumber), asc(results.rank))

  const byMatch = new Map<number, string[]>()
  for (const row of rows) {
    const list = byMatch.get(row.matchNumber) ?? []
    if (row.teamName) list.push(`${row.rank}. ${row.teamName}`)
    byMatch.set(row.matchNumber, list)
  }
  if (byMatch.size === 0) {
    return '📄 Belum ada match tersimpan. Kirim screenshot papan skor untuk menyimpan match.'
  }
  const name = await getTournamentName(tournamentId)
  const lines = Array.from(byMatch.entries()).map(([num, teams_]) => [
    `*Match ${num}* (${teams_.length} tim):`,
    ...(teams_.length > 0 ? teams_.slice(0, 12) : ['  (kosong)']),
  ])
  return [`📄 *Match tersimpan di ${name}*`, '', ...lines.flat()].join('\n')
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
    const roster = await loadRoster(tournamentId)
    const parsed = await parseScoreboard(images, { roster })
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
    // placementPoint dihitung server memakai matriks resmi yang sama dengan website
    return formatSummary(matchNumber, tournamentName, parsed.results, placementPoint, parsed.unknownCount, out.duplicateOf)
  } catch (error) {
    if (error instanceof SessionError) return `⚠️ ${error.message}`
    if (error instanceof GeminiError) return `⚠️ ${error.message}`
    console.error('Bot processAndSave error:', error)
    return '⚠️ Gagal memproses screenshot. Coba lagi beberapa saat.'
  }
}

/** Pesan teks dari panitia: perintah BIND/STATUS/UNBIND/SIMPAN/BATAL/DAFTARTEAMRESMI/... */
export async function handleBotText(provider: BotProvider, chatId: string, text: string): Promise<string> {
  const trimmed = text.trim()
  if (!trimmed) return HELP_TEXT
  const upper = trimmed.toUpperCase()

  if (/^\/?(BANTUAN|HELP|MENU|START)$/.test(upper)) return HELP_TEXT
  if (/^\/?(BIND|PAIR)\b/.test(upper)) return bindChat(provider, chatId, trimmed)

  const binding = await getBinding(provider, chatId)
  if (!binding) {
    return '❌ Chat ini belum terhubung ke seri mana pun.\n\n' + HELP_TEXT
  }

  if (/^\/?STATUS$/.test(upper)) {
    const name = await getTournamentName(binding.tournamentId)
    return `ℹ️ Chat terhubung ke seri *${name}*. Kirim screenshot untuk menyimpan match.`
  }
  if (/^\/?(ADDDAFTARTEAM|ADDTEAM|TAMBAHDAFTARTEAM)\b/.test(upper)) {
    const content = trimmed.replace(/^\/?\S+\s*/, '')
    return handleAddRosterText(binding.tournamentId, content)
  }
  if (/^\/?(DAFTARTEAMRESMI|DAFTAR|TEAMRESMI|ROSTER)$/.test(upper)) {
    return rosterText(binding.tournamentId)
  }
  if (/^\/?(KLASAMEN|SKOR|STANDINGS|PUNTING)$/.test(upper)) {
    return standingsText(binding.tournamentId)
  }
  if (/^\/?(MATCH|MATCHES|RIWAYAT)$/.test(upper)) {
    return matchListText(binding.tournamentId)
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
  if (/^\/?(HAPUS|DELETE)\b/.test(upper)) {
    const num = parseMatchNumber(trimmed)
    if (num === null) return 'Kirim: `HAPUS <nomor match>` — contoh `HAPUS 3`. Match yang dihapus bisa dipulihkan admin di website.'
    try {
      await softDeleteMatch(binding.tournamentId, num, `bot:${provider}`)
      return `🗑️ Match ${num} dihapus dari seri. Data masih bisa dipulihkan admin lewat website (menu Admin → Match Terhapus).`
    } catch (error) {
      if (error instanceof SessionError) return `⚠️ ${error.message}`
      console.error('Bot HAPUS error:', error)
      return '⚠️ Gagal menghapus match. Coba lagi.'
    }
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
  // Caption ADDDAFTARTEAM = gambar daftar tim, bukan papan skor
  const cap = (caption ?? '').trim()
  if (/^\/?(ADDDAFTARTEAM|ADDTEAM|TAMBAHDAFTARTEAM)\b/i.test(cap)) {
    return handleAddRosterImage(binding.tournamentId, imageDataUrl)
  }
  const num = cap ? parseMatchNumber(cap) : null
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
