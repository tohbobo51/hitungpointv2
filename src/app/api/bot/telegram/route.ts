import { after, NextRequest, NextResponse } from 'next/server'
import {
  answerCallbackQuery,
  editTelegramMessage,
  getCachedChatMember,
  sendTelegramMessage,
  textToTelegramHtml,
  TELEGRAM_ANON_BOT_ID,
} from '@/lib/telegram'
import {
  BIND_PROMPT_MARKER,
  botProviderConfigured,
  downloadTelegramFile,
  handleBotCallback,
  handleBotPhoto,
  handleBotText,
  setDraftMessageId,
  type BotContext,
  type BotReply,
} from '@/lib/bot'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

/**
 * POST /api/bot/telegram — webhook Telegram Bot API.
 * Env WAJIB: TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET.
 * Pasang webhook lewat tombol "Pasang Webhook" di panel admin web
 * (setWebhook + secret_token + allowed_updates + menu perintah).
 */

/** Derive base URL web dari request (dipakai tombol Edit di web & share) */
function baseUrlOf(request: NextRequest): string {
  const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host') ?? 'hitungpointv2.vercel.app'
  const proto = request.headers.get('x-forwarded-proto') ?? (host.startsWith('localhost') ? 'http' : 'https')
  return `${proto}://${host}`
}

/**
 * Admin Telegram = ID di env TELEGRAM_ADMIN_IDS, admin grup terhubung
 * (getChatMember, di-cache 60 detik), atau admin anonim (kirim sebagai
 * grup). Di chat pribadi hanya env TELEGRAM_ADMIN_IDS yang dihitung.
 */
async function isTelegramAdmin(
  chatId: string,
  chatType: 'private' | 'group',
  senderId: string | undefined,
  anonymousAdmin: boolean
): Promise<boolean> {
  const ids = (process.env.TELEGRAM_ADMIN_IDS ?? '')
    .split(/[\s,;]+/)
    .map((s) => s.trim())
    .filter(Boolean)
  if (senderId && ids.includes(senderId)) return true
  if (anonymousAdmin) return true
  if (chatType !== 'private' && senderId) {
    const status = await getCachedChatMember(chatId, senderId)
    return status === 'administrator' || status === 'creator'
  }
  return false
}

interface TgChat {
  id?: number | string
  type?: string
}
interface TgUser {
  id?: number | string
  is_bot?: boolean
}

async function deliverReply(chatId: string, reply: BotReply): Promise<number | null> {
  return sendTelegramMessage(chatId, textToTelegramHtml(reply.text), reply.keyboard)
}

