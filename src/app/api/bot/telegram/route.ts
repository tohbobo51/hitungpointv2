import { after, NextRequest, NextResponse } from 'next/server'
import {
  answerCallbackQuery,
  editTelegramCaption,
  editTelegramMessage,
  getCachedChatMember,
  sendTelegramMessage,
  sendTelegramPhoto,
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
import { handleSlotProof } from '@/lib/bot-slots'
import { ensureDatabaseSchema } from '@/lib/schema-bootstrap'
import {
  applyPesertaAccess,
  pesertaAdminOnlyText,
  shouldBlockForPeserta,
  PESERTA_HELP_TEXT,
} from '@/lib/bot-access'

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
  const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host') ?? 'warungft.my.id'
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
  first_name?: string
  last_name?: string
  username?: string
}

/** Nama tampilan pengirim untuk catatan admin ("Budi (@budi)") */
function displayNameOf(user: TgUser | undefined): { name?: string; handle?: string } {
  const name = [user?.first_name, user?.last_name].filter(Boolean).join(' ').trim() || undefined
  return { name, handle: user?.username?.trim() || undefined }
}

/**
 * Kirim satu balasan sebagai PESAN BARU (teks, foto dengan caption, atau
 * prompt ForceReply). Mengembalikan message_id, atau null bila gagal.
 */
async function sendReply(chatId: string, reply: BotReply): Promise<number | null> {
  const html = textToTelegramHtml(reply.text)
  if (reply.photo) {
    // Foto yang sudah ada (file_id) lebih cepat; bila ditolak Telegram, unggah ulang dari data URL
    let sent = reply.photo.fileId
      ? await sendTelegramPhoto(
          chatId,
          { fileId: reply.photo.fileId, asDocument: reply.photo.asDocument },
          html,
          reply.keyboard
        )
      : null
    if (!sent && reply.photo.dataUrl) {
      sent = await sendTelegramPhoto(
        chatId,
        { dataUrl: reply.photo.dataUrl, asDocument: reply.photo.asDocument },
        html,
        reply.keyboard
      )
    }
    if (sent && reply.onSent) await reply.onSent({ messageId: sent.messageId, fileId: sent.fileId ?? undefined })
    return sent?.messageId ?? null
  }
  if (reply.forceReplyPlaceholder) {
    return sendTelegramMessage(chatId, html, undefined, { forceReplyPlaceholder: reply.forceReplyPlaceholder })
  }
  return sendTelegramMessage(chatId, html, reply.keyboard)
}

/** Pesan-pesan lanjutan setelah balasan utama (mis. tombol [Batal] setelah prompt ForceReply) */
async function sendFollowUps(chatId: string, reply: BotReply): Promise<void> {
  for (const extra of reply.after ?? []) await sendReply(chatId, extra)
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
  const schema = await ensureDatabaseSchema()
  if (!schema.ok) return NextResponse.json({ error: 'Skema layanan bot belum siap.' }, { status: 503 })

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
        const { name: senderName, handle: senderHandle } = displayNameOf(callback.from)
        const ctx: BotContext = {
          provider: 'telegram',
          chatId,
          senderId,
          senderName,
          senderHandle,
          isPrivate: chatType === 'private',
          isAdmin,
          baseUrl,
        }
        // Pembatas akses: peserta hanya boleh tombol alur Daftar Slot + menu/bantuan.
        // Admin TIDAK pernah diblokir — cek isAdmin ada di dalam shouldBlockForPeserta.
        const data = callback.data as string
        let raw: BotReply
        if (shouldBlockForPeserta(ctx, 'callback', data)) {
          raw = { text: '', toast: 'Khusus admin.', showAlert: true, skipEdit: true }
        } else if (!ctx.isAdmin && data === 'm:bantuan') {
          // Bantuan peserta: tata cara Daftar Slot — tanpa perlu seri terhubung
          raw = { text: PESERTA_HELP_TEXT, keyboard: [[{ text: '« Menu', callback: 'm:menu' }]] }
        } else {
          raw = await handleBotCallback(ctx, data, messageId)
        }
        const result = applyPesertaAccess(ctx, raw)
        // SELALU jawab callback (sekali per id), lalu perbarui pesan
        await answerCallbackQuery(callback.id as string, result.toast, result.showAlert ?? false)
        const html = textToTelegramHtml(result.text)
        if (result.photo || result.forceReplyPlaceholder || result.sendNew) {
          // Foto / prompt ForceReply / pesan baru — tidak bisa menggantikan isi pesan lama
          await sendReply(chatId, result)
        } else if (!result.skipEdit && result.text) {
          if (result.editCaption) {
            await editTelegramCaption(chatId, messageId, html, result.keyboard ?? null)
          } else {
            await editTelegramMessage(chatId, messageId, html, result.keyboard ?? null)
          }
        }
        await sendFollowUps(chatId, result)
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
    const { name: senderName, handle: senderHandle } = displayNameOf(message.from)
    const ctx: BotContext = {
      provider: 'telegram',
      chatId,
      senderId,
      senderName,
      senderHandle,
      isPrivate: chatType === 'private',
      isAdmin,
      baseUrl,
    }
    try {
      const photo = message.photo
      const document = message.document
      const fileId = Array.isArray(photo) && photo.length > 0 ? photo[photo.length - 1]?.file_id : undefined
      const docFileId =
        document && String(document.mime_type ?? '').startsWith('image/') ? document.file_id : undefined
      if (fileId || docFileId) {
        // Foto di chat pribadi bisa berupa BUKTI PEMBAYARAN daftar slot — diperiksa
        // lebih dulu tanpa mengunduh gambar (file_id sudah cukup).
        const proofFileId = fileId ?? docFileId ?? ''
        const slotReply = await handleSlotProof(ctx, {
          fileId: proofFileId,
          asDocument: !fileId && Boolean(docFileId),
        })
        if (slotReply) {
          const safe = applyPesertaAccess(ctx, slotReply)
          await sendReply(chatId, safe)
          await sendFollowUps(chatId, safe)
          return
        }
        const dataUrl = await downloadTelegramFile(proofFileId)
        const reply = applyPesertaAccess(ctx, await handleBotPhoto(ctx, dataUrl, message.caption))
        const sentId = await sendReply(chatId, reply)
        await sendFollowUps(chatId, reply)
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
        const text = isPairingCodeReply ? `BIND ${message.text}` : message.text
        // Pembatas akses: perintah panitia ditolak sebelum masuk logika bot (admin bebas)
        const raw: BotReply = shouldBlockForPeserta(ctx, 'text', text)
          ? { text: pesertaAdminOnlyText('telegram') }
          : await handleBotText(ctx, text)
        const reply = applyPesertaAccess(ctx, raw)
        await sendReply(chatId, reply)
        await sendFollowUps(chatId, reply)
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
