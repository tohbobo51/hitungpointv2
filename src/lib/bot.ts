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
//   • Satu chat bisa terhubung ke BANYAK seri. Tepat satu seri aktif
//     (dipakai klasemen/match/draf/hapus). Ganti/lepas/tambah seri
//     lewat tombol di menu ("🗂️ Seri aktif: …") atau perintah /sesi.
// TAHAP 2 (daftar slot online): alur peserta & verifikasi admin ada di
// bot-slots.ts (logika data di slot-service.ts); file ini hanya
// meneruskan tombol "sl:", teks alur slot, dan foto bukti ke sana.
// Logika inti tetap satu tempat di sini; Telegram & WhatsApp Cloud
// hanya membungkus hasilnya (teks HTML vs teks biasa).
// ============================================================

import { and, asc, eq, gt, isNull } from 'drizzle-orm'
import { GeminiError } from '@/lib/gemini'
import { parseRosterFromImages, parseScoreboard } from '@/lib/parse-service'
import { saveMatch, softDeleteMatch } from '@/lib/match-service'
import { computeStandings, placementPoint, type MatchWithResults } from '@/lib/tournament'
import { computeChampionRush, normalizeRushConfig, teamKey } from '@/lib/champion-rush'
import { sanitizeTeamLabel, type RosterTeam } from '@/lib/roster'
import { upsertRosterTx } from '@/lib/roster-service'
import { buildShareRedirectUrl } from '@/lib/share-text'
import { handleSlotButton, handleSlotProof, handleSlotText } from '@/lib/bot-slots'
import {
  addChatSession,
  activateNthSession,
  getActiveSession,
  listChatSessions,
  removeAllChatSessions,
  removeChatSession,
  setActiveSession,
  type ChatSession,
  type ChatSessionStatus,
} from '@/lib/bot-sessions'
import type { TgKeyboard } from '@/lib/telegram'
import {
  botDrafts,
  botPairings,
  botPending,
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
  /** Nama tampilan pengirim (dipakai mencatat siapa memutuskan pendaftaran slot) */
  senderName?: string
  /** @username pengirim tanpa "@" (bila ada) */
  senderHandle?: string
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
  skipEdit?: true
  /**
   * Terisi = kirim PESAN BARU dengan ForceReply (Telegram meminta
   * pengguna membalas pesan itu). Dipakai alur "Tambah seri" agar
   * admin tinggal mengetik kode pairing, dan alur daftar slot agar
   * peserta tinggal mengetik "NamaTeam=Nick". Hanya untuk Telegram.
   */
  forceReplyPlaceholder?: string
  /** Kirim sebagai FOTO dengan teks di atas sebagai caption (Telegram). fileId = foto yang sudah ada, dataUrl = unggah baru */
  photo?: { fileId?: string | null; dataUrl?: string | null; asDocument?: boolean }
  /** true = jangan edit pesan yang ditekan; kirim sebagai pesan baru */
  sendNew?: true
  /** true = pesan yang ditekan berupa foto → edit caption-nya, bukan teksnya */
  editCaption?: true
  /** Pesan-pesan lanjutan yang dikirim setelah balasan utama */
  after?: BotReply[]
  /** Dipanggil route setelah pesan terkirim (menyimpan message_id / file_id hasil unggahan) */
  onSent?: (sent: { messageId: number; fileId?: string }) => Promise<void> | void
}

/** Awalan teks perintah kirim kode — route memakai ini untuk mengenali balasannya */
export const BIND_PROMPT_MARKER = '🔐 Kirim kode pairing'
const BIND_PROMPT = [
  `${BIND_PROMPT_MARKER} sekarang.`,
  'Balas pesan ini dengan kode pairingnya saja (contoh: 483920).',
  'Kode dibuat admin di website: menu Admin → kartu Bot → Buat Kode Pairing.',
].join('\n')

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
  '1. Admin membuat KODE PAIRING di website (menu Admin → kartu Bot → Buat Kode Pairing).',
  '2. Ketik `/BIND <KODE>` — chat terhubung ke seri itu, dan seri itu menjadi *seri aktif*.',
  '   Ulangi langkah 1-2 untuk menambah seri lain: satu chat boleh punya banyak seri.',
  '3. Admin kirim screenshot papan skor (1-2 gambar) → bot membaca AI →',
  '   admin tekan *✅ Simpan* untuk memasukkan ke klasemen seri yang aktif.',
  '',
  '*Seri aktif* = seri yang sedang dipakai bot di chat ini. Klasemen, daftar',
  'match, screenshot, dan hapus match semuanya mengikuti seri aktif. Gantinya:',
  '• tekan tombol 🗂️ di menu lalu tekan nama seri, atau',
  '• ketik `/SESI` (di WhatsApp: `/SESI 2` = pakai seri nomor 2).',
  '',
  '*Menu:* ketik /menu — seri, klasemen, match, daftar tim, hapus match.',
  '',
  '*Daftar slot online* (semua peserta, tanpa perlu jadi admin):',
  '• Tekan tombol 📝 Daftar Slot di menu (atau ketik /daftar) → pilih jadwal →',
  '  ketik `NamaTeam=NickPerwakilan` (contoh `RRQ Hoshi=Budi07`) → bayar lewat QRIS →',
  '  kirim foto bukti pembayaran di chat pribadi bot. Slot ditahan 30 menit.',
  '• Di grup, tombol jadwal membuka chat pribadi bot secara otomatis.',
  '• Status pendaftaran: tombol 🔎 Cek Status. Batalkan selama bukti belum dikirim.',
  '',
  'Perintah lain:',
  '• `/KLASAMEN` (atau `/klasemen`) — klasemen sementara seri aktif',
  '• `/MATCH` — daftar match yang sudah tersimpan',
  '• `/DAFTARTIM` — daftar tim resmi + pemainnya',
  '• `/DAFTAR` — daftar jadwal slot yang dibuka',
  '• `/SESI` — daftar seri yang terhubung + ganti seri aktif',
  '• `/STATUS` — seri aktif & daftar seri yang terhubung',
  '• `/ID` — tampilkan ID Telegram kamu (untuk TELEGRAM_ADMIN_IDS)',
  '',
  'Khusus admin:',
  '• Tombol 🧾 Cek Pembayaran (menu 📝 Daftar Slot) atau pesan bukti di chat pribadi bot:',
  '  tekan ✅ Terima / ❌ Tolak — cek mutasi rekening/QRIS dulu, bukti foto bisa dipalsukan.',
  '  Tim yang diterima otomatis masuk Daftar Tim Resmi seri tujuan.',
  '• `ADDDAFTARTEAM` — tambah/perbarui daftar tim resmi (teks/gambar)',
  '• `/SIMPAN <nomor>` — simpan draf terakhir dengan nomor tertentu',
  '• `/HAPUS <nomor>` — hapus match salah simpan (bisa dipulihkan di web)',
  '• `/UNBIND` — lepas satu seri dari chat ini (`/UNBIND SEMUA` = lepas semua)',
  '',
  'Contoh ADDDAFTARTEAM manual (spasi di sekitar `=` bebas):',
  '`ADDDAFTARTEAM` lalu di baris berikutnya:',
  '`NamaTeam=Contoh, Rekan1, Rekan2`',
  '`NamaTeam2 = Contoh3`',
  '`NamaTeam3 Contoh4`',
  '',
  'Atau kirim GAMBAR daftar tim dengan caption `ADDDAFTARTEAM` — dibaca AI otomatis.',
].join('\n')


