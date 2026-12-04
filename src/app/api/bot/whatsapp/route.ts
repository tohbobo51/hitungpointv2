import { after, NextRequest, NextResponse } from 'next/server'
import { botProviderConfigured, downloadWhatsAppMedia, handleBotPhoto, handleBotText, sendBotMessage } from '@/lib/bot'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

/**
 * WhatsApp Cloud API webhook.
 * Set env: WHATSAPP_TOKEN, WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_VERIFY_TOKEN (untuk verifikasi webhook).
 */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams
  const mode = params.get('hub.mode')
  const token = params.get('hub.verify_token')
  const challenge = params.get('hub.challenge') ?? ''
  if (mode === 'subscribe' && token && token === process.env.WHATSAPP_VERIFY_TOKEN) {
    return new Response(challenge, { status: 200 })
  }
  return new Response('Forbidden', { status: 403 })
}

interface WaMessage {
  from?: string
  type?: string
  text?: { body?: string }
  image?: { id?: string; caption?: string }
  button?: { text?: string }
}

export async function POST(request: NextRequest) {
  if (!botProviderConfigured('whatsapp')) {
    return NextResponse.json({ error: 'WHATSAPP_TOKEN / WHATSAPP_PHONE_NUMBER_ID belum diisi di environment.' }, { status: 503 })
  }

  let body: { entry?: Array<{ changes?: Array<{ value?: { messages?: WaMessage[] } }> }> }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ ok: true })
  }

  const messages = body?.entry?.[0]?.changes?.[0]?.value?.messages
  if (!Array.isArray(messages) || messages.length === 0) {
    return NextResponse.json({ ok: true })
  }
  const message = messages[messages.length - 1]
  const chatId = String(message.from ?? '')
  if (!chatId) return NextResponse.json({ ok: true })

  const work = async () => {
    try {
      if (message.type === 'image' && message.image?.id) {
        const dataUrl = await downloadWhatsAppMedia(message.image.id)
        const reply = await handleBotPhoto('whatsapp', chatId, dataUrl, message.image.caption)
        await sendBotMessage('whatsapp', chatId, reply)
      } else if (message.type === 'text' && message.text?.body) {
        const reply = await handleBotText('whatsapp', chatId, message.text.body)
        await sendBotMessage('whatsapp', chatId, reply)
      } else if (message.type === 'button' && message.button?.text) {
        const reply = await handleBotText('whatsapp', chatId, message.button.text)
        await sendBotMessage('whatsapp', chatId, reply)
      }
    } catch (error) {
      console.error('WhatsApp bot error:', error)
      try {
        await sendBotMessage('whatsapp', chatId, '⚠️ Terjadi kesalahan internal. Coba lagi beberapa saat.')
      } catch {
        // senyap
      }
    }
  }

  after(work)
  return NextResponse.json({ ok: true })
}
