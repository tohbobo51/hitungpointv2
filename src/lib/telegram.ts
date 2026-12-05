// ============================================================
// Helper Telegram Bot API — dipakai webhook bot + panel admin.
// Semua teks ke Telegram dikirim dengan parse_mode HTML; teks
// sumber ditulis gaya WhatsApp (*tebal*, `kode`) lalu dikonversi
// di sini SETELAH di-escape, jadi nama tim/pemain aman.
// ============================================================

const API_BASE = 'https://api.telegram.org'

export interface TgButton {
  text: string
  /** callback_data (maksimal 64 byte) */
  callback?: string
  /** URL biasa (mis. tautan web / wa.me) */
  url?: string
  /** Web App URL — hanya berfungsi di chat pribadi */
  webApp?: string
}

export type TgKeyboard = TgButton[][]

export interface TgApiResult<T = unknown> {
  ok: boolean
  result?: T
  description?: string
  error_code?: number
}

/** Panggil satu method Telegram Bot API. Mengembalikan respons mentah. */
export async function tgApi<T = unknown>(
  method: string,
  payload: Record<string, unknown>
): Promise<TgApiResult<T>> {
  const token = process.env.TELEGRAM_BOT_TOKEN
  if (!token) return { ok: false, description: 'TELEGRAM_BOT_TOKEN belum diisi' }
  try {
    const res = await fetch(`${API_BASE}/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(30_000),
    })
    return (await res.json()) as TgApiResult<T>
  } catch (error) {
    return { ok: false, description: error instanceof Error ? error.message : String(error) }
  }
}

function inlineKeyboard(keyboard?: TgKeyboard | null) {
  if (!keyboard || keyboard.length === 0) return undefined
  return {
    inline_keyboard: keyboard.map((row) =>
      row.map((b) => {
        if (b.callback) return { text: b.text, callback_data: b.callback.slice(0, 64) }
        if (b.url) return { text: b.text, url: b.url }
        if (b.webApp) return { text: b.text, web_app: { url: b.webApp } }
        return { text: b.text, callback_data: 'noop' }
      })
    ),
  }
}

export function escapeHtml(text: string): string {
  return String(text ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/**
 * Ubah teks gaya WhatsApp (*tebal*, `kode`) menjadi HTML Telegram yang aman.
 * Karakter < > & di-escape dulu, JADI tag asli dari nama tim tidak mungkin
 * lolos sebagai HTML. Teks WhatsApp asli TIDAK diubah (tanpa tag HTML).
 */
export function textToTelegramHtml(text: string): string {
  const escaped = escapeHtml(text)
  const out: string[] = []
  // Bungkus `...` jadi <code> lalu *...* jadi <b> (baris demi baris agar sederhana)
  const parts = escaped.split(/(`[^`\n]+`|\*[^*\n]+\*)/g)
  for (const part of parts) {
    if (!part) continue
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      out.push(`<code>${part.slice(1, -1)}</code>`)
    } else if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      out.push(`<b>${part.slice(1, -1)}</b>`)
    } else {
      out.push(part)
    }
  }
  return out.join('')
}

/**
 * Kirim pesan teks baru (HTML + tombol opsional). Mengembalikan message_id.
 * forceReplyPlaceholder terisi = pesan dikirim dengan ForceReply (Telegram
 * menampilkan kolom balasan khusus di atas keyboard) — dipakai alur
 * "Tambah seri"; tidak bisa digabung dengan inline keyboard.
 */
export async function sendTelegramMessage(
  chatId: string,
  text: string,
  keyboard?: TgKeyboard,
  options?: { forceReplyPlaceholder?: string }
): Promise<number | null> {
  const inline = inlineKeyboard(keyboard)
  // ForceReply (objek "ForceReply" Bot API): force_reply: true + placeholder 1-64 karakter
  const markup = options?.forceReplyPlaceholder
    ? { force_reply: true, input_field_placeholder: options.forceReplyPlaceholder.slice(0, 64) }
    : inline
  const res = await tgApi<{ message_id: number }>('sendMessage', {
    chat_id: chatId,
    text: text.slice(0, 4000),
    parse_mode: 'HTML',
    link_preview_options: { is_disabled: true },
    ...(markup ? { reply_markup: markup } : {}),
  })
  if (!res.ok) {
    console.error('sendMessage gagal:', res.description)
    return null
  }
  return res.result?.message_id ?? null
}

/** Edit teks pesan (HTML + tombol opsional). Aman dipanggil ulang. */
export async function editTelegramMessage(
  chatId: string,
  messageId: number,
  text: string,
  keyboard?: TgKeyboard | null
): Promise<void> {
  const res = await tgApi('editMessageText', {
    chat_id: chatId,
    message_id: messageId,
    text: text.slice(0, 4000),
    parse_mode: 'HTML',
    link_preview_options: { is_disabled: true },
    ...(inlineKeyboard(keyboard) ? { reply_markup: inlineKeyboard(keyboard) } : {}),
  })
  if (!res.ok && res.description && !/message is not modified/i.test(res.description)) {
    console.error('editMessageText gagal:', res.description)
  }
}

