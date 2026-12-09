import { NextRequest, NextResponse } from 'next/server'
import { getAdminSession } from '@/lib/auth'
import { tgApi, setupTelegramWebhook, type TelegramWebhookInfo } from '@/lib/telegram'

export const dynamic = 'force-dynamic'

/**
 * POST /api/bot/telegram/webhook — pasang webhook + menu perintah (admin).
 * Body opsional: { "domain": "https://hitungpointv2.vercel.app" }.
 * Tanpa domain, otomatis pakai domain asal request (x-forwarded-host).
 * Wajib env: TELEGRAM_BOT_TOKEN + TELEGRAM_WEBHOOK_SECRET.
 */
export async function POST(request: NextRequest) {
  if (!(await getAdminSession())) {
    return NextResponse.json({ error: 'Akses ditolak. Silakan login.' }, { status: 401 })
  }
  let domain = ''
  try {
    const body = (await request.json()) as { domain?: string }
    domain = String(body?.domain ?? '').trim()
  } catch {
    // body boleh kosong
  }
  if (!domain) {
    const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host') ?? ''
    const proto = request.headers.get('x-forwarded-proto') ?? 'https'
    domain = host ? `${proto}://${host}` : ''
  }
  if (!domain || !/^https?:\/\//.test(domain)) {
    return NextResponse.json({ error: 'Domain tidak valid.' }, { status: 400 })
  }

  const result = await setupTelegramWebhook(domain)
  if (!result.ok) {
    return NextResponse.json({ error: result.error ?? 'Gagal memasang webhook.' }, { status: 400 })
  }
  return NextResponse.json({
    ok: true,
    webhookUrl: `${domain.replace(/\/$/, '')}/api/bot/telegram`,
    info: result.info ?? null,
  })
}

/** GET — info webhook saat ini (admin) untuk ditampilkan di panel */
export async function GET() {
  if (!(await getAdminSession())) {
    return NextResponse.json({ error: 'Akses ditolak. Silakan login.' }, { status: 401 })
  }
  if (!process.env.TELEGRAM_BOT_TOKEN) {
    return NextResponse.json({ configured: false })
  }
  const res = await tgApi<TelegramWebhookInfo>('getWebhookInfo', {})
  if (!res.ok) {
    return NextResponse.json({ configured: false, error: res.description })
  }
  return NextResponse.json({ configured: true, info: res.result ?? null })
}
