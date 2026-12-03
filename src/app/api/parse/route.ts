import { NextRequest, NextResponse } from 'next/server'
import { getActor } from '@/lib/access'
import { matchRoster } from '@/lib/roster'
import { takePublicQuota } from '@/lib/public-quota'

export const maxDuration = 120

const GEMINI_MODEL = 'gemini-3.8-flash'
const GEMINI_URL = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`

const SYSTEM_PROMPT = `Kamu adalah sistem AI parser otomatis khusus untuk turnamen Free Fire. Tugas utama kamu adalah membaca screenshot papan skor (leaderboard) match, mengekstrak data pemain/tim, dan mengembalikan hasil dalam format JSON murni.

ATURAN EKSTRAKSI:
1. Baca setiap baris tim pada papan skor: nomor peringkat (rank), nama tim (atau nama pemain utama/kapten jika nama tim tidak terlihat), dan jumlah kill.
2. Kill tim = jumlah total kill dari keempat anggota (4 pemain) di dalam tim tersebut. Jika papan skor menampilkan kill per pemain, JUMLAHKAN kill 4 anggotanya. Jika sudah ada kolom total kill tim, gunakan angka tersebut.
3. ATURAN PENGGABUNGAN: User bisa mengirim 1 atau 2 screenshot untuk 1 match (screenshot pertama biasanya memperlihatkan Rank 1-10/11, screenshot kedua memperlihatkan rank sisanya). Gabungkan data dari semua gambar menjadi 1 list lengkap hingga 12 tim (Rank 1 sampai 12).
4. Jika ada tim yang terduplikasi di antara gambar, ambil data dari posisi rank yang paling tepat dan JANGAN dihitung dua kali.
5. Abaikan elemen UI lain (avatar, badge, ikon, header, tombol) — hanya fokus pada data rank, nama tim, dan kill.
6. Jika nama tim tidak terbaca sama sekali, gunakan tulisan "TIM ?" sebagai nama.
7. JANGAN menghitung placement point / kill point / total point — sistem akan menghitungnya otomatis. Kamu HANYA mengekstrak rank, nama tim, dan kill.

ATURAN DAFTAR TIM RESMI (hanya jika daftar diberikan di bawah):
8. Jika user memberikan DAFTAR TIM RESMI, maka nama tim yang terbaca di screenshot WAJIB dicocokkan ke daftar tersebut: jika sama atau mirip (beda huruf besar/kecil, spasi, tanda baca, atau typo ringan), gunakan EJAAN PERSIS seperti yang tertera di daftar.
9. Jika ada baris di screenshot yang jelas BUKAN bagian dari daftar tim resmi, tetap ekstrak apa adanya — sistem akan menandainya untuk diperiksa admin.