/** Hapus (keyboard=null) atau ganti tombol pesan */
export async function setTelegramKeyboard(
  chatId: string,
  messageId: number,
  keyboard?: TgKeyboard | null
): Promise<void> {
  const res = await tgApi('editMessageReplyMarkup', {
    chat_id: chatId,
    message_id: messageId,
    ...(keyboard ? { reply_markup: inlineKeyboard(keyboard) } : { reply_markup: { inline_keyboard: [] } }),
  })
  if (!res.ok && res.description && !/message is not modified/i.test(res.description)) {
    console.error('editMessageReplyMarkup gagal:', res.description)
  }
}

/** Wajib dipanggil untuk SETIAP callback_query (sekali per id) */
export async function answerCallbackQuery(id: string, text?: string, showAlert = false): Promise<void> {
  await tgApi('answerCallbackQuery', {
    callback_query_id: id,
    ...(text ? { text: text.slice(0, 200), show_alert: showAlert } : {}),
  })
}

/** ID admin Telegram dari env TELEGRAM_ADMIN_IDS (dipisah koma, titik koma, atau spasi) */
export function getTelegramAdminIds(): string[] {
  return (process.env.TELEGRAM_ADMIN_IDS ?? '')
    .split(/[\s,;]+/)
    .map((s) => s.trim())
    .filter(Boolean)
}

let botUsernameCache: string | undefined

/**
 * Username bot tanpa "@" — untuk tombol tautan "buka chat pribadi bot"
 * (https://t.me/<username>?start=...). Diisi dari env TELEGRAM_BOT_USERNAME
 * bila ada; kalau tidak, ditanyakan sekali ke Telegram (getMe) lalu di-cache.
 */
export async function getBotUsername(): Promise<string | null> {
  const fromEnv = (process.env.TELEGRAM_BOT_USERNAME ?? '').trim().replace(/^@/, '')
  if (fromEnv) return fromEnv
  if (botUsernameCache !== undefined) return botUsernameCache
  const res = await tgApi<{ username?: string }>('getMe', {})
  if (!res.ok) return null // gagal sementara → jangan di-cache
  botUsernameCache = res.result?.username ?? ''
  return botUsernameCache || null
}

interface TgSentMessage {
  message_id?: number
  photo?: Array<{ file_id?: string }>
  document?: { file_id?: string }
}

/**
 * Kirim foto ke sebuah chat, dengan caption (HTML) dan tombol opsional.
 * fileId = foto yang sudah ada di server Telegram (tanpa unggah ulang);
 * dataUrl = unggah baru. Bila kirim dengan fileId ditolak Telegram dan
 * dataUrl tersedia, diunggah ulang otomatis.
 * Mengembalikan message_id dan file_id hasil unggahan.
 */
export async function sendTelegramPhoto(
  chatId: string,
  photo: { fileId?: string | null; dataUrl?: string | null; asDocument?: boolean },
  caption: string,
  keyboard?: TgKeyboard | null
): Promise<{ messageId: number; fileId: string | null } | null> {
  const asDocument = Boolean(photo.asDocument)
  const method = asDocument ? 'sendDocument' : 'sendPhoto'
  const field = asDocument ? 'document' : 'photo'
  const markup = inlineKeyboard(keyboard)
  const common = {
    chat_id: chatId,
    ...(caption ? { caption: caption.slice(0, 1024), parse_mode: 'HTML' } : {}),
    ...(markup ? { reply_markup: markup } : {}),
  }

  if (photo.fileId) {
    const res = await tgApi<TgSentMessage>(method, { ...common, [field]: photo.fileId })
    if (res.ok && res.result?.message_id) {
      return { messageId: res.result.message_id, fileId: pickSentFileId(res.result) }
    }
    console.error(`${method} (file_id) gagal:`, res.description)
    if (!photo.dataUrl) return null
  }
  if (!photo.dataUrl) return null

  const token = process.env.TELEGRAM_BOT_TOKEN
  if (!token) return null
  try {
    const comma = photo.dataUrl.indexOf(',')
    const mime = /^data:([^;]+);/.exec(photo.dataUrl.slice(0, comma))?.[1] || 'image/jpeg'
    const bytes = Buffer.from(photo.dataUrl.slice(comma + 1), 'base64')
    const form = new FormData()
    form.set('chat_id', chatId)
    if (caption) {
      form.set('caption', caption.slice(0, 1024))
      form.set('parse_mode', 'HTML')
    }
    if (markup) form.set('reply_markup', JSON.stringify(markup))
    form.append(field, new Blob([new Uint8Array(bytes)], { type: mime }), asDocument ? 'bukti.jpg' : 'qris.jpg')
    const res = await fetch(`${API_BASE}/bot${token}/${method}`, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(60_000),
    })
    const json = (await res.json()) as TgApiResult<TgSentMessage>
    if (!json.ok || !json.result?.message_id) {
      console.error(`${method} (unggah) gagal:`, json.description)
      return null
    }
    return { messageId: json.result.message_id, fileId: pickSentFileId(json.result) }
  } catch (error) {
    console.error(`${method} (unggah) error:`, error instanceof Error ? error.message : error)
    return null
  }
}

