// ============================================================
// Bot WhatsApp/Telegram — panitia kirim screenshot ke bot.
// TAHAP 1 (bot Telegram):
//   • Screenshot TIDAK langsung tersimpan — dibaca AI, disimpan
//     sebagai DRAF, lalu admin konfirmasi lewat tombol:
//     [✅ Simpan] [❌ Batal] [🔢 Ganti nomor] [✏️ Edit di web].
//   • Perintah yang mengubah data hanya untuk ADMIN (BIND, UNBIND,
//     HAPUS, SIMPAN, BATAL, ADDDAFTARTEAM, screenshot hasil, tombol).
//   • Menu utama dengan tombol, callback aman (anti dobel-klik,
//     callback_data pendek, tombol lama ditolak).
//   • Tombol "📤 Bagikan ke WhatsApp" di klasemen & setelah simpan.
// Logika inti tetap satu tempat di sini; Telegram & WhatsApp Cloud
// hanya membungkus hasilnya (teks HTML vs teks biasa).
// ============================================================

import { and, asc, eq, isNull } from 'drizzle-orm'
import { GeminiError } from '@/lib/gemini'
import { parseRosterFromImages, parseScoreboard } from '@/lib/parse-service'
import { saveMatch, softDeleteMatch } from '@/lib/match-service'
import { computeStandings, placementPoint, type MatchWithResults } from '@/lib/tournament'
import { sanitizeTeamLabel, type RosterTeam } from '@/lib/roster'
import { buildShareRedirectUrl } from '@/lib/share-text'
import type { TgKeyboard } from '@/lib/telegram'
import {
  botBindings,
  botDrafts,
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
  type DraftResultRow,
} from '@/lib/session-db'

export type BotProvider = 'telegram' | 'whatsapp'
/** Tombol bot — data saja; cara mengirimnya beda per provider */
export type BotButton = { text: string; callback?: string; url?: string; webApp?: string }
export type BotKeyboard = TgKeyboard

export interface BotContext {
  provider: BotProvider
  chatId: string
  /** ID pengirim (Telegram from.id / nomor WhatsApp) — untuk cek admin */
  senderId?: string
  /** Chat pribadi (1:1) atau grup */
  isPrivate: boolean
  /** SUDAH diperiksa oleh route (env TELEGRAM_ADMIN_IDS / admin grup / anonim) */
  isAdmin: boolean
  /** URL dasar web, mis. https://hitungpointv2.vercel.app */
  baseUrl: string
}

export interface BotReply {
  text: string
  /** undefined = hapus tombol pesan; ada = ganti tombol pesan */
  keyboard?: BotKeyboard
  /** Pesan singkat untuk answerCallbackQuery (toast) */
  toast?: string
  showAlert?: boolean
  /** ID draf baru — dipakai route untuk menyimpan messageId tombol */
  draftId?: string
  /** true = jangan edit pesan (mis. callback tidak dikenal) */
  skipEdit?: boolean
}

export const DRAFT_TTL_MS = 15 * 60 * 1000

export function botProviderConfigured(provider: BotProvider): boolean {
  if (provider === 'telegram') return Boolean(process.env.TELEGRAM_BOT_TOKEN)
  return Boolean(process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID)
}

/** Kirim pesan teks polos ke WhatsApp Cloud API (tanpa tag HTML) */
export async function sendBotMessage(provider: BotProvider, chatId: string, text: string): Promise<void> {
  if (provider !== 'whatsapp') return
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

// ============================================================
// Perintah: terima /bind@NamaBot KODE dan /klasamen (ejaan bebas)
// ============================================================

export interface ParsedCommand {
  name: string
  args: string
}

/**
 * Ambil nama perintah + argumen dari teks.
 * Mendukung: `/bind@NamaBot KODE`, `/klasamen`, `BIND KODE`, `KLASAMEN`.
 */
export function parseCommand(text: string): ParsedCommand | null {
  const trimmed = String(text ?? '').trim()
  if (!trimmed) return null
  const body = trimmed.startsWith('/') ? trimmed.slice(1) : trimmed
  const sp = body.search(/\s/)
  const word = sp === -1 ? body : body.slice(0, sp)
  const args = sp === -1 ? '' : body.slice(sp + 1).trim()
  const at = word.indexOf('@')
  const name = (at === -1 ? word : word.slice(0, at)).toUpperCase()
  if (!name) return null
  return { name, args }
}

// ============================================================
// Data pendukung
// ============================================================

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
    .where(and(eq(matches.tournamentId, tournamentId), isNull(matches.deletedAt)))
  const max = rows.reduce((acc, r) => Math.max(acc, r.matchNumber), 0)
  return max + 1
}

/** Nomor match yang SUDAH terisi (belum dihapus) di satu seri */
async function occupiedMatchNumbers(tournamentId: string): Promise<Set<number>> {
  const rows = await sessionDb
    .select({ matchNumber: matches.matchNumber })
    .from(matches)
    .where(and(eq(matches.tournamentId, tournamentId), isNull(matches.deletedAt)))
  return new Set(rows.map((r) => r.matchNumber))
}