export async function POST(request: NextRequest) {
  if (!botProviderConfigured('telegram')) {
    return NextResponse.json({ error: 'TELEGRAM_BOT_TOKEN belum diisi di environment.' }, { status: 503 })
  }
  // Secret webhook WAJIB — tanpa ini Telegram/penyusup tidak boleh memanggil
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET
  if (!secret) {
    return NextResponse.json(
      { error: 'TELEGRAM_WEBHOOK_SECRET belum diisi. Isi env di Vercel lalu tekan tombol "Pasang Webhook".' },
      { status: 503 }
    )
  }
  if (request.headers.get('x-telegram-bot-api-secret-token') !== secret) {
    return NextResponse.json({ error: 'Secret token tidak valid.' }, { status: 401 })
  }

  let update: Record<string, unknown>
  try {
    update = (await request.json()) as Record<string, unknown>
  } catch {
    return NextResponse.json({ ok: true })
  }

  // edited_message = pesan yang diedit → TIDAK menjalankan ulang perintah
  if (update?.edited_message || update?.edited_channel_post) {
    return NextResponse.json({ ok: true })
  }

  const baseUrl = baseUrlOf(request)

  // ---------- callback_query (tombol) ----------
  const callback = update?.callback_query as
    | {
        id?: string
        data?: string
        from?: TgUser
        message?: { message_id?: number; chat?: TgChat; sender_chat?: { id?: number | string } }
      }
    | undefined
  if (callback?.id && typeof callback.data === 'string') {
    const chat = callback.message?.chat
    const chatId = chat?.id !== undefined && chat?.id !== null ? String(chat.id) : null
    if (!chatId || !callback.message?.message_id) {
      // Tombol tanpa konteks pesan (terlalu lama) → cukup dijawab
      await answerCallbackQuery(callback.id, 'Tombol sudah tidak berlaku.', true)
      return NextResponse.json({ ok: true })
    }
    const chatType = chat?.type === 'private' ? 'private' : 'group'
    const senderId = callback.from?.id !== undefined ? String(callback.from.id) : undefined
    const anonymousAdmin =
      senderId === TELEGRAM_ANON_BOT_ID ||
      (callback.message?.sender_chat?.id !== undefined &&
        String(callback.message.sender_chat.id) === chatId)
    const isAdmin = await isTelegramAdmin(chatId, chatType, senderId, anonymousAdmin)
    const messageId = callback.message.message_id

    const work = async () => {
      try {
        const ctx: BotContext = {
          provider: 'telegram',
          chatId,
          senderId,
          isPrivate: chatType === 'private',
          isAdmin,
          baseUrl,
        }
        const result = await handleBotCallback(ctx, callback.data as string, messageId)
        // SELALU jawab callback (sekali per id), lalu edit pesan
        await answerCallbackQuery(callback.id as string, result.toast, result.showAlert ?? false)
        if (result.forceReplyPlaceholder) {
          // "Tambah seri": kirim pesan BARU dengan ForceReply — admin tinggal
          // mengetik kode pairing tanpa perlu mengetik /BIND
          await sendTelegramMessage(chatId, textToTelegramHtml(result.text), undefined, {
            forceReplyPlaceholder: result.forceReplyPlaceholder,
          })
        } else if (!result.skipEdit && result.text) {
          await editTelegramMessage(chatId, messageId, textToTelegramHtml(result.text), result.keyboard ?? null)
        }
      } catch (error) {
        console.error('Telegram bot callback error:', error)
        await answerCallbackQuery(callback.id as string, 'Terjadi kesalahan internal. Coba lagi.', true).catch(() => {})
      }
    }
    after(work)
    return NextResponse.json({ ok: true })
  }

  // ---------- message (teks / foto) ----------
  const message = update?.message as
    | {
        text?: string
        caption?: string
        photo?: Array<{ file_id?: string }>
        document?: { file_id?: string; mime_type?: string }
        chat?: TgChat
        from?: TgUser
        sender_chat?: { id?: number | string }
        /** Pesan yang dibalas user (dipakai mengenali balasan ke prompt kode pairing) */
        reply_to_message?: { message_id?: number; from?: TgUser; text?: string }
      }
    | undefined
  const chat = message?.chat
  const chatId = chat?.id !== undefined && chat?.id !== null ? String(chat.id) : null
  if (!message || !chatId) {
    return NextResponse.json({ ok: true })
  }
  const chatType = chat?.type === 'private' ? 'private' : 'group'
  const senderId = message.from?.id !== undefined ? String(message.from.id) : undefined
  const anonymousAdmin =
    senderId === TELEGRAM_ANON_BOT_ID ||
    (message.sender_chat?.id !== undefined && String(message.sender_chat.id) === chatId)
  const isAdmin = await isTelegramAdmin(chatId, chatType, senderId, anonymousAdmin)

  const work = async () => {
    const ctx: BotContext = {
      provider: 'telegram',
      chatId,
      senderId,
      isPrivate: chatType === 'private',
      isAdmin,
      baseUrl,
    }
    try {
      const photo = message.photo
      const document = message.document
      if (Array.isArray(photo) && photo.length > 0) {
        const best = photo[photo.length - 1]
        if (best?.file_id) {
          const dataUrl = await downloadTelegramFile(best.file_id)
          const reply = await handleBotPhoto(ctx, dataUrl, message.caption)
          const sentId = await deliverReply(chatId, reply)
          if (reply.draftId && sentId) await setDraftMessageId(reply.draftId, sentId)
        }
      } else if (document && String(document.mime_type ?? '').startsWith('image/') && document.file_id) {
        const dataUrl = await downloadTelegramFile(document.file_id)
        const reply = await handleBotPhoto(ctx, dataUrl, message.caption)
        const sentId = await deliverReply(chatId, reply)
        if (reply.draftId && sentId) await setDraftMessageId(reply.draftId, sentId)
      } else if (typeof message.text === 'string') {
        // Balasan ke pesan bot "🔐 Kirim kode pairing …" = perintah BIND.
        // Hanya balasan ke pesan DARI BOT dengan awalan itu yang dihitung,
        // jadi anggota biasa yang mengetik teks lain tetap diproses normal.
        const replied = message.reply_to_message
        const isPairingCodeReply =
          replied?.from?.is_bot === true &&
          typeof replied.text === 'string' &&
          replied.text.startsWith(BIND_PROMPT_MARKER)
        const reply = await handleBotText(ctx, isPairingCodeReply ? `BIND ${message.text}` : message.text)
        await deliverReply(chatId, reply)
      }
    } catch (error) {
      console.error('Telegram bot error:', error)
      try {
        await sendTelegramMessage(chatId, textToTelegramHtml('⚠️ Terjadi kesalahan internal. Coba lagi beberapa saat.'))
      } catch {
        // senyap
      }
    }
  }

  // Balas 200 dulu supaya Telegram tidak mengirim ulang update, proses di belakang
  after(work)
  return NextResponse.json({ ok: true })
}
