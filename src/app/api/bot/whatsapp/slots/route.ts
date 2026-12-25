import { timingSafeEqual } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { createBotPayment } from '@/lib/bot-payment'
import { attachProof, describeAvailability, expireStaleRegistrations, getSchedule, getSlotConfig, listMyRegistrations, listSchedules, normalizeWhatsappNumber, parseTeamInput, registerSlot, SlotError } from '@/lib/slot-service'
import { notifyAdminsOfProof } from '@/lib/bot-slots'
import { ensureDatabaseSchema } from '@/lib/schema-bootstrap'
import { publicRegistrationView } from '@/app/api/slots/_shared'
import { reconcileBinderPayForUser } from '@/lib/binderpay-reconcile'

export const dynamic = 'force-dynamic'

function authorized(request: NextRequest): boolean {
  const expected = process.env.BOTWA_WEBHOOK_TOKEN ?? ''
  const provided = (request.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '')
  if (!expected || !provided) return false
  const a = Buffer.from(expected)
  const b = Buffer.from(provided)
  return a.length === b.length && timingSafeEqual(a, b)
}

function normalizedOwner(raw: unknown): string | null {
  const phone = normalizeWhatsappNumber(raw)
  return phone ? phone.replace(/\D/g, '') : null
}

export async function GET(request: NextRequest) {
  if (!authorized(request)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const schema = await ensureDatabaseSchema()
  if (!schema.ok) return NextResponse.json({ error: 'Layanan pendaftaran sedang disiapkan.' }, { status: 503 })
  const owner = normalizedOwner(request.nextUrl.searchParams.get('phone'))
  const scheduleId = request.nextUrl.searchParams.get('scheduleId')?.trim()
  try {
    await expireStaleRegistrations()
    if (scheduleId) {
      const schedule = await getSchedule(scheduleId)
      if (!schedule) return NextResponse.json({ error: 'ID jadwal tidak ditemukan di website.' }, { status: 404 })
      const availability = (await describeAvailability([schedule])).get(schedule.id)
      return NextResponse.json({ schedule: { ...schedule, open: availability?.open ?? false, closedReason: availability?.reason ?? null } })
    }
    // all=1: bot menampilkan juga jadwal yang tutup/penuh beserta alasannya (sama seperti halaman Daftar Slot)
    const wantsAll = request.nextUrl.searchParams.get('all') === '1'
    if (owner) await reconcileBinderPayForUser(owner)
    const [rawSchedules, config] = await Promise.all([listSchedules({ onlyOpen: !wantsAll, hideEnded: true }), getSlotConfig()])
    const availability = await describeAvailability(rawSchedules)
    const schedules = rawSchedules.map((s) => ({ ...s, open: availability.get(s.id)?.open ?? false, closedReason: availability.get(s.id)?.reason ?? null }))
    const registrations = owner ? await listMyRegistrations('whatsapp', owner) : []
    return NextResponse.json({
      schedules,
      registrations: registrations.map(publicRegistrationView),
      payment: { merchantName: config.merchantName, qrisImage: config.qrisImage, holdMinutes: config.holdMinutes },
    })
  } catch (error) {
    console.error('GET /api/bot/whatsapp/slots error:', error)
    return NextResponse.json({ error: 'Gagal memuat jadwal.' }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  if (!authorized(request)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const schema = await ensureDatabaseSchema()
  if (!schema.ok) return NextResponse.json({ error: 'Layanan pendaftaran sedang disiapkan.' }, { status: 503 })
  try {
    const body = await request.json() as Record<string, unknown>
    await expireStaleRegistrations()
    const phone = normalizedOwner(body.phone)
    if (!phone) return NextResponse.json({ error: 'Nomor WhatsApp tidak valid.' }, { status: 400 })
    const action = String(body.action ?? 'register')

    if (action === 'register') {
      const scheduleId = String(body.scheduleId ?? '').trim()
      const parsed = parseTeamInput(`${String(body.teamName ?? '')}=${String(body.representative ?? '')}`)
      if (!scheduleId) return NextResponse.json({ error: 'ID jadwal wajib diisi.' }, { status: 400 })
      if (!parsed.ok) return NextResponse.json({ error: parsed.error.replace(/\n/g, ' ') }, { status: 400 })
      console.info('[bot-wa] register request', { phone: `${phone.slice(0, 4)}***${phone.slice(-3)}`, scheduleId, teamName: parsed.value.teamName })
      const { record, holdMinutes } = await registerSlot({
        provider: 'whatsapp',
        chatId: phone,
        userId: phone,
        userName: String(body.userName ?? 'WhatsApp').slice(0, 64),
        scheduleId,
        teamName: parsed.value.teamName,
        representative: parsed.value.representative,
        whatsappNumber: `+${phone}`,
      })
      // BinderPay bot mengirim QRIS dinamis langsung; gateway lain tetap memakai paymentUrl.
      let payment: Awaited<ReturnType<typeof createBotPayment>> = null
      let paymentError: string | null = null
      if (record.fee > 0) {
        try {
          payment = await createBotPayment({
            registrationId: record.id,
            code: record.code,
            teamName: record.teamName,
            amount: record.fee,
            phone,
            origin: process.env.VERCEL_ENV === 'production' ? 'https://warungft.my.id' : new URL(request.url).origin,
          })
          if (!payment) paymentError = 'Gateway pembayaran belum aktif. Hubungi admin.'
          else console.info('[bot-wa] payment created', { registrationId: record.id, code: record.code, gateway: payment.gateway })
        } catch (error) {
          console.error('[bot-wa] payment creation failed', { registrationId: record.id, code: record.code, error })
          paymentError = 'Gagal membuat QRIS atau invoice. Coba lagi sebentar lagi.'
        }
      }
      console.info('[bot-wa] register completed', { registrationId: record.id, code: record.code, payment: Boolean(payment), paymentError })
      return NextResponse.json({ registration: publicRegistrationView(record), holdMinutes, payment, paymentError }, { status: 201 })
    }

    if (action === 'proof') {
      const registrationId = String(body.registrationId ?? '').trim()
      const code = String(body.code ?? '').trim().toUpperCase()
      const dataUrl = String(body.dataUrl ?? '')
      if (!registrationId && !/^[A-HJ-NP-Z2-9]{6}$/.test(code)) return NextResponse.json({ error: 'Kode pendaftaran tidak valid.' }, { status: 400 })
      if (!/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(dataUrl) || dataUrl.length > 3_000_000) {
        return NextResponse.json({ error: 'Gambar bukti tidak valid atau terlalu besar.' }, { status: 400 })
      }
      const owned = registrationId ? null : (await listMyRegistrations('whatsapp', phone)).find((item) => item.code === code)
      const targetId = registrationId || owned?.id
      if (!targetId) return NextResponse.json({ error: 'Pendaftaran tidak ditemukan untuk nomor WhatsApp ini.' }, { status: 404 })
      const result = await attachProof(targetId, { dataUrl }, { provider: 'whatsapp', chatId: phone, userId: phone })
      await notifyAdminsOfProof(result.record)
      return NextResponse.json({ registration: publicRegistrationView(result.record), paymentStatus: result.record.status })
    }

    if (action === 'status') {
      await reconcileBinderPayForUser(phone, true)
      const registrations = await listMyRegistrations('whatsapp', phone)
      return NextResponse.json({ registrations: registrations.map(publicRegistrationView) })
    }

    return NextResponse.json({ error: 'Aksi tidak dikenal.' }, { status: 400 })
  } catch (error) {
    if (error instanceof SlotError) {
      const status = error.code === 'TIDAK_ADA' ? 404 : error.code === 'PENUH' || error.code === 'TUTUP' ? 409 : 400
      return NextResponse.json({ error: error.message, code: error.code }, { status })
    }
    console.error('POST /api/bot/whatsapp/slots error:', error)
    return NextResponse.json({ error: 'Gagal memproses pendaftaran WhatsApp.' }, { status: 500 })
  }
}