function parseMatchNumber(text: string): number | null {
  const match = text.match(/\d{1,2}/)
  if (!match) return null
  const num = Math.round(Number(match[0]))
  return num >= 1 && num <= 50 ? num : null
}

// ============================================================
// Teks bantuan & menu
// ============================================================

const HELP_TEXT = [
  '🤖 *Cara pakai bot skor:*',
  '1. Admin membuat KODE PAIRING di panel admin web.',
  '2. Ketik `/BIND <KODE>` untuk menghubungkan chat ini ke sebuah seri.',
  '3. Admin kirim screenshot papan skor (1-2 gambar) → bot membaca AI →',
  '    admin tekan *✅ Simpan* untuk memasukkan ke klasemen.',
  '',
  '*Menu:* ketik /menu — klasemen, match, daftar tim, hapus match.',
  '',
  'Perintah lain:',
  '• `/KLASAMEN` (atau `/klasemen`) — klasemen sementara seri ini',
  '• `/MATCH` — daftar match yang sudah tersimpan',
  '• `/DAFTARTIM` — daftar tim resmi + pemainnya',
  '• `/STATUS` — seri yang terhubung',
  '• `/ID` — tampilkan ID Telegram kamu (untuk TELEGRAM_ADMIN_IDS)',
  '',
  'Khusus admin:',
  '• `ADDDAFTARTEAM` — tambah/perbarui daftar tim resmi (teks/gambar)',
  '• `/SIMPAN <nomor>` — simpan draf terakhir dengan nomor tertentu',
  '• `/HAPUS <nomor>` — hapus match salah simpan (bisa dipulihkan di web)',
  '• `/UNBIND` — putuskan hubungan chat ini',
  '',
  'Contoh ADDDAFTARTEAM manual (spasi di sekitar `=` bebas):',
  '`ADDDAFTARTEAM` lalu di baris berikutnya:',
  '`NamaTeam=Contoh, Rekan1, Rekan2`',
  '`NamaTeam2 = Contoh3`',
  '`NamaTeam3 Contoh4`',
  '',
  'Atau kirim GAMBAR daftar tim dengan caption `ADDDAFTARTEAM` — dibaca AI otomatis.',
].join('\n')

const MENU_TEXT = '🏆 *Menu utama* — pilih di bawah 👇\nPerintah ketik juga tetap berfungsi (mis. /klasamen).'

const ADMIN_ONLY_TEXT = [
  '⛔ Perintah ini hanya untuk *admin*.',
  '• Di grup: kamu harus admin grup, ATAU ID Telegram-mu ada di env `TELEGRAM_ADMIN_IDS`.',
  '• Di chat pribadi: ID-mu harus ada di env `TELEGRAM_ADMIN_IDS` (isi lewat Vercel).',
  '• Ketik /id untuk melihat ID Telegram kamu.',
].join('\n')

function menuKeyboard(): BotKeyboard {
  return [
    [
      { text: '🏆 Klasemen', callback: 'm:klasemen' },
      { text: '📄 Match', callback: 'm:match' },
    ],
    [
      { text: '📋 Daftar Tim', callback: 'm:tim' },
      { text: 'ℹ️ Status', callback: 'm:status' },
    ],
    [
      { text: '🗑️ Hapus Match', callback: 'm:hapus' },
      { text: '❓ Bantuan', callback: 'm:bantuan' },
    ],
  ]
}

function shareRow(baseUrl: string, tournamentId: string): BotButton[] {
  return [{ text: '📤 Bagikan ke WhatsApp', url: buildShareRedirectUrl(baseUrl, tournamentId) }]
}

// ============================================================
// BIND / UNBIND
// ============================================================

async function bindChat(provider: BotProvider, chatId: string, args: string): Promise<string> {
  const code = args.trim().toUpperCase()
  if (!code) return 'Kirim: `/BIND <KODE>` — kode pairing dibuat admin di panel Admin web.'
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
  await clearPending(provider, chatId)
  const name = await getTournamentName(pairing.tournamentId)
  return `✅ Chat terhubung ke seri *${name}*.\nAdmin kirim screenshot papan skor (1-2 gambar) → bot baca AI → tekan *✅ Simpan* untuk memasukkan ke klasemen.`
}

// ============================================================
// Pending screenshot (buffer gambar ke-2)
// ============================================================

const PENDING_TTL_MS = DRAFT_TTL_MS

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

// ============================================================
// Daftar tim resmi (ADDDAFTARTEAM) — admin
// ============================================================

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

/** Teks perintah DAFTARTIM: daftar tim resmi + pemainnya */
async function rosterText(tournamentId: string): Promise<string> {
  const roster = await loadRoster(tournamentId)
  const name = await getTournamentName(tournamentId)
  if (roster.length === 0) {
    return `📋 Belum ada Daftar Tim Resmi di *${name}*.\n\n` + ADD_ROSTER_HINT
  }
  return formatRosterList(`📋 *Daftar Tim Resmi* — ${name} (${roster.length} tim):`, roster)
}

