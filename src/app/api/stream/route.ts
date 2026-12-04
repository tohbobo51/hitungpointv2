import { after, NextRequest } from 'next/server'
import { createHash } from 'crypto'
import { asc, eq, sql } from 'drizzle-orm'
import { matches, results, sessionDb } from '@/lib/session-db'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const POLL_MS = 4000
// Serverless functions punya batas waktu — tutup stream sebelum itu;
// EventSource di browser akan tersambung ulang otomatis.
const MAX_LIFETIME_MS = 45_000

/** Signature murah: berubah bila match/hasil berubah (tambah, edit, hapus, pulihkan) */
async function computeVersion(tournamentId: string): Promise<string> {
  const rows = await sessionDb
    .select({
      matchNumber: matches.matchNumber,
      deleted: matches.deletedAt,
      createdAt: matches.createdAt,
      rowCount: sql<number>`count(${results.id})::int`,
      kills: sql<number>`coalesce(sum(${results.kills}), 0)::int`,
      points: sql<number>`coalesce(sum(${results.totalPoint}), 0)::int`,
    })
    .from(matches)
    .leftJoin(results, eq(results.matchId, matches.id))
    .where(eq(matches.tournamentId, tournamentId))
    .groupBy(matches.id, matches.matchNumber, matches.createdAt, matches.deletedAt)
    .orderBy(asc(matches.matchNumber))
  return createHash('sha256').update(JSON.stringify(rows)).digest('hex').slice(0, 16)
}

/**
 * GET /api/stream?tournamentId=xxx — Server-Sent Events.
 * Event 'update' dikirim saat data match/klasemen berubah; klien cukup
 * refetch /api/standings + /api/matches ketika menerima event ini.
 */
export async function GET(request: NextRequest) {
  const tournamentId = request.nextUrl.searchParams.get('tournamentId') ?? ''
  if (!tournamentId) {
    return new Response('tournamentId wajib diisi.', { status: 400 })
  }

  const encoder = new TextEncoder()
  let cancelled = false

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const write = (chunk: string) => {
        if (!cancelled) controller.enqueue(encoder.encode(chunk))
      }
      const send = (event: string, data: unknown) => write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)

      write(': tersambung\n\n')
      send('hello', { ok: true, tournamentId })

      let last = ''
      const started = Date.now()
      while (!cancelled && Date.now() - started < MAX_LIFETIME_MS) {
        await new Promise((resolve) => setTimeout(resolve, POLL_MS))
        if (cancelled) break
        try {
          const version = await computeVersion(tournamentId)
          if (version !== last) {
            last = version
            send('update', { version, at: Date.now() })
          } else {
            write(': ping\n\n')
          }
        } catch (error) {
          console.error('SSE poll error:', error)
          break
        }
      }
      send('bye', { reason: 'reconnect' })
      try {
        controller.close()
      } catch {
        // sudah tertutup
      }
    },
    cancel() {
      cancelled = true
    },
  })

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  })
}
