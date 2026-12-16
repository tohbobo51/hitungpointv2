import { after, NextRequest, NextResponse } from 'next/server'
import { botProviderConfigured, downloadWhatsAppMedia, handleBotPhoto, handleBotText, sendBotMessage, type BotContext, type BotReply } from '@/lib/bot'
import { applyPesertaAccess, pesertaAdminOnlyText, shouldBlockForPeserta } from '@/lib/bot-access'
import { ensureDatabaseSchema } from '@/lib/schema-bootstrap'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

/**
 * WhatsApp Cloud API webhook.
 * Set env: WHATSAPP_TOKEN, WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_VERIFY_TOKEN (untuk verifikasi webhook).
 * Opsional: WHATSAPP_ADMIN_NUMBERS (daftar nomor admin dipisah koma).
 *   - Diisi  → perintah/tombol pengubah data hanya untuk nomor tersebut.
 *   - Kosong → perilaku lama (chat terikat BIND dipercaya) sampai Tahap 3.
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

function baseUrlOf(request: NextRequest): string {
  const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host') ?? 'warungft.my.id'
  const proto = request.headers.get('x-forwarded-proto') ?? (host.startsWith('localhost') ? 'http' : 'https')
  return `${proto}://${host}`
}

export async function POST(request: NextRequest) {
  if (!botProviderConfigured('whatsapp')) {
    return NextResponse.json({ error: 'WHATSAPP_TOKEN / WHATSAPP_PHONE_NUMBER_ID belum diisi di environment.' }, { status: 503 })
  }
  const schema = await ensureDatabaseSchema()
  if (!schema.ok) return NextResponse.json({ error: 'Skema layanan bot belum siap.' }, { status: 503 })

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

  const adminNumbers = (process.env.WHATSAPP_ADMIN_NUMBERS ?? '')
    .split(/[\s,;]+/)
    .map((s) => s.trim())
    .filter(Boolean)
  const isAdmin = adminNumbers.length > 0 ? adminNumbers.includes(chatId) : true

  const ctx: BotContext = {
    provider: 'whatsapp',
    chatId,
    senderId: chatId,
    isPrivate: true,
    isAdmin,
    baseUrl: baseUrlOf(request),
  }

  const send = async (reply: BotReply) => {
    // WhatsApp Cloud API: kirim teks polos (tanpa tag HTML, tanpa tombol)
    await sendBotMessage('whatsapp', chatId, reply.text)
  }

  const work = async () => {
    try {
      if (message.type === 'image' && message.image?.id) {
        const dataUrl = await downloadWhatsAppMedia(message.image.id)
        const reply = applyPesertaAccess(ctx, await handleBotPhoto(ctx, dataUrl, message.image.caption))
        await send(reply)
      } else if (message.type === 'text' && message.text?.body) {
        const raw: BotReply = shouldBlockForPeserta(ctx, 'text', message.text.body)
          ? { text: pesertaAdminOnlyText('whatsapp') }
          : await handleBotText(ctx, message.text.body)
        await send(applyPesertaAccess(ctx, raw))
      } else if (message.type === 'button' && message.button?.text) {
        const raw: BotReply = shouldBlockForPeserta(ctx, 'text', message.button.text)
          ? { text: pesertaAdminOnlyText('whatsapp') }
          : await handleBotText(ctx, message.button.text)
        await send(applyPesertaAccess(ctx, raw))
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