// ============================================================
// Klasemen & daftar match
// ============================================================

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
    return '🏆 Belum ada match tersimpan di seri ini. Admin kirim screenshot papan skor untuk mulai.'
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
    return '📄 Belum ada match tersimpan. Admin kirim screenshot papan skor untuk menyimpan match.'
  }
  const name = await getTournamentName(tournamentId)
  const lines = Array.from(byMatch.entries()).map(([num, teams_]) => [
    `*Match ${num}* (${teams_.length} tim):`,
    ...(teams_.length > 0 ? teams_.slice(0, 12) : ['  (kosong)']),
  ])
  return [`📄 *Match tersimpan di ${name}*`, '', ...lines.flat()].join('\n')
}

// ============================================================
// Draf (konfirmasi sebelum simpan)
// ============================================================

function draftSummaryText(
  matchNumber: number,
  tournamentName: string,
  rows: DraftResultRow[],
  unknownCount: number,
  occupied: boolean
): string {
  const lines = rows
    .slice()
    .sort((a, b) => a.rank - b.rank)
    .slice(0, 12)
    .map((r) => `${r.rank}. ${r.teamName} — ${r.kills} kill`)
  const warns: string[] = []
  if (unknownCount > 0)
    warns.push(`⚠️ ${unknownCount} tim di luar Daftar Tim Resmi — periksa dulu (✏️ Edit di web / ADDDAFTARTEAM).`)
  if (occupied) warns.push(`⚠️ Match ${matchNumber} sudah terisi — tombol *🔢 Ganti nomor* dulu, atau simpan akan menimpanya.`)
  return [
    `📸 *Hasil baca Match ${matchNumber}* — ${tournamentName}`,
    '',
    ...lines,
    ...(rows.length > 12 ? ['...'] : []),
    '',
    ...warns,
    '⏳ Draf kedaluwarsa otomatis dalam 15 menit.',
    'Data masuk klasemen HANYA setelah tombol *✅ Simpan* ditekan admin.',
  ].join('\n')
}

function draftMainKeyboard(ctx: BotContext, draftId: string): BotKeyboard {
  const editUrl = `${ctx.baseUrl.replace(/\/$/, '')}/bot/draft/${draftId}`
  const editButton: BotButton =
    ctx.isPrivate
      ? { text: '✏️ Edit di web', webApp: editUrl } // web_app hanya untuk chat pribadi
      : { text: '✏️ Edit di web', url: editUrl } // di grup pakai tombol url
  return [
    [
      { text: '✅ Simpan', callback: `d:${draftId}:save` },
      { text: '❌ Batal', callback: `d:${draftId}:cancel` },
    ],
    [{ text: '🔢 Ganti nomor', callback: `d:${draftId}:num:0` }, editButton],
  ]
}

/**
 * Buat DRAF dari hasil bacaan AI. Tidak menyentuh klasemen sampai
 * tombol ✅ Simpan ditekan.
 */
async function createDraft(
  ctx: BotContext,
  tournamentId: string,
  images: string[],
  matchNumberHint: number | null
): Promise<BotReply> {
  if (images.length === 0) {
    return { text: 'Tidak ada screenshot untuk diproses. Kirim dulu gambarnya.' }
  }
  try {
    const roster = await loadRoster(tournamentId)
    const parsed = await parseScoreboard(images, { roster })
    if (parsed.results.length === 0) {
      return { text: '⚠️ AI tidak berhasil membaca papan skor. Kirim gambar yang lebih jelas.' }
    }
    const rows: DraftResultRow[] = parsed.results.map((r) => ({
      rank: r.rank,
      teamName: r.teamName,
      kills: r.kills,
      players: r.players.map((p) => ({ name: p.name, kills: p.kills })),
    }))
    const matchNumber = matchNumberHint ?? (await nextMatchNumber(tournamentId))
    const occupied = await occupiedMatchNumbers(tournamentId)
    const id = newId()
    await sessionDb.insert(botDrafts).values({
      id,
      provider: ctx.provider,
      chatId: ctx.chatId,
      userId: ctx.senderId ?? null,
      tournamentId,
      matchNumber,
      results: rows,
      status: 'AKTIF',
      expiresAt: new Date(Date.now() + DRAFT_TTL_MS),
    })
    await clearPending(ctx.provider, ctx.chatId)
    const name = await getTournamentName(tournamentId)
    return {
      text: draftSummaryText(matchNumber, name, rows, parsed.unknownCount, occupied.has(matchNumber)),
      keyboard: draftMainKeyboard(ctx, id),
      draftId: id,
    }
  } catch (error) {
    if (error instanceof SessionError) return { text: `⚠️ ${error.message}` }
    if (error instanceof GeminiError) return { text: `⚠️ ${error.message}` }
    console.error('Bot createDraft error:', error)
    await clearPending(ctx.provider, ctx.chatId)
    return { text: '⚠️ Gagal memproses screenshot. Coba lagi beberapa saat.' }
  }
}