/** Teks menu utama: menyebut seri aktif + jumlah seri lain yang terhubung */
function menuText(active: ChatSession | null, boundCount: number): string {
  const others = boundCount - (active ? 1 : 0)
  const lines = ['🏆 *Menu utama* — pilih di bawah 👇']
  if (active) {
    lines.push(
      `Seri aktif: *${active.name}*` + (others > 0 ? ` — ada ${others} seri lain, tekan tombol 🗂️ untuk mengganti` : '')
    )
  } else {
    lines.push('Chat ini belum terhubung ke seri mana pun.')
  }
  lines.push('Perintah ketik juga tetap berfungsi (mis. /klasemen).')
  return lines.join('\n')
}

const ADMIN_ONLY_TEXT = [
  '⛔ Perintah ini hanya untuk *admin*.',
  '• Di grup: kamu harus admin grup, ATAU ID Telegram-mu ada di env `TELEGRAM_ADMIN_IDS`.',
  '• Di chat pribadi: ID-mu harus ada di env `TELEGRAM_ADMIN_IDS` (isi lewat Vercel).',
  '• Ketik /id untuk melihat ID Telegram kamu.',
].join('\n')

/**
 * Baris pertama menu = tombol seri. Ini pintu utama mengelola banyak seri:
 * satu tombol yang selalu menunjukkan seri aktif sekarang.
 */
