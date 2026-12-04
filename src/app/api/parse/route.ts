import { createHash } from 'crypto'
import { eq } from 'drizzle-orm'
import { NextRequest, NextResponse } from 'next/server'
import { getActor, type Actor } from '@/lib/access'
import { takePublicQuota } from '@/lib/public-quota'
import { GeminiError } from '@/lib/gemini'
import { parseScoreboard, type ParsedTeamResult } from '@/lib/parse-service'
import { normalizeRosterInput, parseAliasLines, type RosterAlias, type RosterTeam } from '@/lib/roster'
import { aliases as aliasesTable, newId, screenshotHashes, sessionDb } from '@/lib/session-db'

export const maxDuration = 120

interface DuplicateHit {
  matchNumber: number | null
  createdAt: string
}

function imageHashes(images: string[]): string[] {
  return images.map((img) => {
    const comma = img.indexOf(',')
    const payload = img.slice(comma + 1)
    return createHash('sha256').update(Buffer.from(payload, 'base64')).digest('hex')
  })
}

/** Cek + catat sidik jari screenshot untuk satu seri (mencegah match ganda) */
async function checkScreenshotDuplicates(
  tournamentId: string,
  hashes: string[],
  matchNumber: number | null
): Promise<DuplicateHit[]> {
  try {
    const existing = await sessionDb
      .select({
        hash: screenshotHashes.hash,
        matchNumber: screenshotHashes.matchNumber,
        createdAt: screenshotHashes.createdAt,
      })
      .from(screenshotHashes)
      .where(eq(screenshotHashes.tournamentId, tournamentId))
    const known = new Map(existing.map((row) => [row.hash, row]))
    const hits: DuplicateHit[] = []
    for (const hash of hashes) {
      const row = known.get(hash)
      if (row) {
        hits.push({
          matchNumber: row.matchNumber,
          createdAt: row.createdAt.toISOString(),
        })
      } else {
        await sessionDb
          .insert(screenshotHashes)
          .values({
            id: newId(),
            tournamentId,
            matchNumber,
            hash,
          })
          .onConflictDoNothing({ target: [screenshotHashes.tournamentId, screenshotHashes.hash] })
      }
    }
    return hits
  } catch (error) {
    // Deteksi duplikat tidak boleh menggagalkan parse
    console.error('Screenshot hash check failed:', error)
    return []
  }
}

/**
 * Belajar alias otomatis: nama pemain/tim yang dikenali AI dipetakan permanen
 * ke nama tim resmi, supaya match berikutnya langsung cocok persis.
 */
async function learnAliases(
  tournamentId: string,
  roster: RosterTeam[],
  results: ParsedTeamResult[]
): Promise<number> {
  if (roster.length === 0) return 0
  try {
    const existing = await sessionDb
      .select({ alias: aliasesTable.alias })
      .from(aliasesTable)
      .where(eq(aliasesTable.tournamentId, tournamentId))
    if (existing.length >= 150) return 0
    const known = new Set(existing.map((row) => row.alias.toLowerCase()))

    let learned = 0
    const seen = new Set<string>()
    for (const row of results) {
      const confident =
        row.matchedBy === 'player' ||
        (row.rosterStatus === 'ok' && row.rosterName === row.teamName && row.matchedBy !== null)
      const changed = row.teamName && row.rawName && row.teamName !== row.rawName
      if (!confident || !changed) continue
      const key = row.rawName.toLowerCase()
      if (known.has(key) || seen.has(key)) continue
      seen.add(key)
      await sessionDb
        .insert(aliasesTable)
        .values({
          id: newId(),
          tournamentId,
          alias: row.rawName,
          officialName: row.teamName,
          source: 'otomatis',
        })
        .onConflictDoNothing({ target: [aliasesTable.tournamentId, aliasesTable.alias] })
      known.add(key)
      learned++
    }
    return learned
  } catch (error) {
    console.error('Alias learning failed:', error)
    return 0
  }
}

export async function POST(request: NextRequest) {
  // Admin/panitia tanpa batas; pengunjung biasa dibatasi per hari
  const actor: Actor = await getActor(request)

  try {
    const body = await request.json()
    const images: string[] = Array.isArray(body?.images) ? body.images : []
    const roster: RosterTeam[] = normalizeRosterInput(body?.rosterTeams ?? body?.roster)
    const tournamentId = typeof body?.tournamentId === 'string' ? body.tournamentId.trim() : ''
    const rawMatchNumber = Math.round(Number(body?.matchNumber))
    const matchNumber = Number.isFinite(rawMatchNumber) && rawMatchNumber >= 1 && rawMatchNumber <= 50 ? rawMatchNumber : null
    const aliasesInput: RosterAlias[] = Array.isArray(body?.aliases)
      ? parseAliasLines(
          body.aliases
            .map((a: unknown) => {
              const rec = (a ?? {}) as Record<string, unknown>
              return `${String(rec.alias ?? '')} = ${String(rec.officialName ?? '')}`
            })
            .join('\n')
        )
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

    // Sidik jari screenshot (hanya untuk seri dengan panitia/admin)
    let duplicates: DuplicateHit[] = []
    if (tournamentId && actor) {
      duplicates = await checkScreenshotDuplicates(tournamentId, imageHashes(images), matchNumber)
    }

    const { results, unknownCount, raw } = await parseScoreboard(images, { roster, aliases: aliasesInput })

    // Belajar alias otomatis (hanya admin/panitia, hanya seri yang punya roster)
    let learned = 0
    if (tournamentId && actor) {
      learned = await learnAliases(tournamentId, roster, results)
    }

    const payload: Record<string, unknown> = { results, unknownCount, raw, learned }
    if (duplicates.length > 0) payload.duplicates = duplicates

    return NextResponse.json(payload)
  } catch (error) {
    if (error instanceof GeminiError) {
      console.error('Gemini error:', error.code, error.status)
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status })
    }
    const code = (error as { code?: string })?.code
    if (code === 'EMPTY_PARSE') {
      return NextResponse.json(
        {
          error:
            'AI tidak berhasil membaca papan skor dari screenshot. Coba gambar yang lebih jelas atau input manual.',
        },
        { status: 422 }
      )
    }
    console.error('Parse error:', error)
    return NextResponse.json(
      { error: 'Gagal memproses screenshot dengan AI. Coba lagi.' },
      { status: 500 }
    )
  }
}