/** Ambil draf AKTIF terakhir di chat ini */
async function activeDraft(provider: BotProvider, chatId: string) {
  const [draft] = await sessionDb
    .select()
    .from(botDrafts)
    .where(and(eq(botDrafts.provider, provider), eq(botDrafts.chatId, chatId), eq(botDrafts.status, 'AKTIF')))
    .orderBy(asc(botDrafts.createdAt))
  return draft ?? null
}

/** Klaim draf secara atomik — hanya satu tekan yang berhasil (anti dobel) */
async function claimDraft(id: string, toStatus: string): Promise<boolean> {
  const rows = await sessionDb
    .update(botDrafts)
    .set({ status: toStatus, updatedAt: new Date() })
    .where(and(eq(botDrafts.id, id), eq(botDrafts.status, 'AKTIF')))
    .returning({ id: botDrafts.id })
  return rows.length > 0
}

async function markDraftExpiredIfOld(draft: { id: string; status: string; expiresAt: Date }): Promise<boolean> {
  if (draft.status !== 'AKTIF') return false
  if (draft.expiresAt.getTime() > Date.now()) return false
  await sessionDb
    .update(botDrafts)
    .set({ status: 'KEDALUWARSA', updatedAt: new Date() })
    .where(and(eq(botDrafts.id, draft.id), eq(botDrafts.status, 'AKTIF')))
  return true
}

function expiredText(): string {
  return '⏰ Draf sudah *kedaluwarsa* (batas 15 menit).\nKirim ulang screenshot hasil matchnya.'
}

async function savedReply(ctx: BotContext, tournamentId: string, matchNumber: number, tournamentName: string, rows: DraftResultRow[], duplicateOf: number | null): Promise<BotReply> {
  const lines = rows
    .slice()
    .sort((a, b) => a.rank - b.rank)
    .slice(0, 12)
    .map((r) => `${r.rank}. ${r.teamName} — ${r.kills} kill (TP ${r.kills + placementPoint(r.rank)})`)
  const warns: string[] = []
  if (duplicateOf !== null) warns.push(`ℹ️ Hasil identik dengan Match ${duplicateOf} — dicek admin di website ya.`)
  return {
    text: [
      `✅ *Match ${matchNumber} tersimpan* di seri ${tournamentName}`,
      '',
      ...lines,
      ...(warns.length > 0 ? ['', ...warns] : []),
    ].join('\n'),
    keyboard: [shareRow(ctx.baseUrl, tournamentId)],
  }
}

async function saveDraftNow(
  ctx: BotContext,
  draft: { id: string; tournamentId: string; matchNumber: number | null; results: DraftResultRow[] }
): Promise<BotReply> {
  const tournamentName = await getTournamentName(draft.tournamentId)
  if (draft.matchNumber === null) {
    return {
      text: '⚠️ Nomor match belum ditentukan. Tekan *🔢 Ganti nomor* dulu.',
      keyboard: draftMainKeyboard(ctx, draft.id),
      toast: 'Nomor belum ada',
      showAlert: true,
    }
  }
  const claimed = await claimDraft(draft.id, 'TERSIMPAN')
  if (!claimed) {
    return { text: '', toast: 'Draf ini sudah diproses.', showAlert: true, skipEdit: true }
  }
  try {
    const out = await saveMatch({
      tournamentId: draft.tournamentId,
      matchNumber: draft.matchNumber,
      results: draft.results.map((r) => ({
        rank: r.rank,
        teamName: r.teamName,
        kills: r.kills,
        playerKills: r.players.length > 0 ? r.players : null,
      })),
      actor: `bot:${ctx.provider}`,
    })
    return await savedReply(ctx, draft.tournamentId, draft.matchNumber, tournamentName, draft.results, out.duplicateOf)
  } catch (error) {
    // Gagal simpan (duplikat / tim asing) → draf dibuka lagi supaya admin
    // bisa ganti nomor atau edit dulu.
    await sessionDb
      .update(botDrafts)
      .set({ status: 'AKTIF', updatedAt: new Date() })
      .where(and(eq(botDrafts.id, draft.id), eq(botDrafts.status, 'TERSIMPAN')))
    if (error instanceof SessionError) {
      return { text: `⚠️ ${error.message}\n\nDraf masih aktif — gunakan tombol di atas.`, toast: error.message, showAlert: true }
    }
    console.error('Bot saveDraftNow error:', error)
    return { text: '⚠️ Gagal menyimpan match. Draf masih aktif — coba lagi.', toast: 'Gagal menyimpan', showAlert: true }
  }
}

// ============================================================
// Callback query (tombol)
// ============================================================

const NUMBERS_PER_PAGE = 12
const MAX_MATCH_NUMBER = 50

