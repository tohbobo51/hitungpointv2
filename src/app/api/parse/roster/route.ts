import { NextRequest, NextResponse } from 'next/server'
import { getActor } from '@/lib/access'
import { extractJson, GeminiError, generateJson, type GeminiPart } from '@/lib/gemini'
import { normalizeRosterInput, type RosterTeam } from '@/lib/roster'

export const maxDuration = 120

const SYSTEM_PROMPT = `Kamu adalah AI yang membaca screenshot DAFTAR TIM turnamen Free Fire beserta nama perwakilan/pemain tiap tim, lalu mengembalikannya dalam format JSON murni.

ATURAN:
1. Setiap baris biasanya berisi NAMA TIM dan 1-4 nama pemain/perwakilan.
2. Jika nama tim dan nama pemain menyatu (mis. "ONIC Siycho" untuk tim ONIC RAVEN), pisahkan: team_name = "ONIC RAVEN", players = ["Siycho"]. Gunakan konteks baris/kolom untuk membedakan mana tim dan mana pemain.
3. Jika sebuah baris hanya berisi nama pemain tanpa nama tim yang jelas, isi team_name dengan nama pemain itu dan masukkan nama itu ke players.
4. Jangan mengarang nama. Jika tidak terbaca, lewati baris tersebut.
5. JANGAN menghitung poin. Kamu hanya mengekstrak daftar tim dan pemain.
6. Hasil maksimal 50 tim, tiap tim maksimal 8 nama pemain.

FORMAT OUTPUT (WAJIB):
Kembalikan HANYA objek JSON murni tanpa teks pengantar, tanpa markdown, tanpa code block:
{"teams": [{"team_name": "NAMA TIM", "players": ["Pemain 1", "Pemain 2"]}]}
Jika suatu tim tidak punya nama pemain yang terbaca, gunakan "players": [].`

interface ParsedRosterTeam {
  team_name?: string
  name?: string
  players?: unknown
}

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

    const parts: GeminiPart[] = [
      {
        text:
          'Berikut screenshot daftar tim dan perwakilan turnamen Free Fire. Ekstrak setiap tim beserta nama pemainnya sesuai aturan, lalu kembalikan JSON murni.' +
          (hint ? `\n\nCatatan dari admin: ${hint}` : ''),
      },
      ...images.map((url) => {
        const comma = url.indexOf(',')
        return {
          inlineData: {
            mimeType: url.slice('data:'.length, url.indexOf(';')),
            data: url.slice(comma + 1),
          },
        }
      }),
    ]

    const { text } = await generateJson(SYSTEM_PROMPT, parts)
    const parsedJson = extractJson(text) as { teams?: ParsedRosterTeam[] } | null
    const rawTeams: ParsedRosterTeam[] = Array.isArray(parsedJson?.teams) ? parsedJson.teams : []

    const normalized: RosterTeam[] = normalizeRosterInput(
      rawTeams.map((t) => ({
        name: String(t?.team_name ?? t?.name ?? ''),
        players: Array.isArray(t?.players) ? t.players : [],
      }))
    )

    if (normalized.length === 0) {
      return NextResponse.json(
        {
          error:
            'AI tidak menemukan daftar tim pada screenshot. Coba gambar yang lebih jelas, atau ketik manual dengan format NamaTim=Perwakilan.',
        },
        { status: 422 }
      )
    }

    return NextResponse.json({ teams: normalized, raw: text })
  } catch (error) {
    if (error instanceof GeminiError) {
      console.error('Gemini roster error:', error.code, error.status)
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status })
    }
    console.error('Parse roster error:', error)
    return NextResponse.json(
      { error: 'Gagal membaca daftar tim dengan AI. Coba lagi.' },
      { status: 500 }
    )
  }
}
