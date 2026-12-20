import { NextResponse } from 'next/server'
import { expireStaleRegistrations, getSlotConfig, listSchedules } from '@/lib/slot-service'
import { notifyExpiredSlots } from '@/lib/bot-slots'
import { requireAdmin } from './_shared'
import { ensureDatabaseSchema } from '@/lib/schema-bootstrap'

export const dynamic = 'force-dynamic'

/**
 * GET /api/admin/slots — ringkasan untuk panel admin: pengaturan (tanpa
 * gambar QRIS, agar ringan) dan semua jadwal slot beserta jumlah pendaftarnya.
 * Sekaligus menghitung slot yang waktu tahannya habis (tanpa cron).
 */
export async function GET() {
  const denied = await requireAdmin()
  if (denied) return denied
  try {
    const schema = await ensureDatabaseSchema()
    if (!schema.ok) return NextResponse.json({ error: 'Skema pendaftaran belum siap.' }, { status: 503 })
    // Hitung kedaluwarsa dulu supaya angka "sisa slot" selalu mutakhir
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
        dailyEnabled: config.dailyEnabled,
        dailyTournamentId: config.dailyTournamentId,
        dailySlotTime: config.dailySlotTime,
        dailyGameMode: config.dailyGameMode,
        dailyFee: config.dailyFee,
      },
      schedules,
    })
  } catch (error) {
    console.error('GET /api/admin/slots error:', error)
    return NextResponse.json({ error: 'Gagal memuat daftar slot.' }, { status: 500 })
  }
}