function numberPickerKeyboard(draftId: string, page: number, occupied: Set<number>): BotKeyboard {
  const start = page * NUMBERS_PER_PAGE + 1
  const rows: BotButton[][] = []
  for (let i = 0; i < NUMBERS_PER_PAGE / 3; i++) {
    const row: BotButton[] = []
    for (let j = 0; j < 3; j++) {
      const n = start + i * 3 + j
      if (n > MAX_MATCH_NUMBER) break
      row.push({ text: occupied.has(n) ? `⚠️ ${n}` : `${n}`, callback: `d:${draftId}:pick:${n}` })
    }
    rows.push(row)
  }
  const nav: BotButton[] = []
  if (page > 0) nav.push({ text: '« Sebelumnya', callback: `d:${draftId}:num:${page - 1}` })
  if (start + NUMBERS_PER_PAGE <= MAX_MATCH_NUMBER) nav.push({ text: 'Berikutnya »', callback: `d:${draftId}:num:${page + 1}` })
  if (nav.length > 0) rows.push(nav)
  rows.push([{ text: '« Kembali', callback: `d:${draftId}:view` }])
  return rows
}

/** Tampilkan ulang ringkasan draf (setelah ganti nomor dsb.) */
async function draftViewReply(ctx: BotContext, draft: { id: string; tournamentId: string; matchNumber: number | null; results: DraftResultRow[] }): Promise<BotReply> {
  const tournamentName = await getTournamentName(draft.tournamentId)
  const matchNumber = draft.matchNumber ?? (await nextMatchNumber(draft.tournamentId))
  const occupied = await occupiedMatchNumbers(draft.tournamentId)
  return {
    text: draftSummaryText(matchNumber, tournamentName, draft.results, 0, occupied.has(matchNumber)),
    keyboard: draftMainKeyboard(ctx, draft.id),
  }
}

async function confirmDeleteKeyboard(tournamentId: string, num: number): Promise<BotReply> {
  const name = await getTournamentName(tournamentId)
  return {
    text: `⚠️ Yakin hapus *Match ${num}* dari seri *${name}*?\nData masih bisa dipulihkan admin di website (menu Match Terhapus).`,
    keyboard: [
      [{ text: '✅ Ya, hapus', callback: `m:delok:${num}` }],
      [{ text: 'Batal', callback: 'm:menu' }],
    ],
  }
}

/**
 * Pusat tombol (callback_query). Selalu mengembalikan hasil yang
 * dijawab dengan answerCallbackQuery oleh route.
 * Aturan:
 *  • callback_data pendek (hanya ID) — data lengkap di database.
 *  • Tombol draf dari chat/pesan lain ditolak.
 *  • Dobel tekan: klaim status atomik — hanya satu yang berjalan.
 *  • Tombol yang mengubah data dicek admin LAGI saat ditekan.
 */
