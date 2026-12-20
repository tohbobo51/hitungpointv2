import { NextRequest, NextResponse } from 'next/server'
import { deleteSchedule, updateSchedule } from '@/lib/slot-service'
import { slotErrorResponse, requireAdmin } from '../../_shared'

export const dynamic = 'force-dynamic'

type RouteContext = { params: Promise<{ id: string }> }

/** PATCH /api/admin/slots/schedule/[id] — ubah jadwal (termasuk status BUKA/TUTUP) */
export async function PATCH(request: NextRequest, context: RouteContext) {
  const denied = await requireAdmin()
  if (denied) return denied
  const { id } = await context.params
  try {
    const body = ((await request.json()) ?? {}) as Record<string, unknown>
    const schedule = await updateSchedule(id, body)
    return NextResponse.json(schedule)
  } catch (error) {
    return slotErrorResponse(error, 'PATCH /api/admin/slots/schedule')
  }
}

/** DELETE /api/admin/slots/schedule/[id] — hapus jadwal beserta seluruh pendaftarnya */
export async function DELETE(_request: NextRequest, context: RouteContext) {
  const denied = await requireAdmin()
  if (denied) return denied
  const { id } = await context.params
  try {
    const result = await deleteSchedule(id)
    return NextResponse.json({ ok: true, removedRegistrations: result.removedRegistrations })
  } catch (error) {
    return slotErrorResponse(error, 'DELETE /api/admin/slots/schedule')
  }
}
