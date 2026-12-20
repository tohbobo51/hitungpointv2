import { NextRequest, NextResponse } from 'next/server'
import { getSlotConfig, updateSlotConfig } from '@/lib/slot-service'
import { slotErrorResponse, requireAdmin } from '../_shared'

export const dynamic = 'force-dynamic'

function configDto(config: Awaited<ReturnType<typeof getSlotConfig>>) {
  return {
    merchantName: config.merchantName,
    hasQris: config.hasQris,
    qrisImage: config.qrisImage,
    holdMinutes: config.holdMinutes,
    maxPerUser: config.maxPerUser,
    dailyEnabled: config.dailyEnabled,
    dailyTournamentId: config.dailyTournamentId,
    dailySlotTime: config.dailySlotTime,
    dailyGameMode: config.dailyGameMode,
    dailyFee: config.dailyFee,
  }
}

/** GET /api/admin/slots/config — pengaturan + gambar QRIS (untuk pratinjau) */
export async function GET() {
  const denied = await requireAdmin()
  if (denied) return denied
  try {
    return NextResponse.json(configDto(await getSlotConfig()))
  } catch (error) {
    console.error('GET /api/admin/slots/config error:', error)
    return NextResponse.json({ error: 'Gagal memuat pengaturan slot.' }, { status: 500 })
  }
}

/**
 * PUT /api/admin/slots/config — simpan pengaturan.
 * Body: pengaturan pembayaran serta siklus pendaftaran harian C-tier.
 * QRIS di sini adalah gambar STATIS milik admin (bukan payment gateway):
 * peserta scan lalu mengirim foto bukti, admin memeriksa manual.
 */
export async function PUT(request: NextRequest) {
  const denied = await requireAdmin()
  if (denied) return denied
  try {
    const body = (await request.json()) as Record<string, unknown>
    const config = await updateSlotConfig({
      ...(body.merchantName !== undefined ? { merchantName: String(body.merchantName) } : {}),
      ...(body.qrisImage !== undefined ? { qrisImage: (body.qrisImage as string | null) ?? null } : {}),
      ...(body.holdMinutes !== undefined ? { holdMinutes: Number(body.holdMinutes) } : {}),
      ...(body.maxPerUser !== undefined ? { maxPerUser: Number(body.maxPerUser) } : {}),
      ...(body.dailyEnabled !== undefined ? { dailyEnabled: body.dailyEnabled === true } : {}),
      ...(body.dailyTournamentId !== undefined ? { dailyTournamentId: typeof body.dailyTournamentId === 'string' ? body.dailyTournamentId : null } : {}),
      ...(body.dailySlotTime !== undefined ? { dailySlotTime: String(body.dailySlotTime) } : {}),
      ...(body.dailyGameMode !== undefined ? { dailyGameMode: String(body.dailyGameMode) as 'BR' | 'CS' } : {}),
      ...(body.dailyFee !== undefined ? { dailyFee: Number(body.dailyFee) } : {}),
    })
    return NextResponse.json(configDto(config))
  } catch (error) {
    return slotErrorResponse(error, 'PUT /api/admin/slots/config')
  }
}
