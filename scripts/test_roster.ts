// Uji cepat logika pencocokan roster:
// - nama tim / typo (pencegahan tim C2 ikut ke C1)
// - nama PEMAIN -> nama tim resmi (mis. "ONIC Siycho" -> "ONIC RAVEN")
// - alias nama tim
import {
  matchRoster,
  matchRosterEntry,
  normalizeName,
  parseAliasLines,
  parseRosterLines,
  resolveOfficialName,
  similarity,
  type RosterTeam,
} from '../src/lib/roster'

const rosterC1 = [
  'TIM ALFA ESPORTS',
  'TIM BRAVO',
  'TIM CHARLIE',
  'GARUDA MUDA',
  'PHANTOM SQUAD',
  'NUSA REBORN',
]

const cases: Array<[string, string]> = [
  ['TIM ALFA ESPORTS', 'ok'], // persis
  ['tim alfa  esports!', 'ok'], // beda kapital/tanda baca → koreksi otomatis
  ['TIM ALFA ESSPORTS', 'ok'], // typo ringan → koreksi otomatis
  ['ALFA ESPORTS', 'ok'], // sebagian nama → cocok
  ['TIM BRAVO', 'ok'],
  ['TIM BRAV0', 'ok'], // typo angka O
  ['TIM BRV', 'similar'], // mirip, perlu konfirmasi
  ['GARUDA MUDA JAYA', 'ok'], // memuat nama resmi
  ['TIM DELTA C2', 'unknown'], // tim C2 → DITOLAK
  ['ECHO Esports', 'unknown'], // tim asing
  ['NUSA REBORN', 'ok'],
  ['', 'unknown'], // kosong
]

let pass = 0
for (const [name, expected] of cases) {
  const r = matchRoster(name, rosterC1)
  const ok = r.status === expected
  if (ok) pass++
  console.log(
    `${ok ? 'PASS' : 'FAIL'}  "${name}" → ${r.status}${r.officialName ? ` (${r.officialName})` : ''} score=${r.score.toFixed(2)}${ok ? '' : `  [harusnya ${expected}]`}`
  )
}

console.log('\n--- Nama pemain → nama tim ---')
const rosterPlayers: RosterTeam[] = [
  { name: 'ONIC RAVEN', players: ['Siycho', 'Clover'] },
  { name: 'EVOS Legends', players: ['Botts', 'Khan'] },
  { name: 'RRQ KAZU', players: ['Velix'] },
]
const playerCases: Array<[string, string, string]> = [
  ['ONIC RAVEN', 'ok', 'ONIC RAVEN'], // nama tim
  ['ONIC Siycho', 'ok', 'ONIC RAVEN'], // nama tim + nama pemain
  ['Siycho', 'ok', 'ONIC RAVEN'], // hanya nama pemain
  ['clover', 'ok', 'ONIC RAVEN'], // beda kapital
  ['Botts', 'ok', 'EVOS Legends'],
  ['Velix', 'ok', 'RRQ KAZU'],
  ['Siychoo', 'similar', 'ONIC RAVEN'], // typo nama pemain → saran (bukan auto)
  ['ONIC REVEN', 'ok', 'ONIC RAVEN'], // typo nama tim
  ['ONIC', 'ok', 'ONIC RAVEN'], // sebagian nama tim
  ['TIM DELTA C2', 'unknown', ''], // asing
]
let passPlayers = 0
for (const [name, expectedStatus, expectedTeam] of playerCases) {
  const r = matchRosterEntry(name, rosterPlayers)
  const ok = r.status === expectedStatus && (expectedStatus !== 'ok' || r.officialName === expectedTeam)
  if (ok) passPlayers++
  console.log(
    `${ok ? 'PASS' : 'FAIL'}  "${name}" → ${r.status}${r.officialName ? ` (${r.officialName})` : ''}${r.matchedBy ? ` by=${r.matchedBy}` : ''}${ok ? '' : `  [harusnya ${expectedStatus}${expectedTeam ? ` ${expectedTeam}` : ''}]`}`
  )
}

console.log('\n--- Alias ---')
const aliasList = parseAliasLines('EVOS = EVOS Legends\nRRQ:RRQ KAZU')
const aliasCases: Array<[string, string, string]> = [
  ['EVOS', 'ok', 'EVOS Legends'],
  ['rrq', 'ok', 'RRQ KAZU'],
  ['ONIC RAVEN', 'ok', 'ONIC RAVEN'],
]
let passAlias = 0
for (const [name, expectedStatus, expectedTeam] of aliasCases) {
  const r = matchRosterEntry(name, rosterPlayers, aliasList)
  const ok = r.status === expectedStatus && r.officialName === expectedTeam
  if (ok) passAlias++
  console.log(`${ok ? 'PASS' : 'FAIL'}  "${name}" → ${r.status} (${r.officialName})${ok ? '' : `  [harusnya ${expectedTeam}]`}`)
}

console.log('\n--- Format teks NamaTim=Perwakilan ---')
const parsedLines = parseRosterLines('ONIC RAVEN=Siycho, Clover\nEVOS Legends = Botts, Khan\nTIM SENDIRI')
console.log(JSON.stringify(parsedLines, null, 0))
const parsedOk =
  parsedLines.length === 3 &&
  parsedLines[0]?.name === 'ONIC RAVEN' &&
  parsedLines[0]?.players?.length === 2 &&
  parsedLines[2]?.name === 'TIM SENDIRI' &&
  (parsedLines[2]?.players?.length ?? 0) === 0
console.log(parsedOk ? 'PASS  parseRosterLines' : 'FAIL  parseRosterLines')

console.log('\n--- resolveOfficialName (simpan match) ---')
console.log('Siycho →', resolveOfficialName('Siycho', rosterPlayers, aliasList))
console.log('ONIC Siycho →', resolveOfficialName('ONIC Siycho', rosterPlayers, aliasList))
console.log('TIM BARU →', resolveOfficialName('TIM BARU', rosterPlayers, aliasList))

const total = pass + passPlayers + passAlias + (parsedOk ? 1 : 0)
const totalAll = cases.length + playerCases.length + aliasCases.length + 1
console.log(`\n${total}/${totalAll} test lulus`)
console.log('similarity(TIM BRAV0, TIM BRAVO) =', similarity('TIM BRAV0', 'TIM BRAVO').toFixed(2))
console.log('normalize("Tim  Alfa-Esports!") =', `"${normalizeName('Tim  Alfa-Esports!')}"`)
process.exit(total === totalAll ? 0 : 1)