function menuKeyboard(active: ChatSession | null, boundCount: number, canManage: boolean): BotKeyboard {
  const seriesButton: BotButton = active
    ? { text: `🗂️ Seri aktif: ${clipLabel(active.name, 22)}`, callback: 's:pick:0' }
    : { text: canManage ? '🗂️ Tambah seri (BIND)' : '🗂️ Seri: belum ada', callback: 's:pick:0' }
  return [
    [seriesButton],
    [{ text: '📝 Daftar Slot', callback: 'sl:daftar' }],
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

/** Tombol menu utama sesuai seri yang terhubung di chat ini */
async function mainMenuKeyboard(ctx: BotContext): Promise<BotKeyboard> {
  const sessions = await listChatSessions(ctx.provider, ctx.chatId)
  return menuKeyboard(sessions.find((s) => s.active) ?? null, sessions.length, ctx.isAdmin)
}

/** Menu utama lengkap (teks + tombol) berdasarkan seri yang terhubung di chat ini */
async function menuReply(ctx: BotContext, toast?: string): Promise<BotReply> {
  const sessions = await listChatSessions(ctx.provider, ctx.chatId)
  const active = sessions.find((s) => s.active) ?? null
  return {
    text: menuText(active, sessions.length),
    keyboard: menuKeyboard(active, sessions.length, ctx.isAdmin),
    toast,
  }
}

/** Balasan untuk perintah yang butuh seri, saat chat belum terhubung ke seri mana pun */
async function notConnectedReply(ctx: BotContext, toast?: string): Promise<BotReply> {
  return {
    text: [
      '❌ Chat ini belum terhubung ke seri mana pun.',
      ctx.isAdmin
        ? 'Tekan tombol 🗂️ di bawah untuk menambah seri (butuh kode pairing dari website: menu Admin → kartu Bot → Buat Kode Pairing).'
        : 'Minta admin grup menambahkan seri (perintah /BIND <KODE> atau tombol 🗂️).',
    ].join('\n'),
    keyboard: menuKeyboard(null, 0, ctx.isAdmin),
    toast,
  }
}

// ============================================================
// Pemilih seri (satu chat, banyak seri) — tombol dengan callback "s:"
//  • s:pick:<halaman>            tampilkan daftar seri
//  • s:set:<idSeri>:<halaman>    jadikan seri aktif (admin)
//  • s:add / s:code              tambah seri (admin) → ForceReply kode
//  • s:rm:<halaman>              daftar seri yang bisa dilepas (admin)
//  • s:rmq:<idSeri> / s:rmk:<idSeri>   konfirmasi / lepas satu seri (admin)
//  • s:rma / s:rmax              konfirmasi / lepas semua seri
// ============================================================

const SESSIONS_PER_PAGE = 8
/** callback_data Telegram maksimal 64 byte — lebih dari itu tombol tidak terkirim */
const CALLBACK_MAX_BYTES = 64

/** Potong label agar teks tombol Telegram tetap di bawah 64 karakter */
function clipLabel(text: string, max: number): string {
  const chars = Array.from(text.trim())
  return chars.length > max ? `${chars.slice(0, max - 1).join('').trimEnd()}…` : chars.join('')
}

/** callback_data hanya boleh 64 byte; ID seri dibuat aplikasi (pendek), ini pengaman tambahan */
function safeCallback(data: string): string | undefined {
  return Buffer.byteLength(data, 'utf8') <= CALLBACK_MAX_BYTES ? data : undefined
}

function sessionStatusIcon(status: ChatSessionStatus): string {
  if (status === 'BERLANGSUNG') return '🟢'
  if (status === 'AKAN_DATANG') return '🔵'
  return '🏁'
}

/** Teks tombol satu seri, mis. "✅ 🟢 FF Seri C1 · 12 match" */
export function sessionButtonText(s: ChatSession): string {
  return `${s.active ? '✅ ' : ''}${sessionStatusIcon(s.status)} ${clipLabel(s.name, 26)} · ${s.matchCount} match`
}

function paginate<T>(items: T[], page: number) {
  const pages = Math.max(1, Math.ceil(items.length / SESSIONS_PER_PAGE))
  const current = Math.min(Math.max(0, page), pages - 1)
  return { current, pages, slice: items.slice(current * SESSIONS_PER_PAGE, (current + 1) * SESSIONS_PER_PAGE) }
}

function sessionPickerKeyboard(sessions: ChatSession[], page: number, canManage: boolean): BotKeyboard {
  const { current, pages, slice } = paginate(sessions, page)
  const rows: BotKeyboard = slice
    .map((s) => {
      const data = safeCallback(`s:set:${s.tournamentId}:${current}`)
      return data ? [{ text: sessionButtonText(s), callback: data }] : []
    })
    .filter((row) => row.length > 0)
  const nav: BotButton[] = []
  if (current > 0) nav.push({ text: '« Sebelumnya', callback: `s:pick:${current - 1}` })
  if (current < pages - 1) nav.push({ text: 'Berikutnya »', callback: `s:pick:${current + 1}` })
  if (nav.length > 0) rows.push(nav)
  if (canManage) {
    rows.push([
      { text: '➕ Tambah seri', callback: 's:add' },
      { text: '🗑️ Lepas seri', callback: 's:rm:0' },
    ])
  }
  rows.push([{ text: '« Menu', callback: 'm:menu' }])
  return rows
}

function sessionPickerText(sessions: ChatSession[], active: ChatSession | null): string {
  return [
    '🗂️ *Pilih seri aktif* untuk chat ini',
    active ? `Sekarang: *${active.name}*` : 'Belum ada seri aktif.',
    '',
    `${sessions.length} seri terhubung. Klasemen, match, screenshot, dan hapus match mengikuti seri yang aktif.`,
    '🟢 berlangsung · 🔵 akan datang · 🏁 selesai',
  ].join('\n')
}

/** Daftar bernomor untuk provider tanpa tombol (WhatsApp Cloud API) */
function sessionListText(sessions: ChatSession[], active: ChatSession | null): string {
  const lines = sessions.map(
    (s, i) => `${i + 1}. ${s.tournamentId === active?.tournamentId ? '✅ ' : ''}${s.name} — ${s.matchCount} match`
  )
  return [
    `🗂️ *Seri yang terhubung* (${sessions.length}):`,
    ...lines,
    '',
    'Ganti seri aktif: ketik `/SESI <nomor>` (contoh `/SESI 2`).',
  ].join('\n')
}

/** Halaman "Pilih seri aktif": satu tombol per seri, seri aktif bertanda ✅ */
async function sessionPickerReply(ctx: BotContext, page: number, toast?: string): Promise<BotReply> {
  const sessions = await listChatSessions(ctx.provider, ctx.chatId)
  if (sessions.length === 0) {
    return {
      text: [
        '🗂️ Belum ada seri yang terhubung ke chat ini.',
        ctx.isAdmin
          ? 'Buat kode pairing di website (menu Admin → kartu Bot → Buat Kode Pairing), lalu tekan ✏️ di bawah dan ketik kodenya — atau ketik `/BIND <KODE>`.'
          : 'Minta admin grup menambahkan seri lewat perintah `/BIND <KODE>`.',
      ].join('\n'),
      keyboard: ctx.isAdmin
        ? [
            [{ text: '✏️ Kirim kode pairing', callback: 's:code' }],
            [{ text: '« Menu', callback: 'm:menu' }],
          ]
        : [[{ text: '« Menu', callback: 'm:menu' }]],
      toast,
    }
  }
  const active = sessions.find((s) => s.active) ?? null
  return {
    text: sessionPickerText(sessions, active),
    keyboard: sessionPickerKeyboard(sessions, page, ctx.isAdmin),
    toast,
  }
}

const ADD_SESSION_TEXT = [
  '➕ *Tambah seri ke chat ini*',
  '1. Buka website → menu Admin → kartu Bot WhatsApp/Telegram.',
  '2. Pilih seri yang mau ditambahkan, tekan *Buat Kode Pairing*.',
  '3. Tekan ✏️ di bawah lalu ketik kodenya — atau ketik `/BIND <KODE>` di chat ini.',
  '',
  'Seri yang baru ditambahkan langsung menjadi seri aktif. Seri lama tetap terhubung dan bisa dipilih lagi lewat tombol 🗂️.',
].join('\n')

function sessionRemoveKeyboard(sessions: ChatSession[], page: number): BotKeyboard {
  const { current, pages, slice } = paginate(sessions, page)
  const rows: BotKeyboard = slice
    .map((s) => {
      const data = safeCallback(`s:rmq:${s.tournamentId}`)
      return data ? [{ text: `🗑️ ${clipLabel(s.name, 32)}`, callback: data }] : []
    })
    .filter((row) => row.length > 0)
  const nav: BotButton[] = []
  if (current > 0) nav.push({ text: '« Sebelumnya', callback: `s:rm:${current - 1}` })
  if (current < pages - 1) nav.push({ text: 'Berikutnya »', callback: `s:rm:${current + 1}` })
  if (nav.length > 0) rows.push(nav)
  if (sessions.length > 1) rows.push([{ text: '🗑️ Lepas SEMUA seri', callback: 's:rma' }])
  rows.push([{ text: '« Kembali', callback: 's:pick:0' }])
  return rows
}

/** Halaman "Lepas seri": pilih seri yang mau dilepas dari chat ini */
async function sessionRemoveReply(ctx: BotContext, page: number, toast?: string): Promise<BotReply> {
  const sessions = await listChatSessions(ctx.provider, ctx.chatId)
  if (sessions.length === 0) return await sessionPickerReply(ctx, 0, toast)
  return {
    text: [
      '🗑️ *Lepas seri dari chat ini* — pilih seri yang mau dilepas.',
      'Draf dan screenshot yang menunggu di seri itu ikut dibatalkan. Seri bisa ditambahkan lagi kapan saja dengan kode pairing baru.',
    ].join('\n'),
    keyboard: sessionRemoveKeyboard(sessions, page),
    toast,
  }
}

/** Batalkan semua draf AKTIF milik satu seri di chat ini (dipakai saat seri dilepas) */
async function cancelDraftsOfSeries(ctx: BotContext, tournamentId: string): Promise<void> {
  await sessionDb
    .update(botDrafts)
    .set({ status: 'BATAL', updatedAt: new Date() })
    .where(
      and(
        eq(botDrafts.provider, ctx.provider),
        eq(botDrafts.chatId, ctx.chatId),
        eq(botDrafts.tournamentId, tournamentId),
        eq(botDrafts.status, 'AKTIF')
      )
    )
}

/** Balasan setelah satu seri berhasil dilepas (seri aktif mungkin berganti) */
async function seriesRemovedReply(ctx: BotContext, name: string, wasActive: boolean): Promise<BotReply> {
  if (wasActive) await clearPending(ctx.provider, ctx.chatId)
  const rest = await listChatSessions(ctx.provider, ctx.chatId)
  const next = rest.find((s) => s.active) ?? null
  return {
    text: [
      `🗑️ Seri *${name}* dilepas dari chat ini.`,
      next ? `Seri aktif sekarang: *${next.name}*.` : 'Chat ini tidak lagi punya seri aktif.',
    ].join('\n'),
    keyboard:
      rest.length > 0
        ? [[{ text: '🗂️ Kelola seri', callback: 's:pick:0' }]]
        : menuKeyboard(null, 0, ctx.isAdmin),
    toast: 'Seri dilepas',
  }
}

/**
 * Perintah /SESI: tanpa nomor = tampilkan daftar seri (Telegram: tombol;
 * provider tanpa tombol: daftar bernomor). Dengan nomor (/SESI 2) = pakai
 * seri ke-n itu sebagai seri aktif — khusus admin, terutama untuk WhatsApp.
 */
async function sessionsCommandReply(ctx: BotContext, args: string): Promise<BotReply> {
  const sessions = await listChatSessions(ctx.provider, ctx.chatId)
  if (sessions.length === 0) return await notConnectedReply(ctx)
  const showList = async (): Promise<BotReply> => {
    if (ctx.provider !== 'telegram') {
      return { text: sessionListText(sessions, sessions.find((s) => s.active) ?? null) }
    }
    return await sessionPickerReply(ctx, 0)
  }

  const nth = parseMatchNumber(args)
  if (nth === null) return await showList()
  if (!ctx.isAdmin) return { text: ADMIN_ONLY_TEXT }
  const target = sessions[nth - 1]
  if (!target) {
    return {
      text: `❌ Nomor seri tidak ada. Chat ini punya ${sessions.length} seri terhubung (pilih 1-${sessions.length}).`,
    }
  }
  const changed = (sessions.find((s) => s.active) ?? null)?.tournamentId !== target.tournamentId
  const picked = await activateNthSession(ctx.provider, ctx.chatId, nth)
  if (!picked) return await showList()
  if (changed) await clearPending(ctx.provider, ctx.chatId)
  const list = await showList()
  list.text =
    `✅ Seri aktif sekarang: *${picked.name}*.` +
    (changed ? ' Screenshot yang masih menunggu dibuang agar tidak tercampur antar-seri.' : '') +
    `\n\n${list.text}`
  return list
}

/** /UNBIND <nomor> — lepas seri ke-n sesuai urutan daftar (untuk provider tanpa tombol) */
async function removeNthSessionReply(ctx: BotContext, nth: number): Promise<BotReply> {
  const sessions = await listChatSessions(ctx.provider, ctx.chatId)
  const target = sessions[nth - 1]
  if (!target) {
    return {
      text:
        sessions.length === 0
          ? 'Chat ini tidak punya seri yang terhubung.'
          : `❌ Nomor seri tidak ada. Chat ini punya ${sessions.length} seri terhubung (pilih 1-${sessions.length}).`,
    }
  }
  const res = await removeChatSession(ctx.provider, ctx.chatId, target.tournamentId)
  if (!res.removed) return await sessionRemoveReply(ctx, 0)
  await cancelDraftsOfSeries(ctx, target.tournamentId)
  return await seriesRemovedReply(ctx, target.name, res.wasActive)
}

function shareRow(baseUrl: string, tournamentId: string): BotButton[] {
  return [{ text: '📤 Bagikan ke WhatsApp', url: buildShareRedirectUrl(baseUrl, tournamentId) }]
}

// ============================================================
// BIND / UNBIND
// ============================================================

/**
 * Kode pairing: huruf besar, tanpa spasi/tanda baca ("483 920" dibaca "483920").
 * Balasan ke prompt kode boleh ikut membawa kata perintahnya ("/BIND 483920").
 */
function normalizePairingCode(args: string): string {
  return args
    .trim()
    .replace(/^\/?(?:bind|pair)\b/i, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
}

/**
 * /BIND <KODE> — tambahkan satu seri ke chat ini dan menjadikannya seri
 * aktif. Seri lain yang sudah terhubung tetap ada (bisa dipilih lagi).
 */
async function bindReply(ctx: BotContext, args: string): Promise<BotReply> {
  const code = normalizePairingCode(args)
  if (!code) {
    return {
      text: 'Kirim: `/BIND <KODE>` — kode pairing dibuat admin di website (menu Admin → kartu Bot → Buat Kode Pairing).',
    }
  }
  // Klaim kode secara atomik: bila dua orang memakai kode yang sama bersamaan,
  // hanya yang pertama yang berhasil.
  const [pairing] = await sessionDb
    .update(botPairings)
    .set({ usedAt: new Date() })
    .where(and(eq(botPairings.code, code), isNull(botPairings.usedAt), gt(botPairings.expiresAt, new Date())))
    .returning()
  if (!pairing) {
    return { text: '❌ Kode tidak valid atau sudah kedaluwarsa. Minta kode baru dari admin.' }
  }

  let bound: { alreadyBound: boolean; boundCount: number }
  try {
    bound = await addChatSession(ctx.provider, ctx.chatId, pairing.tournamentId, ctx.senderId ?? null)
  } catch (error) {
    // Kode sudah terklaim tapi seri gagal disimpan → kembalikan kode supaya bisa dipakai lagi
    await sessionDb.update(botPairings).set({ usedAt: null }).where(eq(botPairings.id, pairing.id))
    throw error
  }
  // Screenshot yang masih menunggu milik seri sebelumnya — dibuang agar tidak tercampur
  await clearPending(ctx.provider, ctx.chatId)
  const name = await getTournamentName(pairing.tournamentId)
  const others = bound.boundCount - 1
  return {
    text: [
      bound.alreadyBound
        ? `✅ Chat sudah terhubung ke seri *${name}* — sekarang menjadi seri aktif.`
        : `✅ Chat terhubung ke seri *${name}* dan menjadi seri aktif.`,
      others > 0
        ? `Total ${bound.boundCount} seri terhubung di chat ini. Ganti seri lewat tombol 🗂️ di menu atau ketik /sesi.`
        : 'Satu chat bisa terhubung ke banyak seri — tambah seri lain kapan saja lewat tombol 🗂️ di menu.',
      '',
      'Admin kirim screenshot papan skor (1-2 gambar) → bot baca AI → tekan *✅ Simpan* untuk memasukkan ke klasemen.',
    ].join('\n'),
    keyboard: [[{ text: '🗂️ Kelola seri', callback: 's:pick:0' }]],
  }
}

/** Lepas semua seri dari chat ini (perintah /UNBIND SEMUA dan tombol "Lepas SEMUA seri") */
async function removeAllSessionsReply(ctx: BotContext): Promise<BotReply> {
  const removed = await removeAllChatSessions(ctx.provider, ctx.chatId)
  if (removed === 0) return await notConnectedReply(ctx, 'Tidak ada seri yang terhubung')
  await clearPending(ctx.provider, ctx.chatId)
  await sessionDb
    .update(botDrafts)
    .set({ status: 'BATAL', updatedAt: new Date() })
    .where(
      and(
        eq(botDrafts.provider, ctx.provider),
        eq(botDrafts.chatId, ctx.chatId),
        eq(botDrafts.status, 'AKTIF')
      )
    )
  return {
    text: [
      `🗑️ ${removed} seri dilepas dari chat ini.`,
      'Seri bisa ditambahkan lagi kapan saja: buat kode pairing baru di website lalu ketik `/BIND <KODE>`.',
    ].join('\n'),
    keyboard: menuKeyboard(null, 0, ctx.isAdmin),
    toast: `${removed} seri dilepas`,
  }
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
  await sessionDb.transaction((tx) => upsertRosterTx(tx, tournamentId, input))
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
  const [rows, tRow] = await Promise.all([
    sessionDb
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
      .orderBy(asc(matches.matchNumber), asc(results.rank)),
    sessionDb
      .select({ name: tournaments.name, rushPoint: tournaments.rushPoint, rushMaxMatch: tournaments.rushMaxMatch })
      .from(tournaments)
      .where(eq(tournaments.id, tournamentId)),
  ])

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
  const matchList = Array.from(grouped.values())
  const standings = computeStandings(matchList)
  const name = tRow[0]?.name ?? (await getTournamentName(tournamentId))
  const rush = computeChampionRush(matchList, normalizeRushConfig(tRow[0] ?? {}), standings)

  const lines = standings.slice(0, 12).map((s) => {
    const delta = s.matchesPlayed > 0 ? `${s.placementPoints} PP · ${s.kills} K` : ''
    const key = teamKey(s.teamName)
    const badge = rush.enabled
      ? rush.champion && teamKey(rush.champion.teamName) === key
        ? ' 🏆'
        : rush.contenders.some((c) => teamKey(c.teamName) === key)
          ? ' 🔥'
          : ''
      : ''
    return `${s.position}. *${s.teamName}*${badge} — ${s.totalPoints} TP${delta ? ` (${delta})` : ''}`
  })

  const head = [`🏆 *Klasemen ${name}* — ${grouped.size} match`]
  if (rush.enabled) {
    if (rush.champion) {
      head.push(
        '',
        rush.champion.reason === 'BOOYAH'
          ? `🏆 *JUARA: ${rush.champion.teamName}* — Booyah setelah Champion Rush (match ${rush.champion.matchNumber})`
          : `🏆 *JUARA: ${rush.champion.teamName}* — poin terbanyak di batas ${rush.cap} match`
      )
    } else {
      head.push(
        '',
        `⚡ *Champion Rush* — target ${rush.threshold} poin${rush.cap > 0 ? ` · batas ${rush.cap} match` : ' · unlimited match'}`,
        rush.contenders.length > 0
          ? `🔥 Lolos: ${rush.contenders.map((c) => `${c.teamName} (${c.totalPoints})`).join(', ')} — menang langsung bila Booyah`
          : `Belum ada tim mencapai ${rush.threshold} poin`
      )
    }
  }
  return [...head, '', ...lines].join('\n')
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

/** Ambil draf AKTIF terakhir di chat ini (opsional: hanya milik satu seri) */
async function activeDraft(provider: BotProvider, chatId: string, tournamentId?: string) {
  const [draft] = await sessionDb
    .select()
    .from(botDrafts)
    .where(
      and(
        eq(botDrafts.provider, provider),
        eq(botDrafts.chatId, chatId),
        eq(botDrafts.status, 'AKTIF'),
        ...(tournamentId ? [eq(botDrafts.tournamentId, tournamentId)] : [])
      )
    )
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
 * Pusat tombol pemilih seri (callback "s:…"). Tombol yang mengubah daftar
 * seri (tambah / lepas / ganti seri aktif) dicek admin LAGI di sini,
 * bukan hanya saat tombolnya ditampilkan.
 */
async function handleSessionCallback(ctx: BotContext, parts: string[]): Promise<BotReply> {
  const action = parts[1] ?? ''
  const adminOnly = (what: string): BotReply => ({
    text: '',
    toast: `Khusus admin — ${what}.`,
    showAlert: true,
    skipEdit: true,
  })

  switch (action) {
    case 'pick':
      return await sessionPickerReply(ctx, Number(parts[2]) || 0)

    case 'set': {
      if (!ctx.isAdmin) return adminOnly('mengganti seri aktif')
      const tournamentId = parts[2] ?? ''
      const page = Number(parts[3]) || 0
      const before = await getActiveSession(ctx.provider, ctx.chatId)
      const changed = before?.tournamentId !== tournamentId
      if (!(await setActiveSession(ctx.provider, ctx.chatId, tournamentId))) {
        return { text: '', toast: 'Seri ini sudah tidak terhubung ke chat ini.', showAlert: true, skipEdit: true }
      }
      const name = await getTournamentName(tournamentId)
      const reply = await sessionPickerReply(ctx, page, `Seri aktif: ${name}`)
      if (changed) {
        // Screenshot yang menunggu milik seri sebelumnya — jangan sampai
        // ikut terbaca sebagai hasil match di seri yang baru dipilih.
        await clearPending(ctx.provider, ctx.chatId)
        reply.text +=
          '\n\nℹ️ Seri aktif sudah diganti. Screenshot yang masih menunggu dibuang agar tidak tercampur antar-seri — kirim ulang bila perlu.'
      }
      return reply
    }

    case 'add':
      if (!ctx.isAdmin) return adminOnly('menambah seri')
      return {
        text: ADD_SESSION_TEXT,
        keyboard: [
          [{ text: '✏️ Kirim kode pairing', callback: 's:code' }],
          [{ text: '« Kembali', callback: 's:pick:0' }],
        ],
      }

    case 'code':
      if (!ctx.isAdmin) return adminOnly('menambah seri')
      if (ctx.provider !== 'telegram') return { text: 'Ketik: `/BIND <KODE>`' }
      // Route Telegram mengirim ini sebagai pesan baru bercallback ForceReply
      return {
        text: BIND_PROMPT,
        forceReplyPlaceholder: 'KODE PAIRING',
        toast: 'Ketik kode pairingnya',
        skipEdit: true,
      }

    case 'rm':
      if (!ctx.isAdmin) return adminOnly('melepas seri')
      return await sessionRemoveReply(ctx, Number(parts[2]) || 0)

    case 'rmq': {
      if (!ctx.isAdmin) return adminOnly('melepas seri')
      const tournamentId = parts[2] ?? ''
      const sessions = await listChatSessions(ctx.provider, ctx.chatId)
      const target = sessions.find((s) => s.tournamentId === tournamentId)
      if (!target) {
        return { text: '', toast: 'Seri ini sudah tidak terhubung ke chat ini.', showAlert: true, skipEdit: true }
      }
      const current = sessions.find((s) => s.active)
      return {
        text: [
          `⚠️ Lepas seri *${target.name}* dari chat ini?`,
          target.active
            ? 'Seri lain yang paling baru ditambahkan akan menjadi seri aktif.'
            : `Seri aktif tidak berubah (${current?.name ?? '-'}).`,
          'Draf dan screenshot yang menunggu di seri ini ikut dibatalkan. Seri bisa ditambahkan lagi kapan saja dengan kode pairing baru.',
        ].join('\n'),
        keyboard: [
          [{ text: '🗑️ Ya, lepas', callback: `s:rmk:${tournamentId}` }],
          [{ text: 'Batal', callback: 's:rm:0' }],
        ],
      }
    }

    case 'rmk': {
      if (!ctx.isAdmin) return adminOnly('melepas seri')
      const tournamentId = parts[2] ?? ''
      const name = await getTournamentName(tournamentId)
      const res = await removeChatSession(ctx.provider, ctx.chatId, tournamentId)
      if (!res.removed) {
        return { text: '', toast: 'Seri ini sudah tidak terhubung ke chat ini.', showAlert: true, skipEdit: true }
      }
      await cancelDraftsOfSeries(ctx, tournamentId)
      return await seriesRemovedReply(ctx, name, res.wasActive)
    }

    case 'rma': {
      if (!ctx.isAdmin) return adminOnly('melepas seri')
      const sessions = await listChatSessions(ctx.provider, ctx.chatId)
      return {
        text: [
          `⚠️ Lepas SEMUA seri (${sessions.length}) dari chat ini?`,
          'Semua draf dan screenshot yang menunggu di chat ini ikut dibatalkan. Seri bisa ditambahkan lagi kapan saja dengan kode pairing baru.',
        ].join('\n'),
        keyboard: [
          [{ text: '🗑️ Ya, lepas semua', callback: 's:rmax' }],
          [{ text: 'Batal', callback: 's:pick:0' }],
        ],
      }
    }

    case 'rmax':
      if (!ctx.isAdmin) return adminOnly('melepas seri')
      return await removeAllSessionsReply(ctx)

    default:
      return { text: '', toast: 'Tombol tidak dikenal.', showAlert: true, skipEdit: true }
  }
}

/** Teks /STATUS: seri aktif + semua seri yang terhubung di chat ini */
async function statusReply(ctx: BotContext): Promise<BotReply> {
  const sessions = await listChatSessions(ctx.provider, ctx.chatId)
  const active = sessions.find((s) => s.active) ?? null
  if (!active) return await notConnectedReply(ctx)
  const lines = [`ℹ️ Seri aktif: *${active.name}* (${active.matchCount} match tersimpan).`]
  const [tRow] = await sessionDb
    .select({ rushPoint: tournaments.rushPoint, rushMaxMatch: tournaments.rushMaxMatch })
    .from(tournaments)
    .where(eq(tournaments.id, active.tournamentId))
  const cfg = normalizeRushConfig(tRow ?? {})
  if (cfg.rushPoint >= 10) {
    lines.push(
      `⚡ Sistem: Champion Rush — target ${cfg.rushPoint} poin${cfg.rushMaxMatch > 0 ? ` · batas ${cfg.rushMaxMatch} match` : ' · unlimited match'}.`,
      'Tim yang lolos target langsung JUARA bila meraih Booyah.'
    )
  } else {
    lines.push('ℹ️ Sistem: Biasa — juara ditentukan klasemen poin.')
  }
  if (sessions.length > 1) {
    lines.push(`Total ${sessions.length} seri terhubung di chat ini: ${sessions.map((s) => s.name).join(', ')}.`)
  }
  lines.push(
    'Admin kirim screenshot papan skor (1-2 gambar) → bot baca AI → tekan *✅ Simpan* untuk memasukkan ke klasemen.'
  )
  return {
    text: lines.join('\n'),
    keyboard: [
      [
        { text: '🗂️ Kelola seri', callback: 's:pick:0' },
        { text: '« Menu', callback: 'm:menu' },
      ],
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
    if (action === 'menu') {
      return await menuReply(ctx, 'Menu utama')
    }
    const active = await getActiveSession(ctx.provider, ctx.chatId)
    if (!active) return await notConnectedReply(ctx, 'Belum terhubung ke seri')

    switch (action) {
      case 'klasemen':
        return {
          text: await standingsText(active.tournamentId),
          keyboard: [shareRow(ctx.baseUrl, active.tournamentId), [{ text: '« Menu', callback: 'm:menu' }]],
        }
      case 'match':
        return { text: await matchListText(active.tournamentId), keyboard: [[{ text: '« Menu', callback: 'm:menu' }]] }
      case 'tim':
        return { text: await rosterText(active.tournamentId), keyboard: [[{ text: '« Menu', callback: 'm:menu' }]] }
      case 'status':
        return await statusReply(ctx)
      case 'bantuan':
        return { text: HELP_TEXT, keyboard: [[{ text: '« Menu', callback: 'm:menu' }]] }
      case 'hapus': {
        if (!ctx.isAdmin) return { text: '', toast: 'Khusus admin.', showAlert: true, skipEdit: true }
        const rows = await sessionDb
          .select({ matchNumber: matches.matchNumber })
          .from(matches)
          .where(and(eq(matches.tournamentId, active.tournamentId), isNull(matches.deletedAt)))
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
        return await confirmDeleteKeyboard(active.tournamentId, num)
      }
      case 'delok': {
        if (!ctx.isAdmin) return { text: '', toast: 'Khusus admin.', showAlert: true, skipEdit: true }
        const num = Number(parts[2])
        try {
          await softDeleteMatch(active.tournamentId, num, `bot:${ctx.provider}`)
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

  if (scope === 's') {
    return await handleSessionCallback(ctx, parts)
  }

  // Daftar slot online (peserta & admin) — lihat bot-slots.ts
  if (scope === 'sl') {
    return await handleSlotButton(ctx, parts)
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
  // Daftar slot online: tautan /start daftar_<id>, balasan isian "NamaTeam=Nick",
  // alasan penolakan admin, dan perintah DAFTAR/SLOT. Bukan bagian alur slot → null.
  const slotReply = await handleSlotText(ctx, text)
  if (slotReply) return slotReply

  const cmd = parseCommand(text)
  if (!cmd) return await menuReply(ctx)
  const { name, args } = cmd

  // Menu, daftar seri & ID: bebas akses, bahkan sebelum ada seri yang terhubung
  if (name === 'START' || name === 'BANTUAN' || name === 'HELP') {
    return { text: HELP_TEXT, keyboard: await mainMenuKeyboard(ctx) }
  }
  if (name === 'MENU') {
    return await menuReply(ctx)
  }
  if (name === 'SESI' || name === 'SERI' || name === 'SESSION' || name === 'SESSIONS') {
    return await sessionsCommandReply(ctx, args)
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
  if (adminCommand && !ctx.isAdmin) {
    return { text: ADMIN_ONLY_TEXT }
  }

  if (name === 'BIND' || name === 'PAIR') return await bindReply(ctx, args)

  const active = await getActiveSession(ctx.provider, ctx.chatId)
  if (!active) {
    return await notConnectedReply(ctx)
  }

  switch (name) {
    case 'STATUS':
      return await statusReply(ctx)
    case 'ADDDAFTARTEAM':
    case 'ADDTEAM':
    case 'TAMBAHDAFTARTEAM':
      return { text: await handleAddRosterText(active.tournamentId, args) }
    case 'DAFTARTEAMRESMI':
    case 'DAFTARTIM':
    case 'TEAMRESMI':
    case 'ROSTER':
      return { text: await rosterText(active.tournamentId) }
    case 'KLASAMEN':
    case 'KLASEMEN':
    case 'SKOR':
    case 'STANDINGS':
    case 'PUNTING':
      return {
        text: await standingsText(active.tournamentId),
        keyboard: [shareRow(ctx.baseUrl, active.tournamentId)],
      }
    case 'MATCH':
    case 'MATCHES':
    case 'RIWAYAT':
      return { text: await matchListText(active.tournamentId) }
    case 'UNBIND': {
      const nth = parseMatchNumber(args)
      if (/^(SEMUA|ALL)\b/i.test(args.trim()) || (nth === null && ctx.provider !== 'telegram')) {
        // WhatsApp (tanpa tombol) tanpa nomor = putus semua, seperti perilaku lama
        return await removeAllSessionsReply(ctx)
      }
      if (nth !== null) return await removeNthSessionReply(ctx, nth)
      return await sessionRemoveReply(ctx, 0)
    }
    case 'BATAL': {
      await clearPending(ctx.provider, ctx.chatId)
      // Hanya draf milik seri aktif — draf seri lain tetap menunggu di tombolnya
      const draft = await activeDraft(ctx.provider, ctx.chatId, active.tournamentId)
      if (draft) {
        await claimDraft(draft.id, 'BATAL')
        return { text: '🗑️ Draf dibuang dan screenshot yang menunggu dibersihkan. Tidak ada data masuk klasemen.' }
      }
      return { text: '🗑️ Screenshot yang menunggu dibuang.' }
    }
    case 'SIMPAN':
    case 'SAVE': {
      const draft = await activeDraft(ctx.provider, ctx.chatId, active.tournamentId)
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
        await softDeleteMatch(active.tournamentId, num, `bot:${ctx.provider}`)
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
      return { text: HELP_TEXT, keyboard: await mainMenuKeyboard(ctx) }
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
  const active = await getActiveSession(ctx.provider, ctx.chatId)
  if (!active) {
    return await notConnectedReply(ctx)
  }
  // Caption ADDDAFTARTEAM = gambar daftar tim, bukan papan skor (khusus admin)
  const cap = (caption ?? '').trim()
  if (/^\/?(ADDDAFTARTEAM|ADDTEAM|TAMBAHDAFTARTEAM)\b/i.test(cap)) {
    if (!ctx.isAdmin) return { text: ADMIN_ONLY_TEXT }
    return { text: await handleAddRosterImage(active.tournamentId, imageDataUrl) }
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
    return await createDraft(ctx, active.tournamentId, images, num)
  }
  return {
    text: [
      '📸 Gambar 1 diterima.',
      'Kirim gambar ke-2 untuk diproses otomatis, atau balas `/SIMPAN <nomor match>` untuk memproses dengan 1 gambar ini.',
    ].join('\n'),
  }
}
