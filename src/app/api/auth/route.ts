import { NextResponse } from 'next/server'
import { getAdminSession } from '@/lib/auth'
import { memberSession } from '@/lib/public-account'

export const dynamic = 'force-dynamic'

// GET /api/auth — status akses admin berdasarkan role akun yang sedang login
export async function GET() {
  const [admin, member] = await Promise.all([getAdminSession(), memberSession()])
  return NextResponse.json(
    {
      authenticated: Boolean(admin),
      email: admin?.email ?? null,
      role: member?.role ?? null,
      loggedIn: Boolean(member),
    },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}
