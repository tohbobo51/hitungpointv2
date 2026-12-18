import { NextRequest,NextResponse } from 'next/server'
import { MEMBER_COOKIE,revokeMember } from '@/lib/public-account'
export async function POST(req:NextRequest){ await revokeMember(req.cookies.get(MEMBER_COOKIE)?.value); const r=NextResponse.json({ok:true}); r.cookies.set(MEMBER_COOKIE,'',{httpOnly:true,path:'/',maxAge:0}); return r }
