import { NextRequest, NextResponse } from 'next/server'
import { memberSession, ownerUpdateMember, type OwnerAction } from '@/lib/public-account'

export const dynamic = 'force-dynamic'

const ERRORS: Record<string, [string, number]> = {
  account_not_found: ['Akun tidak ditemukan.', 404],
  owner_protected: ['Akun owner tidak bisa di-ban, dihapus, atau diubah rolenya.', 403],
  self_action: ['Tidak bisa melakukan aksi ini pada akun sendiri.', 403],
  invalid_username: ['Username harus 3–24 karakter: huruf kecil, angka, atau garis bawah.', 400],
  username_taken: ['Username sudah digunakan.', 409],
  invalid_role: ['Role tidak valid.', 400],
  invalid_whatsapp: ['Nomor WhatsApp tidak valid.', 400],
  whatsapp_in_use: ['Nomor WhatsApp itu sudah dipakai akun lain.', 409],
  invalid_action: ['Aksi tidak dikenal.', 400],
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const me = await memberSession()
  if (me?.role !== 'OWNER') return NextResponse.json({ error: 'Khusus owner.' }, { status: 403 })
  const { id } = await ctx.params
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: ERRORS.account_not_found[0] }, { status: 404 })
  try {
    const body = await req.json() as Record<string, unknown>
    const action = String(body?.action ?? '')
    let input: OwnerAction
    if (action === 'ban') input = { action, reason: typeof body.reason === 'string' ? body.reason : undefined }
    else if (action === 'unban') input = { action }
    else if (action === 'set_username') input = { action, username: String(body.username ?? '') }
    else if (action === 'set_role') input = { action, role: String(body.role ?? '') }
    else if (action === 'verify_whatsapp') input = { action, phone: typeof body.phone === 'string' ? body.phone : undefined }
    else if (action === 'reset_wa_cooldown') input = { action }
    else if (action === 'delete') input = { action }
    else throw new Error('invalid_action')
    await ownerUpdateMember(me.id, id, input)
    return NextResponse.json({ ok: true })
  } catch (error) {
    const hit = ERRORS[(error as Error).message]
    if (hit) return NextResponse.json({ error: hit[0] }, { status: hit[1] })
    return NextResponse.json({ error: 'Aksi gagal diproses.' }, { status: 500 })
  }
}
