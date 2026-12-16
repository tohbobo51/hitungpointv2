import { NextRequest, NextResponse } from 'next/server'
import {
  expireStaleRegistrations,
  getSlotConfig,
  listSchedules,
  normalizeWhatsappNumber,
  parseTeamInput,
  registerSlot,
  SlotError,
} from '@/lib/slot-service'
import { notifyExpiredSlots } from '@/lib/bot-slots'
import { getActivePaymentGateway } from '@/lib/payment-gateway'
import { publicRegistrationView, readVisitorId, webOwner } from './_shared'
import { ensureDatabaseSchema } from '@/lib/schema-bootstrap'

export const dynamic = 'force-dynamic'

/**
 * GET /api/slots — katalog publik halaman Daftar Slot: pengaturan ringan
 * (tanpa gambar QRIS, agar respons tetap kecil) dan semua jadwal beserta
 * harga, jumlah terisi, dan sisa slot. Sekaligus menandai slot yang waktu
 * tahannya habis supaya angka sisa selalu mutakhir (tanpa cron).
 */
export async function GET() {
  try {
    const schema = await ensureDatabaseSchema()
    if (!schema.ok) return NextResponse.json({ error: 'Layanan pendaftaran sedang disiapkan. Coba lagi sebentar.' }, { status: 503 })
    try {
      await notifyExpiredSlots(await expireStaleRegistrations())
    } catch (notifyError) {
      console.error('Notifikasi slot kedaluwarsa gagal:', notifyError)
    }
    const [config, schedules] = await Promise.all([getSlotConfig(), listSchedules()])
    return NextResponse.json({
      config: {
        merchantName: config.merchantName,
        hasQris: config.hasQris,
        holdMinutes: config.holdMinutes,
        maxPerUser: config.maxPerUser,
        paymentGateway: getActivePaymentGateway(),
      },
      schedules,
    })
  } catch (error) {
    console.error('GET /api/slots error:', error)
    return NextResponse.json({ error: 'Gagal memuat katalog slot.' }, { status: 500 })
  }
}

/**
 * POST /api/slots — daftarkan tim dari WEBSITE (provider 'web').
 * Aturan yang sama persis dengan daftar lewat bot: satu transaksi
 * yang mengunci jadwal (nama tim ganda, batas per pengguna, batas
 * kecepatan, dan kuota slot diperiksa berurutan di dalamnya).
 */
export async function POST(request: NextRequest) {
  const schema = await ensureDatabaseSchema()
  if (!schema.ok) return NextResponse.json({ error: 'Layanan pendaftaran sedang disiapkan. Coba lagi sebentar.' }, { status: 503 })
  const visitorId = readVisitorId(request)
  if (!visitorId) {
    return NextResponse.json(
      { error: 'Sesi browser tidak terbaca. Muat ulang halaman, lalu coba lagi.' },
      { status: 400 }
    )
  }
  try {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const scheduleId = String(body?.scheduleId ?? '').trim()
    const combined = `${String(body?.teamName ?? '').trim()}=${String(body?.representative ?? '').trim()}`
    const parsed = parseTeamInput(combined)
    const whatsappNumber = normalizeWhatsappNumber(body?.whatsappNumber)
    if (!scheduleId) return NextResponse.json({ error: 'Jadwal belum dipilih.' }, { status: 400 })
    if (!parsed.ok) return NextResponse.json({ error: parsed.error.replace(/\n/g, ' ') }, { status: 400 })
    if (!whatsappNumber) return NextResponse.json({ error: 'Masukkan nomor WhatsApp aktif perwakilan, contoh 081234567890.' }, { status: 400 })

    const owner = webOwner(visitorId)
    const { record, holdMinutes } = await registerSlot({
      provider: owner.provider,
      chatId: owner.chatId,
      userId: owner.userId,
      userName: 'Website',
      scheduleId,
      teamName: parsed.value.teamName,
      representative: parsed.value.representative,
      whatsappNumber,
    })
    const config = await getSlotConfig()
    return NextResponse.json({
      registration: publicRegistrationView(record),
      holdMinutes,
      fee: record.fee,
      merchantName: config.merchantName,
      qrisImage: config.qrisImage,
      paymentGateway: getActivePaymentGateway(),
    })
  } catch (error) {
    if (error instanceof SlotError) {
      const status = error.code === 'TIDAK_ADA' ? 404 : 400
      return NextResponse.json({ error: error.message, code: error.code }, { status })
    }
    console.error('POST /api/slots error:', error)
    return NextResponse.json({ error: 'Gagal menyimpan pendaftaran. Coba lagi.' }, { status: 500 })
  }
}