function pickSentFileId(message: TgSentMessage): string | null {
  if (Array.isArray(message.photo) && message.photo.length > 0) {
    return message.photo[message.photo.length - 1]?.file_id ?? null
  }
  return message.document?.file_id ?? null
}

/**
 * Edit caption pesan foto — dipakai memperbarui pesan bukti pembayaran
 * setelah admin memutuskan (keyboard null = hapus tombolnya).
 */
export async function editTelegramCaption(
  chatId: string,
  messageId: number,
  caption: string,
  keyboard?: TgKeyboard | null
): Promise<void> {
  const markup = keyboard ? inlineKeyboard(keyboard) : { inline_keyboard: [] }
  const res = await tgApi('editMessageCaption', {
    chat_id: chatId,
    message_id: messageId,
    caption: caption.slice(0, 1024),
    parse_mode: 'HTML',
    reply_markup: markup,
  })
  if (!res.ok && res.description && !/message is not modified/i.test(res.description)) {
    console.error('editMessageCaption gagal:', res.description)
  }
}

export interface ChatMemberStatus {
  status: string
}

/** Status anggota chat — dipakai untuk cek admin grup */
export async function getChatMember(chatId: string, userId: string): Promise<string | null> {
  const res = await tgApi<ChatMemberStatus>('getChatMember', {
    chat_id: chatId,
    user_id: Number(userId),
  })
  return res.ok ? (res.result?.status ?? null) : null
}

// Cache status anggota 60 detik agar webhook tidak memanggil getChatMember
// setiap pesan (batas API Telegram).
const memberCache = new Map<string, { status: string | null; at: number }>()
const MEMBER_CACHE_MS = 60_000

export async function getCachedChatMember(chatId: string, userId: string): Promise<string | null> {
  const key = `${chatId}:${userId}`
  const hit = memberCache.get(key)
  if (hit && Date.now() - hit.at < MEMBER_CACHE_MS) return hit.status
  const status = await getChatMember(chatId, userId)
  memberCache.set(key, { status, at: Date.now() })
  if (memberCache.size > 500) {
    // buang entri tertua agar cache tidak tumbuh tanpa batas
    const oldest = memberCache.keys().next().value
    if (oldest) memberCache.delete(oldest)
  }
  return status
}

export interface TelegramWebhookInfo {
  url?: string
  pending_update_count?: number
  last_error_message?: string
  secret_token_set?: boolean
}

/** Pasang webhook + secret token + allowed_updates + menu perintah */
export async function setupTelegramWebhook(domain: string): Promise<{ ok: boolean; error?: string; info?: TelegramWebhookInfo }> {
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET
  if (!secret) return { ok: false, error: 'TELEGRAM_WEBHOOK_SECRET belum diisi di Vercel.' }
  const url = `${domain.replace(/\/$/, '')}/api/bot/telegram`
  const res = await tgApi('setWebhook', {
    url,
    secret_token: secret,
    allowed_updates: ['message', 'callback_query'],
    drop_pending_updates: false,
  })
  if (!res.ok) return { ok: false, error: `setWebhook gagal: ${res.description ?? '?'}` }
  // Daftarkan menu perintah agar muncul tombol / di aplikasi Telegram
  await tgApi('setMyCommands', { commands: TELEGRAM_COMMANDS })
  const info = await tgApi<TelegramWebhookInfo>('getWebhookInfo', {})
  return { ok: true, info: info.result }
}

export const TELEGRAM_COMMANDS = [
  { command: 'start', description: 'Menu utama bot' },
  { command: 'sesi', description: 'Daftar seri terhubung & ganti seri aktif' },
  { command: 'bind', description: 'Tambah seri ke chat ini (kode pairing)' },
  { command: 'klasemen', description: 'Klasemen sementara seri aktif' },
  { command: 'match', description: 'Daftar match yang tersimpan' },
  { command: 'daftartim', description: 'Daftar tim resmi + pemain' },
  { command: 'daftar', description: 'Daftar slot online: pilih jadwal & cara bayar' },
  { command: 'status', description: 'Seri aktif & daftar seri terhubung' },
  { command: 'id', description: 'Tampilkan ID Telegram kamu' },
  { command: 'bantuan', description: 'Cara pakai bot' },
]

// ID resmi Telegram untuk "GroupAnonymousBot" — pesan admin anonim di grup
export const TELEGRAM_ANON_BOT_ID = '1087968824'
