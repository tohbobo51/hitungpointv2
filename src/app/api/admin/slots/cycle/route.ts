import { NextRequest, NextResponse } from 'next/server'
import { createCycle, validateCycleInput } from '@/lib/slot-service'
import { slotErrorResponse, requireAdmin } from '../_shared'

export const dynamic = 'force-dynamic'

/** POST /api/admin/slots/cycle — buat siklus harian (jadwal dibuat otomatis tiap hari) */
export async function POST(request: NextRequest) {
  const denied = await requireAdmin()
  if (denied) return denied
  try {
    const body = ((await request.json()) ?? {}) as Record<string, unknown>
    const parsed = validateCycleInput(body)
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
    return NextResponse.json(await createCycle(parsed.value), { status: 201 })
  } catch (error) {
    return slotErrorResponse(error, 'POST /api/admin/slots/cycle')
  }
}