export async function handleBotCallback(ctx: BotContext, data: string, messageId: number): Promise<BotReply> {
  const parts = String(data ?? '').split(':')
  const scope = parts[0]

  if (scope === 'm') {
    const action = parts[1] ?? ''
    const binding = await getBinding(ctx.provider, ctx.chatId)

    if (action === 'menu') {
      return { text: MENU_TEXT, keyboard: menuKeyboard(), toast: 'Menu utama' }
    }
    if (!binding) {
      return { text: '❌ Chat ini belum terhubung ke seri mana pun.\n\n' + HELP_TEXT, keyboard: menuKeyboard(), toast: 'Belum terhubung ke seri' }
    }

    switch (action) {
      case 'klasemen':
        return {
          text: await standingsText(binding.tournamentId),
          keyboard: [shareRow(ctx.baseUrl, binding.tournamentId), [{ text: '« Menu', callback: 'm:menu' }]],
        }
      case 'match':
        return { text: await matchListText(binding.tournamentId), keyboard: [[{ text: '« Menu', callback: 'm:menu' }]] }
      case 'tim':
        return { text: await rosterText(binding.tournamentId), keyboard: [[{ text: '« Menu', callback: 'm:menu' }]] }
      case 'status': {
        const name = await getTournamentName(binding.tournamentId)
        return {
          text: `ℹ️ Chat terhubung ke seri *${name}*.\nAdmin kirim screenshot papan skor (1-2 gambar) → bot baca AI → tekan *✅ Simpan*.`,
          keyboard: [[{ text: '« Menu', callback: 'm:menu' }]],
        }
      }
      case 'bantuan':
        return { text: HELP_TEXT, keyboard: [[{ text: '« Menu', callback: 'm:menu' }]] }
      case 'hapus': {
        if (!ctx.isAdmin) return { text: '', toast: 'Khusus admin.', showAlert: true, skipEdit: true }
        const rows = await sessionDb
          .select({ matchNumber: matches.matchNumber })
          .from(matches)
          .where(and(eq(matches.tournamentId, binding.tournamentId), isNull(matches.deletedAt)))
          .orderBy(asc(matches.matchNumber))
        if (rows.length === 0) {
          return { text: '📄 Tidak ada match yang bisa dihapus — seri ini masih kosong.', keyboard: [[{ text: '« Menu', callback: 'm:menu' }]] }
        }
        const kb: BotKeyboard = rows.slice(0, 12).map((r) => [{ text: `🗑️ Match ${r.matchNumber}`, callback: `m:del:${r.matchNumber}` }])
        kb.push([{ text: 'Batal', callback: 'm:menu' }])
        return { text: '🗑️ Pilih match yang mau dihapus:', keyboard: kb }
      }
      case 'del': {
        if (!ctx.isAdmin) return { text: '', toast: 'Khusus admin.', showAlert: true, skipEdit: true }
        const num = Number(parts[2])
        if (!Number.isInteger(num) || num < 1 || num > 50) return { text: '', toast: 'Nomor tidak valid.', showAlert: true, skipEdit: true }
        return await confirmDeleteKeyboard(binding.tournamentId, num)
      }
      case 'delok': {
        if (!ctx.isAdmin) return { text: '', toast: 'Khusus admin.', showAlert: true, skipEdit: true }
        const num = Number(parts[2])
        try {
          await softDeleteMatch(binding.tournamentId, num, `bot:${ctx.provider}`)
          return {
            text: `🗑️ Match ${num} dihapus dari seri. Data masih bisa dipulihkan admin lewat website (menu Admin → Match Terhapus).`,
            toast: `Match ${num} terhapus`,
          }
        } catch (error) {
          if (error instanceof SessionError) return { text: '', toast: error.message, showAlert: true, skipEdit: true }
          console.error('Bot delok error:', error)
          return { text: '', toast: 'Gagal menghapus match.', showAlert: true, skipEdit: true }
        }
      }
      default:
        return { text: '', toast: 'Tombol tidak dikenal.', showAlert: true, skipEdit: true }
    }
  }

  if (scope === 'd') {
    const draftId = parts[1] ?? ''
    const action = parts[2] ?? ''
    const [draft] = await sessionDb.select().from(botDrafts).where(eq(botDrafts.id, draftId))
    if (!draft || draft.provider !== ctx.provider || draft.chatId !== ctx.chatId) {
      return { text: '', toast: 'Tombol milik chat lain.', showAlert: true, skipEdit: true }
    }
    if (draft.messageId && draft.messageId !== String(messageId)) {
      return { text: '', toast: 'Tombol sudah kedaluwarsa (pesan lama).', showAlert: true, skipEdit: true }
    }
    const expired = await markDraftExpiredIfOld(draft)
    if (expired) {
      return { text: expiredText(), toast: 'Draf kedaluwarsa', showAlert: true }
    }
    if (draft.status !== 'AKTIF') {
      return { text: '', toast: 'Draf ini sudah diproses.', showAlert: true, skipEdit: true }
    }

    switch (action) {
      case 'view':
        return await draftViewReply(ctx, draft)
      case 'save': {
        if (!ctx.isAdmin) return { text: '', toast: 'Khusus admin — tombol Simpan.', showAlert: true, skipEdit: true }
        return await saveDraftNow(ctx, draft)
      }
      case 'cancel': {
        if (!ctx.isAdmin) return { text: '', toast: 'Khusus admin — tombol Batal.', showAlert: true, skipEdit: true }
        const claimed = await claimDraft(draft.id, 'BATAL')
        if (!claimed) return { text: '', toast: 'Draf ini sudah diproses.', showAlert: true, skipEdit: true }
        return { text: '❌ Draf dibatalkan — tidak ada data yang masuk klasemen.\nKirim ulang screenshot bila perlu.', toast: 'Draf dibatalkan' }
      }
      case 'num': {
        if (!ctx.isAdmin) return { text: '', toast: 'Khusus admin.', showAlert: true, skipEdit: true }
        const page = Math.max(0, Math.min(4, Number(parts[3]) || 0))
        const occupied = await occupiedMatchNumbers(draft.tournamentId)
        return {
          text: `🔢 Pilih nomor match untuk draf ini:\n(⚠️ = nomor sudah terisi, tetap bisa dipakai untuk menimpa)`,
          keyboard: numberPickerKeyboard(draft.id, page, occupied),
        }
      }
      case 'pick': {
        if (!ctx.isAdmin) return { text: '', toast: 'Khusus admin.', showAlert: true, skipEdit: true }
        const num = Number(parts[3])
        if (!Number.isInteger(num) || num < 1 || num > MAX_MATCH_NUMBER) return { text: '', toast: 'Nomor tidak valid.', showAlert: true, skipEdit: true }
        const occupied = await occupiedMatchNumbers(draft.tournamentId)
        if (occupied.has(num) && num !== draft.matchNumber) {
          const name = await getTournamentName(draft.tournamentId)
          return {
            text: [
              `⚠️ *Match ${num} sudah terisi* di seri *${name}*.`,
              '',
              'Menyimpan dengan nomor ini akan MENIMPA match lama. Yakin pakai nomor ini?',
            ].join('\n'),
            keyboard: [
              [{ text: `⚠️ Ya, pakai & timpa Match ${num}`, callback: `d:${draft.id}:pickc:${num}` }],
              [{ text: '« Pilih nomor lain', callback: `d:${draft.id}:num:0` }],
            ],
          }
        }
        await sessionDb
          .update(botDrafts)
          .set({ matchNumber: num, updatedAt: new Date() })
          .where(and(eq(botDrafts.id, draft.id), eq(botDrafts.status, 'AKTIF')))
        return await draftViewReply(ctx, { ...draft, matchNumber: num })
      }
      case 'pickc': {
        if (!ctx.isAdmin) return { text: '', toast: 'Khusus admin.', showAlert: true, skipEdit: true }
        const num = Number(parts[3])
        if (!Number.isInteger(num) || num < 1 || num > MAX_MATCH_NUMBER) return { text: '', toast: 'Nomor tidak valid.', showAlert: true, skipEdit: true }
        await sessionDb
          .update(botDrafts)
          .set({ matchNumber: num, updatedAt: new Date() })
          .where(and(eq(botDrafts.id, draft.id), eq(botDrafts.status, 'AKTIF')))
        return await draftViewReply(ctx, { ...draft, matchNumber: num })
      }
      default:
        return { text: '', toast: 'Tombol tidak dikenal.', showAlert: true, skipEdit: true }
    }
  }

  return { text: '', toast: 'Tombol tidak dikenal.', showAlert: true, skipEdit: true }
}

