import { NextRequest, NextResponse } from 'next/server'
import { createSchedule, validateScheduleInput } from '@/lib/slot-service'
import { slotErrorResponse, requireAdmin } from '../_shared'

export const dynamic = 'force-dynamic'

/** POST /api/admin/slots/schedule — buat jadwal slot baru */
export async function POST(request: NextRequest) {
  const denied = await requireAdmin()
  if (denied) return denied
  try {
    const body = ((await request.json()) ?? {}) as Record<string, unknown>
    const parsed = validateScheduleInput(body)
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
    const schedule = await createSchedule(parsed.value)
    return NextResponse.json(schedule, { status: 201 })
  } catch (error) {
    return slotErrorResponse(error, 'POST /api/admin/slots/schedule')
  }
}
