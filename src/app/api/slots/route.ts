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
import { publicRegistrationView, webOwner } from './_shared'
import { ensureDatabaseSchema } from '@/lib/schema-bootstrap'
import { memberSession } from '@/lib/public-account'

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
    const [config, schedules] = await Promise.all([getSlotConfig(), listSchedules({ hideEnded: true })])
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
  const user = await memberSession()
  if (!user) return NextResponse.json({ error: 'Silakan masuk untuk mendaftar slot.' }, { status: 401 })
  if (!user.whatsappVerifiedAt) return NextResponse.json({ error: 'Verifikasi nomor WhatsApp di profil sebelum mendaftar slot.' }, { status: 403 })
  try {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const scheduleId = String(body?.scheduleId ?? '').trim()
    const combined = `${String(body?.teamName ?? '').trim()}=${String(body?.representative ?? '').trim()}`
    const parsed = parseTeamInput(combined)
    const whatsappNumber = normalizeWhatsappNumber(user.whatsapp)
    const submittedNumber = normalizeWhatsappNumber(body?.whatsappNumber)
    if (!scheduleId) return NextResponse.json({ error: 'Jadwal belum dipilih.' }, { status: 400 })
    if (!parsed.ok) return NextResponse.json({ error: parsed.error.replace(/\n/g, ' ') }, { status: 400 })
    const wantsGroupNumber = typeof body?.groupWhatsappNumber === 'string' && body.groupWhatsappNumber.trim() !== ''
    const groupWhatsappNumber = wantsGroupNumber ? normalizeWhatsappNumber(body?.groupWhatsappNumber) : null
    if (wantsGroupNumber && !groupWhatsappNumber) return NextResponse.json({ error: 'Nomor WhatsApp untuk grup tidak valid. Contoh: 0811111111.' }, { status: 400 })
    if (!whatsappNumber || submittedNumber !== whatsappNumber) return NextResponse.json({ error: 'Gunakan nomor WhatsApp yang sudah terverifikasi di profil.' }, { status: 400 })

    const owner = webOwner(user.id)
    const { record, holdMinutes } = await registerSlot({
      provider: owner.provider,
      chatId: owner.chatId,
      userId: owner.userId,
      userName: 'Website',
      scheduleId,
      teamName: parsed.value.teamName,
      representative: parsed.value.representative,
      whatsappNumber,
      groupWhatsappNumber,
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
