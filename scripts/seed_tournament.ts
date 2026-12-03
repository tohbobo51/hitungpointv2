import { PrismaClient } from '@prisma/client'

const db = new PrismaClient()

async function main() {
  const setting = await db.setting.findUnique({ where: { id: 'main' } })
  const name = setting?.tournamentName?.trim() || 'TURNAMEN FREE FIRE'

  let t = await db.tournament.findUnique({ where: { name } })
  if (!t) {
    t = await db.tournament.create({ data: { name } })
    console.log('Tournament dibuat:', t.id, t.name)
  } else {
    console.log('Tournament sudah ada:', t.id, t.name)
  }

  // Migrasi data lama yang dibuat sebelum tournamentId diwajibkan.
  const count = await db.$executeRaw`
    UPDATE "Match"
    SET "tournamentId" = ${t.id}
    WHERE "tournamentId" IS NULL
  `
  console.log('Match lama dipindahkan:', count)
}

main()
  .catch((e) => {
    console.error(e)
    process.exit(1)
  })
  .finally(() => db.$disconnect())
