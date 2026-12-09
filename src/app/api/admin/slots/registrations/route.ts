import { NextRequest, NextResponse } from 'next/server'
import { listRegistrationsForAdmin } from '@/lib/slot-service'
import { registrationDto, requireAdmin } from '../_shared'

export const dynamic = 'force-dynamic'

/** GET /api/admin/slots/registrations?scheduleId=... — daftar pendaftar satu jadwal (admin) */
export async function GET(request: NextRequest) {
  const denied = await requireAdmin()
  if (denied) return denied
  const scheduleId = request.nextUrl.searchParams.get('scheduleId') ?? ''
  if (!scheduleId) return NextResponse.json({ error: 'Jadwal belum dipilih.' }, { status: 400 })
  try {
    const rows = await listRegistrationsForAdmin(scheduleId)
    return NextResponse.json({ registrations: rows.map(registrationDto) })
  } catch (error) {
    console.error('GET /api/admin/slots/registrations error:', error)
    return NextResponse.json({ error: 'Gagal memuat pendaftar.' }, { status: 500 })
  }
}