/** Simpan message_id pesan tombol draf (untuk menolak tombol lama) */
export async function setDraftMessageId(draftId: string, messageId: number): Promise<void> {
  await sessionDb.update(botDrafts).set({ messageId: String(messageId) }).where(eq(botDrafts.id, draftId))
}

// ============================================================
// Pesan teks dari panitia
// ============================================================

export async function handleBotText(ctx: BotContext, text: string): Promise<BotReply> {
  const cmd = parseCommand(text)
  if (!cmd) return { text: HELP_TEXT, keyboard: menuKeyboard() }
  const { name, args } = cmd

  const isAdmin = ctx.isAdmin

  // Menu & ID: bebas akses, bahkan sebelum bind
  if (name === 'START') {
    return { text: HELP_TEXT, keyboard: menuKeyboard() }
  }
  if (name === 'MENU') {
    return { text: MENU_TEXT, keyboard: menuKeyboard() }
  }
  if (name === 'BANTUAN' || name === 'HELP') {
    return { text: HELP_TEXT, keyboard: menuKeyboard() }
  }
  if (name === 'ID') {
    const chatType = ctx.isPrivate ? 'chat pribadi' : 'grup'
    return {
      text: [
        '🆔 *ID Telegram kamu:*',
        `\`${ctx.senderId ?? '-'}\``,
        '',
        `Chat ini (${chatType}) ID: \`${ctx.chatId}\``,
        '',
        'Jadikan admin: tambahkan ID-mu ke env `TELEGRAM_ADMIN_IDS` di Vercel',
        '(pisahkan beberapa ID dengan koma), atau jadilah admin grup ini.',
      ].join('\n'),
    }
  }

  // Perintah admin yang mengubah data
  const adminCommand = ['BIND', 'PAIR', 'UNBIND', 'HAPUS', 'DELETE', 'SIMPAN', 'SAVE', 'BATAL', 'ADDDAFTARTEAM', 'ADDTEAM', 'TAMBAHDAFTARTEAM'].includes(name)
  if (adminCommand && !isAdmin) {
    return { text: ADMIN_ONLY_TEXT }
  }

  if (name === 'BIND' || name === 'PAIR') return { text: await bindChat(ctx.provider, ctx.chatId, args) }

  const binding = await getBinding(ctx.provider, ctx.chatId)
  if (!binding) {
    return { text: '❌ Chat ini belum terhubung ke seri mana pun.\n\n' + HELP_TEXT, keyboard: menuKeyboard() }
  }

  switch (name) {
    case 'STATUS': {
      const nm = await getTournamentName(binding.tournamentId)
      return { text: `ℹ️ Chat terhubung ke seri *${nm}*.\nAdmin kirim screenshot papan skor (1-2 gambar) → bot baca AI → tekan *✅ Simpan*.`, keyboard: menuKeyboard() }
    }
    case 'ADDDAFTARTEAM':
    case 'ADDTEAM':
    case 'TAMBAHDAFTARTEAM':
      return { text: await handleAddRosterText(binding.tournamentId, args) }
    case 'DAFTARTEAMRESMI':
    case 'DAFTARTIM':
    case 'TEAMRESMI':
    case 'ROSTER':
      return { text: await rosterText(binding.tournamentId) }
    case 'KLASAMEN':
    case 'KLASEMEN':
    case 'SKOR':
    case 'STANDINGS':
    case 'PUNTING':
      return {
        text: await standingsText(binding.tournamentId),
        keyboard: [shareRow(ctx.baseUrl, binding.tournamentId)],
      }
    case 'MATCH':
    case 'MATCHES':
    case 'RIWAYAT':
      return { text: await matchListText(binding.tournamentId) }
    case 'UNBIND': {
      await sessionDb.delete(botBindings).where(and(eq(botBindings.provider, ctx.provider), eq(botBindings.chatId, ctx.chatId)))
      await clearPending(ctx.provider, ctx.chatId)
      await sessionDb
        .update(botDrafts)
        .set({ status: 'BATAL', updatedAt: new Date() })
        .where(and(eq(botDrafts.provider, ctx.provider), eq(botDrafts.chatId, ctx.chatId), eq(botDrafts.status, 'AKTIF')))
      return { text: '✅ Chat diputus dari seri. Gunakan `/BIND <KODE>` untuk menghubungkan lagi.' }
    }
    case 'BATAL': {
      await clearPending(ctx.provider, ctx.chatId)
      const draft = await activeDraft(ctx.provider, ctx.chatId)
      if (draft) {
        await claimDraft(draft.id, 'BATAL')
        return { text: '🗑️ Draf dibuang dan screenshot yang menunggu dibersihkan. Tidak ada data masuk klasemen.' }
      }
      return { text: '🗑️ Screenshot yang menunggu dibuang.' }
    }
    case 'SIMPAN':
    case 'SAVE': {
      const draft = await activeDraft(ctx.provider, ctx.chatId)
      if (!draft) {
        return { text: 'Tidak ada draf yang menunggu. Admin kirim screenshot hasil match dulu, lalu tekan tombol ✅ Simpan.' }
      }
      if (await markDraftExpiredIfOld(draft)) return { text: expiredText() }
      const num = parseMatchNumber(args)
      if (num !== null && num !== draft.matchNumber) {
        const occupied = await occupiedMatchNumbers(draft.tournamentId)
        if (occupied.has(num)) {
          return {
            text: `⚠️ Match ${num} sudah terisi. Timpa lewat tombol: buka drafnya dan tekan *🔢 Ganti nomor* (ada konfirmasi timpa di situ), atau pakai nomor lain.`,
          }
        }
        await sessionDb
          .update(botDrafts)
          .set({ matchNumber: num, updatedAt: new Date() })
          .where(and(eq(botDrafts.id, draft.id), eq(botDrafts.status, 'AKTIF')))
        return await saveDraftNow(ctx, { ...draft, matchNumber: num })
      }
      return await saveDraftNow(ctx, draft)
    }
    case 'HAPUS':
    case 'DELETE': {
      const num = parseMatchNumber(args)
      if (num === null)
        return {
          text: 'Kirim: `/HAPUS <nomor match>` — contoh `/HAPUS 3`. Match yang dihapus bisa dipulihkan admin di website.',
          keyboard: [[{ text: '🗑️ Pilih lewat menu', callback: 'm:hapus' }]],
        }
      try {
        await softDeleteMatch(binding.tournamentId, num, `bot:${ctx.provider}`)
        return {
          text: `🗑️ Match ${num} dihapus dari seri. Data masih bisa dipulihkan admin lewat website (menu Admin → Match Terhapus).`,
        }
      } catch (error) {
        if (error instanceof SessionError) return { text: `⚠️ ${error.message}` }
        console.error('Bot HAPUS error:', error)
        return { text: '⚠️ Gagal menghapus match. Coba lagi.' }
      }
    }
    default:
      return { text: HELP_TEXT, keyboard: menuKeyboard() }
  }
}

