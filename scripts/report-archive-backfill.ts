import { drizzle } from 'drizzle-orm/node-postgres'
import { and, eq, isNull } from 'drizzle-orm'
import { randomUUID } from 'node:crypto'
import { integer, pgTable, text } from 'drizzle-orm/pg-core'
import { Pool } from 'pg'
import { planArchiveBackfill } from './archive-backfill-plan'

const tim = pgTable('Tim', { id: text('id').primaryKey(), name: text('name').notNull(), normalizedName: text('normalizedName').notNull() })
const team = pgTable('Team', { id: text('id').primaryKey(), tournamentId: text('tournamentId').notNull(), name: text('name').notNull(), timId: text('timId') })
const teamAlias = pgTable('TeamAlias', { tournamentId: text('tournamentId').notNull(), alias: text('alias').notNull(), officialName: text('officialName').notNull() })
const match = pgTable('Match', { id: integer('id').primaryKey(), tournamentId: text('tournamentId').notNull() })
const teamResult = pgTable('TeamResult', { id: text('id').primaryKey(), matchId: integer('matchId').notNull(), teamName: text('teamName').notNull(), timId: text('timId') })

async function main() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL tidak tersedia.')
  const args = process.argv.slice(2)
  if (args.some((arg) => !['--apply', '--writes-paused'].includes(arg))) throw new Error('Argumen tidak dikenali.')
  const apply = args.includes('--apply')
  if (apply && !args.includes('--writes-paused')) throw new Error('Backfill memerlukan penghentian seluruh penulisan, termasuk deployment lama. Konfirmasi dengan --writes-paused.')
  const pool = new Pool({ connectionString: process.env.DATABASE_URL })
  const db = drizzle(pool)
  try {
    const report = await db.transaction(async (tx) => {
      const identities = await tx.select().from(tim)
      const roster = await tx.select().from(team)
      const aliases = await tx.select().from(teamAlias)
      const results = await tx.select({ id: teamResult.id, tournamentId: match.tournamentId, matchId: teamResult.matchId, teamName: teamResult.teamName, timId: teamResult.timId })
        .from(teamResult).innerJoin(match, eq(teamResult.matchId, match.id))
      const plan = planArchiveBackfill({ identities, roster, aliases, results })
      if (!apply || plan.conflicts.length) return plan

      const identityIds = new Map(identities.map((identity) => [identity.normalizedName, identity.id]))
      for (const identity of plan.identitiesToCreate) {
        const id = randomUUID()
        await tx.insert(tim).values({ id, ...identity })
        identityIds.set(identity.normalizedName, id)
      }
      for (const link of plan.linksToCreate) {
        const timId = identityIds.get(link.normalizedName)
        if (!timId) throw new Error(`Identitas tidak ditemukan untuk ${link.table} ${link.id}.`)
        const updated = link.table === 'Team'
          ? await tx.update(team).set({ timId }).where(and(eq(team.id, link.id), isNull(team.timId))).returning({ id: team.id })
          : await tx.update(teamResult).set({ timId }).where(and(eq(teamResult.id, link.id), isNull(teamResult.timId))).returning({ id: teamResult.id })
        if (updated.length !== 1) throw new Error(`Data ${link.table} ${link.id} berubah saat backfill; semua perubahan dibatalkan.`)
      }
      return plan
    }, { isolationLevel: apply ? 'serializable' : 'repeatable read', accessMode: apply ? 'read write' : 'read only' })
    console.log(JSON.stringify({ mode: apply && !report.conflicts.length ? 'diterapkan' : 'laporan-saja', ...report }, null, 2))
    if (report.conflicts.length) process.exitCode = 2
  } finally {
    await pool.end()
  }
}

main().catch((error: unknown) => {
  console.error('Gagal membuat laporan backfill:', error instanceof Error ? error.message : error)
  process.exitCode = 1
})
