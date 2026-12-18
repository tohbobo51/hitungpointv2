import { NextResponse } from 'next/server'
import { memberSession } from '@/lib/public-account'
export async function GET(){ return NextResponse.json({user:await memberSession()}) }