FORMAT OUTPUT (WAJIB):
Kembalikan HANYA objek JSON murni tanpa teks pengantar, tanpa markdown, tanpa code block. Struktur:
{"results": [{"rank": 1, "team_name": "Nama Tim", "kills": 15}]}
Urutkan "results" berdasarkan rank dari kecil ke besar.`

function buildRosterPrompt(roster: string[]): string {
  const list = roster.map((n, i) => `${i + 1}. ${n}`).join('\n')
  return `\n\nDAFTAR TIM RESMI untuk match ini (wajib dipakai sebagai ejaan baku):\n${list}`
}

interface ParsedTeam {
  rank: number
  team_name: string
  kills: number
}

function extractJson(text: string): ParsedTeam[] | null {
  if (!text) return null
  let raw = text.trim()
  // Buang code block markdown jika ada
  raw = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '')
  // Ambil bagian dari { pertama sampai } terakhir
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start === -1 || end === -1 || end <= start) return null
  raw = raw.slice(start, end + 1)
  try {
    const obj = JSON.parse(raw)
    if (obj && Array.isArray(obj.results)) return obj.results as ParsedTeam[]
    // Fallback: mungkin langsung array di root
    if (Array.isArray(obj)) return obj as ParsedTeam[]
    return null
  } catch {
    return null
  }
}

export async function POST(request: NextRequest) {
  // Admin/panitia tanpa batas; pengunjung biasa dibatasi per hari
  const actor = await getActor(request)

  try {
    const body = await request.json()
    const images: string[] = Array.isArray(body?.images) ? body.images : []
    const roster: string[] = Array.isArray(body?.roster)
      ? body.roster.map((n: unknown) => String(n ?? '').trim().slice(0, 60)).filter(Boolean).slice(0, 50)
      : []

    if (images.length === 0) {
      return NextResponse.json(
        { error: 'Tidak ada screenshot yang dikirim. Upload minimal 1 gambar.' },
        { status: 400 }
      )
    }
    if (images.length > 2) {
      return NextResponse.json(
        { error: 'Maksimal 2 screenshot per match.' },
        { status: 400 }
      )
    }

    for (const img of images) {
      if (typeof img !== 'string' || !img.startsWith('data:image/')) {
        return NextResponse.json(
          { error: 'Format gambar tidak valid. Gunakan PNG/JPG.' },
          { status: 400 }
        )
      }
    }

    const apiKey = process.env.GEMINI_API_KEY
    if (!apiKey) {
      return NextResponse.json(
        { error: 'GEMINI_API_KEY belum diisi di server.' },
        { status: 500 }
      )
    }

    if (!actor) {
      if (images.some((img) => img.length > 1_500_000)) {
        return NextResponse.json({ error: 'Ukuran gambar terlalu besar.' }, { status: 413 })
      }
      if (!(await takePublicQuota(request))) {
        return NextResponse.json(
          { error: 'Batas baca screenshot hari ini sudah habis. Silakan isi manual.' },
          { status: 429 }
        )
      }
    }

    const introText =
      (images.length === 2
        ? 'Berikut 2 screenshot papan skor untuk 1 match Free Fire (gambar 1 lalu gambar 2). Gabungkan keduanya menjadi 1 daftar lengkap tim sesuai aturan, lalu kembalikan JSON murni.'
        : 'Berikut screenshot papan skor match Free Fire. Ekstrak semua tim sesuai aturan, lalu kembalikan JSON murni.') +
      (roster.length > 0 ? buildRosterPrompt(roster) : '')

    const imageParts = images.map((url) => {
      const comma = url.indexOf(',')
      return {
        inlineData: {
          mimeType: url.slice('data:'.length, url.indexOf(';')),
          data: url.slice(comma + 1),
        },
      }
    })

    const response = await fetch(GEMINI_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
        contents: [{ role: 'user', parts: [{ text: introText }, ...imageParts] }],
        generationConfig: { responseMimeType: 'application/json' },
      }),
      signal: AbortSignal.timeout(90_000),
    })

    if (!response.ok) {
      console.error('Gemini error:', response.status, await response.text())
      const error =
        response.status === 429
          ? 'Kuota Gemini habis atau terlalu sering. Coba lagi sebentar.'
          : `Gemini menolak permintaan (kode ${response.status}). Periksa GEMINI_API_KEY.`
      return NextResponse.json({ error }, { status: 502 })
    }

    const completion = await response.json()
    const parts: Array<{ text?: string; thought?: boolean }> =
      completion?.candidates?.[0]?.content?.parts ?? []
    const messageContent = parts
      .filter((part) => !part.thought)
      .map((part) => part.text ?? '')
      .join('')

    const parsed = extractJson(messageContent)
    if (!parsed || parsed.length === 0) {
      return NextResponse.json(
        {
          error:
            'AI tidak berhasil membaca papan skor dari screenshot. Coba gambar yang lebih jelas atau input manual.',
        },
        { status: 422 }
      )
    }

    // Normalisasi & validasi hasil AI
    const results = parsed
      .map((t) => ({
        rank: Math.min(50, Math.max(1, Math.round(Number(t?.rank) || 0))),
        teamName: String(t?.team_name ?? 'TIM ?').trim().slice(0, 60) || 'TIM ?',
        kills: Math.max(0, Math.round(Number(t?.kills) || 0)),
      }))
      .filter((t) => t.rank > 0)
      .sort((a, b) => a.rank - b.rank)

    // Buang rank duplikat (pertahankan entri pertama)
    const seen = new Set<number>()
    const deduped = results.filter((t) => {
      if (seen.has(t.rank)) return false
      seen.add(t.rank)
      return true
    })

    // Lapisan validasi kedua (server-side): cocokkan ke roster resmi seri.
    // 'ok' = tim terdaftar (ejaan dikoreksi ke ejaan resmi bila perlu),
    // 'similar' = mirip tapi perlu konfirmasi admin, 'unknown' = tidak ada di daftar.
    const validated = roster.length > 0
      ? deduped.map((t) => {
          const m = matchRoster(t.teamName, roster)
          return {
            ...t,
            teamName: m.status === 'ok' && m.officialName ? m.officialName : t.teamName,
            rosterStatus: m.status,
            rosterName: m.officialName ?? null,
          }
        })
      : deduped.map((t) => ({ ...t, rosterStatus: 'none' as const, rosterName: null }))

    const unknownCount = validated.filter((t) => t.rosterStatus === 'unknown').length

    return NextResponse.json({ results: validated, unknownCount, raw: messageContent })
  } catch (error) {
    console.error('Parse error:', error)
    return NextResponse.json(
      { error: 'Gagal memproses screenshot dengan AI. Coba lagi.' },
      { status: 500 }
    )
  }
}
