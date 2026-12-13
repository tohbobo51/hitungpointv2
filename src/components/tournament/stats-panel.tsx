'use client'

// ============================================================
// Statistik turnamen: MVP (kill per pemain), konsistensi tim,
// dan head-to-head antar tim. Data dihitung dari hasil match.
// ============================================================

import { useMemo, useState } from 'react'
import { Activity, Medal, Swords } from 'lucide-react'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import type { CalculatedResult, MatchWithResults, StandingRow } from '@/lib/tournament'

interface PlayerKillRow {
  name: string
  kills: number
}

interface StatResult extends CalculatedResult {
  playerKills?: PlayerKillRow[] | null
}

interface StatMatch extends MatchWithResults {
  results: StatResult[]
}

interface PlayerStat {
  name: string
  team: string
  totalKills: number
  matches: number
  best: number
}

interface TeamStat {
  teamName: string
  matchesPlayed: number
  totalKills: number
  avgKills: number
  wins: number
  bestRank: number
  stddev: number
}

interface H2HEntry {
  opponent: string
  wins: number
  losses: number
  ties: number
  played: number
  tpDiff: number
}

const MEDAL_COLORS = ['#f0c75e', '#c0c8d6', '#d59a6a']

export function StatsPanel({
  matches,
  standings,
}: {
  matches: MatchWithResults[]
  standings: StandingRow[]
}) {
  const statMatches = useMemo(() => matches as StatMatch[], [matches])
  const [h2hTeam, setH2hTeam] = useState('')

  // ---- MVP / statistik pemain (butuh kill per pemain dari screenshot) ----
  const playerStats = useMemo(() => {
    const map = new Map<string, PlayerStat>()
    for (const match of statMatches) {
      for (const r of match.results) {
        for (const p of r.playerKills ?? []) {
          const key = p.name.toLowerCase()
          const existing = map.get(key)
          if (existing) {
            existing.totalKills += p.kills
            existing.matches += 1
            existing.best = Math.max(existing.best, p.kills)
          } else {
            map.set(key, {
              name: p.name,
              team: r.teamName,
              totalKills: p.kills,
              matches: 1,
              best: p.kills,
            })
          }
        }
      }
    }
    return Array.from(map.values()).sort(
      (a, b) => b.totalKills - a.totalKills || a.name.localeCompare(b.name)
    )
  }, [statMatches])

  const matchMvps = useMemo(() => {
    const list: Array<{ matchNumber: number; name: string; team: string; kills: number }> = []
    for (const match of [...statMatches].sort((a, b) => a.matchNumber - b.matchNumber)) {
      let best: { name: string; team: string; kills: number } | null = null
      for (const r of match.results) {
        for (const p of r.playerKills ?? []) {
          if (!best || p.kills > best.kills) best = { name: p.name, team: r.teamName, kills: p.kills }
        }
      }
      if (best) list.push({ matchNumber: match.matchNumber, ...best })
    }
    return list
  }, [statMatches])

  // ---- Konsistensi tim: simpangan baku posisi per match ----
  const teamStats = useMemo(() => {
    const ranks = new Map<string, number[]>()
    for (const match of statMatches) {
      for (const r of match.results) {
        const key = r.teamName.trim().toLowerCase()
        const list = ranks.get(key) ?? []
        list.push(r.rank)
        ranks.set(key, list)
      }
    }
    const stats: TeamStat[] = standings.map((row) => {
      const list = ranks.get(row.teamName.trim().toLowerCase()) ?? []
      const mean = list.length > 0 ? list.reduce((a, b) => a + b, 0) / list.length : 0
      const variance =
        list.length > 0 ? list.reduce((acc, r) => acc + (r - mean) * (r - mean), 0) / list.length : 0
      return {
        teamName: row.teamName,
        matchesPlayed: row.matchesPlayed,
        totalKills: row.kills,
        avgKills: row.matchesPlayed > 0 ? row.kills / row.matchesPlayed : 0,
        wins: row.wins,
        bestRank: row.bestRank,
        stddev: Math.sqrt(variance),
      }
    })
    return stats
  }, [standings, statMatches])

  // ---- Head-to-head antar tim ----
  const h2h = useMemo(() => {
    const table = new Map<string, Map<string, H2HEntry>>()
    const ensure = (team: string, opponent: string): H2HEntry => {
      const key = team.trim().toLowerCase()
      let inner = table.get(key)
      if (!inner) {
        inner = new Map()
        table.set(key, inner)
      }
      const oKey = opponent.trim().toLowerCase()
      let entry = inner.get(oKey)
      if (!entry) {
        entry = { opponent, wins: 0, losses: 0, ties: 0, played: 0, tpDiff: 0 }
        inner.set(oKey, entry)
      }
      return entry
    }
    for (const match of statMatches) {
      const rs = match.results
      for (let i = 0; i < rs.length; i++) {
        for (let j = i + 1; j < rs.length; j++) {
          const a = rs[i]
          const b = rs[j]
          const ea = ensure(a.teamName, b.teamName)
          const eb = ensure(b.teamName, a.teamName)
          ea.played += 1
          eb.played += 1
          const diff = a.totalPoint - b.totalPoint
          ea.tpDiff += diff
          eb.tpDiff -= diff
          if (a.rank < b.rank) {
            ea.wins += 1
            eb.losses += 1
          } else if (b.rank < a.rank) {
            eb.wins += 1
            ea.losses += 1
          } else {
            ea.ties += 1
            eb.ties += 1
          }
        }
      }
    }
    return table
  }, [statMatches])

  const h2hRows = useMemo(() => {
    if (!h2hTeam) return []
    const inner = h2h.get(h2hTeam.trim().toLowerCase())
    if (!inner) return []
    return Array.from(inner.values()).sort((a, b) => b.wins - a.wins || b.tpDiff - a.tpDiff)
  }, [h2h, h2hTeam])

  if (matches.length === 0) {
    return (
      <div className="glass rounded-2xl border-dashed p-10 text-center text-sm text-zinc-400">
        Belum ada match — statistik akan muncul setelah hasil pertama tersimpan.
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {/* ---------- MVP pemain ---------- */}
      <section aria-label="MVP pemain" className="glass rounded-2xl p-5">
        <h3 className="flex items-center gap-2 text-sm font-black uppercase tracking-wide text-amber-200">
          <Medal className="h-4 w-4" />
          MVP Pemain
        </h3>
        {playerStats.length === 0 ? (
          <p className="mt-3 text-xs leading-relaxed text-zinc-400">
            Belum ada data kill per pemain. MVP otomatis terisi ketika screenshot papan skor
            menampilkan kolom nama pemain + kill (AI membaca 4 anggota tiap tim).
          </p>
        ) : (
          <>
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
              {playerStats.slice(0, 3).map((p, i) => (
                <div
                  key={p.name.toLowerCase()}
                  className="rounded-xl border p-4 text-center"
                  style={{
                    borderColor: `${MEDAL_COLORS[i]}55`,
                    background: `${MEDAL_COLORS[i]}12`,
                  }}
                >
                  <p className="text-[10px] font-black uppercase tracking-[0.2em]" style={{ color: MEDAL_COLORS[i] }}>
                    MVP #{i + 1}
                  </p>
                  <p className="mt-1 truncate font-display text-lg font-black text-zinc-100">{p.name}</p>
                  <p className="truncate text-xs text-zinc-400">{p.team}</p>
                  <p className="mt-2 text-sm font-bold tabular-nums text-amber-300">{p.totalKills} kill</p>
                  <p className="text-[10px] text-zinc-500">
                    {p.matches} match · terbaik {p.best}
                  </p>
                </div>
              ))}
            </div>
            <div className="lux-scroll mt-4 max-h-72 overflow-y-auto">
              <Table>
                <TableHeader>
                  <TableRow className="border-white/10">
                    <TableHead className="text-zinc-400">#</TableHead>
                    <TableHead className="text-zinc-400">Pemain</TableHead>
                    <TableHead className="text-zinc-400">Tim</TableHead>
                    <TableHead className="text-center text-zinc-400">Match</TableHead>
                    <TableHead className="text-center text-zinc-400">Terbaik</TableHead>
                    <TableHead className="text-center text-amber-300">Total Kill</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {playerStats.slice(0, 20).map((p, i) => (
                    <TableRow key={p.name.toLowerCase()} className="border-white/5">
                      <TableCell className="w-8 font-black text-zinc-500">{i + 1}</TableCell>
                      <TableCell className="font-semibold text-zinc-200">{p.name}</TableCell>
                      <TableCell className="text-zinc-400">{p.team}</TableCell>
                      <TableCell className="text-center tabular-nums text-zinc-400">{p.matches}</TableCell>
                      <TableCell className="text-center tabular-nums text-zinc-400">{p.best}</TableCell>
                      <TableCell className="text-center font-bold tabular-nums text-amber-300">
                        {p.totalKills}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </>
        )}
      </section>

      {/* ---------- MVP per match ---------- */}
      {matchMvps.length > 0 && (
        <section aria-label="MVP tiap match" className="glass rounded-2xl p-5">
          <h3 className="flex items-center gap-2 text-sm font-black uppercase tracking-wide text-amber-200">
            <Activity className="h-4 w-4" />
            MVP Tiap Match
          </h3>
          <div className="mt-3 flex flex-wrap gap-2">
            {matchMvps.map((m) => (
              <span
                key={m.matchNumber}
                className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-black/30 px-3 py-1.5 text-xs text-zinc-300"
              >
                <span className="font-black text-amber-300">M{m.matchNumber}</span>
                {m.name}
                <span className="text-zinc-500">({m.team})</span>
                <span className="font-bold tabular-nums text-amber-300">{m.kills} kill</span>
              </span>
            ))}
          </div>
        </section>
      )}

      {/* ---------- Konsistensi tim ---------- */}
      <section aria-label="Konsistensi tim" className="glass rounded-2xl p-5">
        <h3 className="flex items-center gap-2 text-sm font-black uppercase tracking-wide text-amber-200">
          <Activity className="h-4 w-4" />
          Konsistensi Tim
        </h3>
        <p className="mt-1 text-xs text-zinc-500">
          σ Pos = simpangan baku peringkat per match — makin kecil makin konsisten.
        </p>
        <div className="lux-scroll mt-3 max-h-80 overflow-y-auto">
          <Table>
            <TableHeader>
              <TableRow className="border-white/10">
                <TableHead className="text-zinc-400">#</TableHead>
                <TableHead className="text-zinc-400">Tim</TableHead>
                <TableHead className="text-center text-zinc-400">R</TableHead>
                <TableHead className="text-center text-zinc-400">Kill</TableHead>
                <TableHead className="text-center text-zinc-400">Rata Kill</TableHead>
                <TableHead className="text-center text-zinc-400">Win</TableHead>
                <TableHead className="text-center text-amber-300">σ Pos</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {teamStats.map((t, i) => (
                <TableRow key={t.teamName.toLowerCase()} className="border-white/5">
                  <TableCell className="w-8 font-black text-zinc-500">{i + 1}</TableCell>
                  <TableCell className="font-semibold text-zinc-200">{t.teamName}</TableCell>
                  <TableCell className="text-center tabular-nums text-zinc-400">{t.matchesPlayed}</TableCell>
                  <TableCell className="text-center tabular-nums text-zinc-400">{t.totalKills}</TableCell>
                  <TableCell className="text-center tabular-nums text-zinc-400">
                    {t.avgKills.toFixed(1)}
                  </TableCell>
                  <TableCell className="text-center tabular-nums text-zinc-400">{t.wins}</TableCell>
                  <TableCell className="text-center font-bold tabular-nums text-amber-300">
                    {t.stddev.toFixed(1)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </section>

      {/* ---------- Head-to-head ---------- */}
      <section aria-label="Head to head" className="glass rounded-2xl p-5">
        <h3 className="flex items-center gap-2 text-sm font-black uppercase tracking-wide text-amber-200">
          <Swords className="h-4 w-4" />
          Head-to-Head
        </h3>
        <div className="mt-3 max-w-xs">
          <Select value={h2hTeam} onValueChange={setH2hTeam}>
            <SelectTrigger aria-label="Pilih tim untuk head-to-head" className="w-full border-white/10 bg-black/40 text-zinc-100">
              <SelectValue placeholder="Pilih tim" />
            </SelectTrigger>
            <SelectContent className="border-white/10 bg-[#0b0d14] text-zinc-100">
              {standings.map((row) => (
                <SelectItem key={row.teamName} value={row.teamName}>
                  {row.teamName}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {h2hRows.length > 0 ? (
          <div className="lux-scroll mt-3 max-h-80 overflow-y-auto">
            <Table>
              <TableHeader>
                <TableRow className="border-white/10">
                  <TableHead className="text-zinc-400">Lawan</TableHead>
                  <TableHead className="text-center text-zinc-400">W-L-T</TableHead>
                  <TableHead className="text-center text-zinc-400">Match</TableHead>
                  <TableHead className="text-center text-amber-300">Selisih TP</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {h2hRows.map((row) => (
                  <TableRow key={row.opponent.toLowerCase()} className="border-white/5">
                    <TableCell className="font-semibold text-zinc-200">{row.opponent}</TableCell>
                    <TableCell className="text-center tabular-nums text-zinc-300">
                      <span className="text-emerald-400">{row.wins}</span>
                      <span className="text-zinc-500">-</span>
                      <span className="text-red-400">{row.losses}</span>
                      <span className="text-zinc-500">-{row.ties}</span>
                    </TableCell>
                    <TableCell className="text-center tabular-nums text-zinc-400">{row.played}</TableCell>
                    <TableCell
                      className={`text-center font-bold tabular-nums ${row.tpDiff >= 0 ? 'text-emerald-400' : 'text-red-400'}`}
                    >
                      {row.tpDiff >= 0 ? `+${row.tpDiff}` : row.tpDiff}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        ) : (
          <p className="mt-3 text-xs text-zinc-500">Pilih tim untuk melihat rekaman melawan tim lain.</p>
        )}
      </section>
    </div>
  )
}
