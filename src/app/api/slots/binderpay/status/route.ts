import { NextRequest, NextResponse } from 'next/server'
import { memberSession } from '@/lib/public-account'
import { reconcileBinderPayForUser } from '@/lib/binderpay-reconcile'
import { ensureDatabaseSchema } from '@/lib/schema-bootstrap'
import { listMyRegistrations } from '@/lib/slot-service'
import { publicRegistrationView } from '../../_shared'

export const dynamic = 'force-dynamic'

export async function POST(request: NextRequest) {
  const user = await memberSession()
  if (!user) return NextResponse.json({ error: 'Silakan masuk ke akun anggota.' }, { status: 401 })
  const schema = await ensureDatabaseSchema()
  if (!schema.ok) return NextResponse.json({ error: 'Layanan pembayaran sedang disiapkan.' }, { status: 503 })
  const body = await request.json().catch(() => null) as { code?: unknown } | null
  const code = typeof body?.code === 'string' ? body.code.trim().toUpperCase() : ''
  if (!/^[A-HJ-NP-Z2-9]{6}$/.test(code)) return NextResponse.json({ error: 'Kode pendaftaran tidak valid.' }, { status: 400 })
  await reconcileBinderPayForUser(user.id, true)
  const registration = (await listMyRegistrations('web', user.id)).find((item) => item.code === code)
  if (!registration) return NextResponse.json({ error: 'Pendaftaran tidak ditemukan di akun ini.' }, { status: 404 })
  return NextResponse.json({ registration: publicRegistrationView(registration) })
}
