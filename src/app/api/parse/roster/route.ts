import { NextRequest, NextResponse } from 'next/server'
import { getActor } from '@/lib/access'
import { GeminiError } from '@/lib/gemini'
import { parseRosterFromImages } from '@/lib/parse-service'

export const maxDuration = 120

export async function POST(request: NextRequest) {
  // Hanya admin/panitia yang boleh membangun daftar tim resmi
  const actor = await getActor(request)
  if (!actor) {
    return NextResponse.json(
      { error: 'Akses ditolak. Login sebagai admin atau masukkan kode akses panitia.' },
      { status: 401 }
    )
  }

  try {
    const body = await request.json()
    const images: string[] = Array.isArray(body?.images) ? body.images : []
    const hint = String(body?.hint ?? '').trim().slice(0, 500)

    if (images.length === 0) {
      return NextResponse.json(
        { error: 'Tidak ada screenshot yang dikirim. Upload 1-2 gambar daftar tim.' },
        { status: 400 }
      )
    }
    if (images.length > 2) {
      return NextResponse.json({ error: 'Maksimal 2 screenshot daftar tim.' }, { status: 400 })
    }
    for (const img of images) {
      if (typeof img !== 'string' || !img.startsWith('data:image/')) {
        return NextResponse.json(
          { error: 'Format gambar tidak valid. Gunakan PNG/JPG.' },
          { status: 400 }
        )
      }
    }

    const teams = await parseRosterFromImages(images, hint)
    return NextResponse.json({ teams })
  } catch (error) {
    if (error instanceof GeminiError) {
      console.error('Gemini roster error:', error.code, error.status)
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status })
    }
    if (error instanceof Error && error.message && !error.message.includes('unexpected')) {
      return NextResponse.json({ error: error.message }, { status: 422 })
    }
    console.error('Parse roster error:', error)
    return NextResponse.json(
      { error: 'Gagal membaca daftar tim dengan AI. Coba lagi.' },
      { status: 500 }
    )
  }
}
