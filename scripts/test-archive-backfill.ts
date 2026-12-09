import { strict as assert } from 'node:assert'
import { normalizeIdentity, planArchiveBackfill, type BackfillInput } from './archive-backfill-plan'

assert.equal(normalizeIdentity('  ALPHA   Esports  '), 'alpha esports')
const input: BackfillInput = {
  identities: [{ id: 'alpha', name: 'Alpha', normalizedName: 'alpha' }],
  roster: [{ id: 'r1', tournamentId: 's1', name: ' Alpha ', timId: null }],
  aliases: [{ tournamentId: 's1', alias: 'ALF', officialName: 'Alpha' }],
  results: [
    { id: 'p1', tournamentId: 's1', matchId: 1, teamName: 'alf', timId: null },
    { id: 'p2', tournamentId: 's1', matchId: 1, teamName: 'TEAM ALPHA', timId: null },
  ],
}
const plan = planArchiveBackfill(input)
assert.deepEqual(plan.conflicts, [])
assert.deepEqual(plan.identitiesToCreate, [{ normalizedName: 'team alpha', name: 'TEAM ALPHA' }])
assert.equal(plan.linksToCreate.find((row) => row.id === 'p1')?.normalizedName, 'alpha')
assert.equal(plan.linksToCreate.length, 3)

const duplicate = planArchiveBackfill({ ...input, results: [...input.results, { id: 'p3', tournamentId: 's1', matchId: 1, teamName: 'alpha', timId: null }] })
assert(duplicate.conflicts.some((conflict) => conflict.includes('lebih dari sekali')))
const conflictingAlias = planArchiveBackfill({ ...input, aliases: [...input.aliases, { tournamentId: 's1', alias: 'alf', officialName: 'Bravo' }] })
assert(conflictingAlias.conflicts.some((conflict) => conflict.includes('lebih dari satu tujuan')))
const ambiguousRoster = planArchiveBackfill({ ...input, aliases: [...input.aliases, { tournamentId: 's1', alias: 'Alpha', officialName: 'Bravo' }] })
assert(ambiguousRoster.conflicts.some((conflict) => conflict.includes('juga menjadi alias')))
const chain = planArchiveBackfill({ ...input, aliases: [...input.aliases, { tournamentId: 's1', alias: 'Alpha', officialName: 'Bravo' }] })
assert(chain.conflicts.some((conflict) => conflict.includes('berantai')))
const mismatch = planArchiveBackfill({ ...input, roster: [{ ...input.roster[0], timId: 'other' }] })
assert(mismatch.conflicts.some((conflict) => conflict.includes('tidak cocok')))
const completed = planArchiveBackfill({ identities: [{ id: 'alpha', name: 'Alpha', normalizedName: 'alpha' }], roster: [{ ...input.roster[0], timId: 'alpha' }], aliases: [], results: [{ id: 'p1', tournamentId: 's1', matchId: 1, teamName: 'ALPHA', timId: 'alpha' }] })
assert.deepEqual(completed.conflicts, [])
assert.equal(completed.identitiesToCreate.length, 0)
assert.equal(completed.linksToCreate.length, 0)
console.log('Uji analisis backfill lulus.')
