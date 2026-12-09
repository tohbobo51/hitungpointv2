'use client'

// ============================================================
// Grafik tren poin kumulatif per tim sepanjang turnamen (recharts).
// ============================================================

import { useMemo, useState } from 'react'
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { Button } from '@/components/ui/button'
import type { MatchWithResults, StandingRow } from '@/lib/tournament'

const COLORS = [
  '#f0c75e',
  '#38bdf8',
  '#f87171',
  '#4ade80',
  '#c084fc',
  '#fb923c',
  '#2dd4bf',
  '#f472b6',
  '#a3e635',
  '#60a5fa',
  '#fbbf24',
  '#e879f9',
]

interface TrendChartProps {
  matches: MatchWithResults[]
  standings: StandingRow[]
}

export function TrendChart({ matches, standings }: TrendChartProps) {
  const [showAll, setShowAll] = useState(false)

  // Urutan tim: klasemen dulu, lalu tim lain yang muncul di hasil match
  const teamNames = useMemo(() => {
    const ordered: string[] = []
    const seen = new Set<string>()
    const push = (name: string) => {
      const key = name.trim().toLowerCase()
      if (!key || seen.has(key)) return
      seen.add(key)
      ordered.push(name)
    }
    for (const row of standings) push(row.teamName)
    for (const match of matches) for (const r of match.results) push(r.teamName)
    return ordered
  }, [standings, matches])

  // Baris data: poin kumulatif tiap tim per match (tim yang absen membawa poin terakhir)
  const data = useMemo(() => {
    const sorted = [...matches].sort((a, b) => a.matchNumber - b.matchNumber)
    const cumulative = new Map<string, number>()
    const rows: Array<Record<string, string | number>> = []
    for (const match of sorted) {
      for (const r of match.results) {
        const key = r.teamName.trim().toLowerCase()
        cumulative.set(key, (cumulative.get(key) ?? 0) + r.totalPoint)
      }
      const row: Record<string, string | number> = { match: `M${match.matchNumber}` }
      for (const team of teamNames) {
        const key = team.trim().toLowerCase()
        row[team] = cumulative.get(key) ?? 0
      }
      rows.push(row)
    }
    return rows
  }, [matches, teamNames])

  const visibleTeams = showAll ? teamNames : teamNames.slice(0, 8)
  const top8 = new Set(teamNames.slice(0, 8))

  if (matches.length === 0) {
    return (
      <div className="glass rounded-2xl border-dashed p-10 text-center text-sm text-zinc-400">
        Belum ada match — grafik tren akan muncul setelah hasil pertama tersimpan.
      </div>
    )
  }

  return (
    <div className="glass rounded-2xl p-4 sm:p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-zinc-400">
          Total poin kumulatif tiap tim per match. Tim yang absen tetap membawa poin terakhirnya.
        </p>
        {teamNames.length > 8 && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => setShowAll((v) => !v)}
            className="rounded-full border-white/15 bg-white/[0.03] text-zinc-300 hover:bg-white/10 hover:text-amber-200"
          >
            {showAll ? 'Tampilkan 8 besar saja' : `Tampilkan semua (${teamNames.length} tim)`}
          </Button>
        )}
      </div>
      <div className="h-[340px] w-full">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
            <CartesianGrid stroke="rgba(255,255,255,0.08)" strokeDasharray="3 3" />
            <XAxis dataKey="match" tick={{ fill: '#a1a1aa', fontSize: 12 }} stroke="rgba(255,255,255,0.15)" />
            <YAxis tick={{ fill: '#a1a1aa', fontSize: 12 }} stroke="rgba(255,255,255,0.15)" width={36} />
            <Tooltip
              contentStyle={{
                background: 'rgba(11,13,20,0.95)',
                border: '1px solid rgba(255,255,255,0.12)',
                borderRadius: 12,
                fontSize: 12,
                color: '#e4e4e7',
              }}
              labelStyle={{ color: '#f0c75e', fontWeight: 700 }}
            />
            <Legend
              wrapperStyle={{ fontSize: 11, lineHeight: '18px' }}
              iconType="plainline"
              formatter={(value: string) => (
                <span style={{ color: top8.has(value) ? '#e4e4e7' : '#a1a1aa' }}>{value}</span>
              )}
            />
            {visibleTeams.map((team, i) => (
              <Line
                key={team}
                type="monotone"
                dataKey={team}
                stroke={COLORS[i % COLORS.length]}
                strokeWidth={2}
                dot={false}
                connectNulls
                isAnimationActive={false}
              />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
}
