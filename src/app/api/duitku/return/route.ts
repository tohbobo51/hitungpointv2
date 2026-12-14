import { NextRequest, NextResponse } from 'next/server'

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  const destination = new URL('/daftar', request.url)
  destination.searchParams.set('duitku', 'returned')
  const code = request.nextUrl.searchParams.get('code')
  if (code && /^[A-HJ-NP-Z2-9]{6}$/.test(code)) destination.searchParams.set('code', code)
  return NextResponse.redirect(destination)
}
