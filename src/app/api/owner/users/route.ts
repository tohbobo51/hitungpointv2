import { NextRequest, NextResponse } from 'next/server'
import { listMembers, memberSession } from '@/lib/public-account'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const me = await memberSession()
  if (me?.role !== 'OWNER') return NextResponse.json({ error: 'Khusus owner.' }, { status: 403 })
  const q = req.nextUrl.searchParams.get('q') ?? ''
  return NextResponse.json({ users: await listMembers(q.slice(0, 60)) }, { headers: { 'Cache-Control': 'no-store' } })
}
