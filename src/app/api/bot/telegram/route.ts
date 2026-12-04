import { after, NextRequest, NextResponse } from 'next/server'
import { botProviderConfigured, downloadTelegramFile, handleBotPhoto, handleBotText, sendBotMessage } from '@/lib/bot'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

/**
 * POST /api/bot/telegram — webhook Telegram Bot API.
 * Set env: TELEGRAM_BOT_TOKEN (wajib), TELEGRAM_WEBHOOK_SECRET (opsional).
 * Set webhook: https://api.telegram.org/bot<TOKEN>/setWebhook?url=<DOMAIN>/api/bot/telegram
 */
export async function POST(request: NextRequest) {
  if (!botProviderConfigured('telegram')) {
    return NextResponse.json({ error: 'TELEGRAM_BOT_TOKEN belum diisi di environment.' }, { status: 503 })
  }
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET
  if (secret && request.headers.get('x-telegram-bot-api-secret-token') !== secret) {
    return NextResponse.json({ error: 'Secret token tidak valid.' }, { status: 401 })
  }

  let update: Record<string, unknown>
  try {
    update = (await request.json()) as Record<string, unknown>
  } catch {
    return NextResponse.json({ ok: true })
  }

  const message = (update?.message ?? update?.edited_message) as Record<string, unknown> | undefined
  const chat = message?.chat as { id?: number | string } | undefined
  if (!message || chat?.id === undefined || chat.id === null) {
    return NextResponse.json({ ok: true })
  }
  const chatId = String(chat.id)
  const caption = typeof message.caption === 'string' ? message.caption : undefined

  const work = async () => {
    try {
      const photo = message.photo as Array<{ file_id?: string }> | undefined
      const document = message.document as { file_id?: string; mime_type?: string } | undefined
      if (Array.isArray(photo) && photo.length > 0) {
        const best = photo[photo.length - 1]
        if (best?.file_id) {
          const dataUrl = await downloadTelegramFile(best.file_id)
          const reply = await handleBotPhoto('telegram', chatId, dataUrl, caption)
          await sendBotMessage('telegram', chatId, reply)
        }
      } else if (document && String(document.mime_type ?? '').startsWith('image/') && document.file_id) {
        const dataUrl = await downloadTelegramFile(document.file_id)
        const reply = await handleBotPhoto('telegram', chatId, dataUrl, caption)
        await sendBotMessage('telegram', chatId, reply)
      } else if (typeof message.text === 'string') {
        const reply = await handleBotText('telegram', chatId, message.text)
        await sendBotMessage('telegram', chatId, reply)
      }
    } catch (error) {
      console.error('Telegram bot error:', error)
      try {
        await sendBotMessage('telegram', chatId, '⚠️ Terjadi kesalahan internal. Coba lagi beberapa saat.')
      } catch {
        // senyap
      }
    }
  }

  // Balas 200 dulu supaya Telegram tidak mengirim ulang update, proses di belakang
  after(work)
  return NextResponse.json({ ok: true })
}