// ============================================================
// Screenshot dari panitia → DRAF + tombol konfirmasi
// ============================================================

export async function handleBotPhoto(
  ctx: BotContext,
  imageDataUrl: string,
  caption?: string
): Promise<BotReply> {
  const binding = await getBinding(ctx.provider, ctx.chatId)
  if (!binding) {
    return { text: '❌ Chat ini belum terhubung ke seri mana pun.\n\n' + HELP_TEXT, keyboard: menuKeyboard() }
  }
  // Caption ADDDAFTARTEAM = gambar daftar tim, bukan papan skor (khusus admin)
  const cap = (caption ?? '').trim()
  if (/^\/?(ADDDAFTARTEAM|ADDTEAM|TAMBAHDAFTARTEAM)\b/i.test(cap)) {
    if (!ctx.isAdmin) return { text: ADMIN_ONLY_TEXT }
    return { text: await handleAddRosterImage(binding.tournamentId, imageDataUrl) }
  }
  // Screenshot hasil match = mengubah data → khusus admin
  if (!ctx.isAdmin) {
    return {
      text: [
        '⛔ Hanya *admin* yang bisa mengirim screenshot hasil match.',
        '',
        ADMIN_ONLY_TEXT,
      ].join('\n'),
    }
  }
  const num = cap ? parseMatchNumber(cap) : null
  await appendPending(ctx.provider, ctx.chatId, [imageDataUrl])
  const [pending] = await sessionDb
    .select()
    .from(botPending)
    .where(and(eq(botPending.provider, ctx.provider), eq(botPending.chatId, ctx.chatId)))
  const images = pending?.images ?? [imageDataUrl]

  if (num !== null || images.length >= 2) {
    return await createDraft(ctx, binding.tournamentId, images, num)
  }
  return {
    text: [
      '📸 Gambar 1 diterima.',
      'Kirim gambar ke-2 untuk diproses otomatis, atau balas `/SIMPAN <nomor match>` untuk memproses dengan 1 gambar ini.',
    ].join('\n'),
  }
}
