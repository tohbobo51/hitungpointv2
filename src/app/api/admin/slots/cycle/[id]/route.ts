import { NextRequest, NextResponse } from 'next/server'
import { deleteCycle, updateCycle } from '@/lib/slot-service'
import { slotErrorResponse, requireAdmin } from '../../_shared'

export const dynamic = 'force-dynamic'

type RouteContext = { params: Promise<{ id: string }> }

/** PATCH /api/admin/slots/cycle/[id] — ubah tanggal tutup (closedDates) dan/atau jam buka (openHours) */
export async function PATCH(request: NextRequest, context: RouteContext) {
  const denied = await requireAdmin()
  if (denied) return denied
  const { id } = await context.params
  try {
    const body = ((await request.json()) ?? {}) as Record<string, unknown>
    return NextResponse.json(await updateCycle(id, { closedDates: body.closedDates, openHours: body.openHours }))
  } catch (error) {
    return slotErrorResponse(error, 'PATCH /api/admin/slots/cycle')
  }
}

/** DELETE /api/admin/slots/cycle/[id] — hapus siklus */
export async function DELETE(_request: NextRequest, context: RouteContext) {
  const denied = await requireAdmin()
  if (denied) return denied
  const { id } = await context.params
  try {
    await deleteCycle(id)
    return NextResponse.json({ ok: true })
  } catch (error) {
    return slotErrorResponse(error, 'DELETE /api/admin/slots/cycle')
  }
}
