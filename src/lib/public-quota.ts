// Batas baca screenshot untuk pengunjung tanpa login, agar kuota Gemini tidak habis
import { createHash } from 'crypto'
import { NextRequest } from 'next/server'
import { db } from '@/lib/db'

const PER_VISITOR_PER_DAY = 10

async function increment(key: string): Promise<number> {
  const row = await db.aiUsage.upsert({
    where: { key },
    create: { key, count: 1 },
    update: { count: { increment: 1 } },
  })
  return row.count
}

/** Catat satu pemakaian; false jika batas harian sudah terlewati. */
export async function takePublicQuota(request: NextRequest): Promise<boolean> {
  // Total untuk semua pengunjung per hari; isi 0 untuk mematikan fitur ini
  const total = Number(process.env.PUBLIC_PARSE_DAILY_LIMIT ?? 50)
  if (!(total > 0)) return false

  const day = new Date().toISOString().slice(0, 10)
  const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
  // IP tidak disimpan apa adanya
  const visitor = createHash('sha256').update(`${day}:${ip}`).digest('hex')

  if ((await increment(`${day}:${visitor}`)) > PER_VISITOR_PER_DAY) return false
  return (await increment(`${day}:total`)) <= total
}
