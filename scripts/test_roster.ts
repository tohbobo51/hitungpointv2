// Uji cepat logika matchRoster (pencegahan tim C2 ikut ke C1)
import { matchRoster, normalizeName, similarity } from '../src/lib/roster'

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
console.log(`\n${pass}/${cases.length} test lulus`)
console.log('similarity(TIM BRAV0, TIM BRAVO) =', similarity('TIM BRAV0', 'TIM BRAVO').toFixed(2))
console.log('normalize("Tim  Alfa-Esports!") =', `"${normalizeName('Tim  Alfa-Esports!')}"`)
process.exit(pass === cases.length ? 0 : 1)
