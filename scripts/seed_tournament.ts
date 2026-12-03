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

  const res = await db.match.updateMany({
    where: { tournamentId: null },
    data: { tournamentId: t.id },
  })
  console.log('Match lama dipindahkan:', res.count)
}

main()
  .catch((e) => {
    console.error(e)
    process.exit(1)
  })
  .finally(() => db.$disconnect())
