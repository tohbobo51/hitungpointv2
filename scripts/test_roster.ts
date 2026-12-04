// Uji cepat logika pencocokan roster:
// - nama tim / typo (pencegahan tim C2 ikut ke C1)
// - nama PEMAIN -> nama tim resmi (mis. "ONIC Siycho" -> "ONIC RAVEN")
// - pencocokan 1 baris papan skor lewat daftar pemain (matchRosterRow)
import {
  matchRoster,
  matchRosterEntry,
  matchRosterRow,
  normalizeName,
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

console.log('\n--- Baris papan skor (label + daftar pemain) → tim resmi ---')
// Skenario nyata: AI membaca IGN di label baris, tapi kill per pemain ikut terbaca.
// Baris yang labelnya tidak jelas tetap bisa dikenali lewat pemainnya.
const rowCases: Array<[string, string[], string, string]> = [
  // [label, pemain di baris, status harapan, tim harapan]
  ['SPIDERMAN', [], 'ok', 'PHANTOM SQUAD'], // contoh di bawah memakai roster lain
]
const rosterIGN: RosterTeam[] = [
  { name: 'TIM HENZ', players: ['henz emgees', 'rraNotHuman'] },
  { name: 'TIM ACA', players: ['acaaa'] },
  { name: 'NEXUS STAR', players: ['NEXUS★STAR'] },
  { name: 'SC PUTRA', players: ['SC Putra'] },
]
const rowCasesIGN: Array<[string, string[], string, string]> = [
  ['henz emgees', [], 'ok', 'TIM HENZ'], // IGN kapten = pemain resmi
  ['henz emgees`', [], 'ok', 'TIM HENZ'], // IGN + simbol
  ['acaaa†', ['acaaa'], 'ok', 'TIM ACA'], // simbol aneh, pemain terbaca juga
  ['TIM ?', ['henz emgees'], 'ok', 'TIM HENZ'], // label tak terbaca tapi pemain jelas
  ['NEXUS★STAR〰', [], 'ok', 'NEXUS STAR'], // IGN dengan simbol
  ['SC Putra', [], 'ok', 'SC PUTRA'],
  ['PSSJ.Joyka', [], 'unknown', ''], // benar-benar asing
]
let passRows = 0
for (const [label, players, expectedStatus, expectedTeam] of rowCasesIGN) {
  const r = matchRosterRow(label, players, rosterIGN)
  const ok = r.status === expectedStatus && (expectedStatus !== 'ok' || r.officialName === expectedTeam)
  if (ok) passRows++
  console.log(
    `${ok ? 'PASS' : 'FAIL'}  [${label}${players.length ? ' + ' + players.join(',') : ''}] → ${r.status}${r.officialName ? ` (${r.officialName})` : ''}${r.matchedBy ? ` by=${r.matchedBy}` : ''}${ok ? '' : `  [harusnya ${expectedStatus}${expectedTeam ? ` ${expectedTeam}` : ''}]`}`
  )
}
void rowCases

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
const r1 = resolveOfficialName('Siycho', rosterPlayers)
const r2 = resolveOfficialName('ONIC Siycho', rosterPlayers)
const r3 = resolveOfficialName('TIM BARU', rosterPlayers)
const resolveOk = r1 === 'ONIC RAVEN' && r2 === 'ONIC RAVEN' && r3 === 'TIM BARU'
console.log(`Siycho → ${r1}; ONIC Siycho → ${r2}; TIM BARU → ${r3}`)
console.log(resolveOk ? 'PASS  resolveOfficialName' : 'FAIL  resolveOfficialName')

const total = pass + passPlayers + passRows + (parsedOk ? 1 : 0) + (resolveOk ? 1 : 0)
const totalAll = cases.length + playerCases.length + rowCasesIGN.length + 2
console.log(`\n${total}/${totalAll} test lulus`)
console.log('similarity(TIM BRAV0, TIM BRAVO) =', similarity('TIM BRAV0', 'TIM BRAVO').toFixed(2))
console.log('normalize("Tim  Alfa-Esports!") =', `"${normalizeName('Tim  Alfa-Esports!')}"`)
process.exit(total === totalAll ? 0 : 1)
