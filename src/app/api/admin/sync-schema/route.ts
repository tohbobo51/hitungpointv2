import { NextRequest, NextResponse } from 'next/server'
import { getAdminSession } from '@/lib/auth'
import { ensureDatabaseSchema } from '@/lib/schema-bootstrap'

export const dynamic = 'force-dynamic'

/**
 * POST /api/admin/sync-schema — jalankan sinkronisasi skema secara manual.
 * Normalnya otomatis saat server menyala (instrumentation). Endpoint ini
 * dipakai untuk memeriksa/memperbaiki skema tanpa redeploy.
 */
export async function POST(_request: NextRequest) {
  if (!await getAdminSession()) {
    return NextResponse.json({ error: 'Akses ditolak. Silakan login.' }, { status: 401 })
  }
  const result = await ensureDatabaseSchema()
  return NextResponse.json(result, { status: result.ok ? 200 : 500 })
}
