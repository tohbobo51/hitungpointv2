'use client'

import { useEffect, useRef, useState } from 'react'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Crown, Minus, TrendingDown, TrendingUp, Trophy } from 'lucide-react'
import type { RushState } from '@/lib/champion-rush'
import type { StandingRow, TrendInfo } from '@/lib/tournament'
import { cn } from '@/lib/utils'

const POS_BADGE = [
  'bg-gradient-to-b from-amber-200 via-amber-400 to-amber-600 text-[#241703] shadow-[0_0_14px_rgba(240,199,94,0.5)]',
  'bg-gradient-to-b from-white via-zinc-300 to-zinc-500 text-zinc-900',
  'bg-gradient-to-b from-orange-400 via-orange-600 to-orange-800 text-orange-50',
] as const

type FlashDir = 'up' | 'down'

export function StandingsTable({
  standings,
  maxRows,
  trend,
  rush,
}: {
  standings: StandingRow[]
  maxRows?: number
  trend?: Map<string, TrendInfo>
  /** Status Champion Rush seri ini (opsional — bila tidak dikirim, tampilan klasik) */
  rush?: RushState
}) {
  const rows = maxRows ? standings.slice(0, maxRows) : standings
  const champKey = rush?.champion ? rush.champion.teamName.trim().replace(/\s+/g, ' ').toLowerCase() : null
  const contenderPoints = new Map<string, number>(
    (rush?.contenders ?? []).map((c) => [c.teamName.trim().replace(/\s+/g, ' ').toLowerCase(), c.totalPoints])
  )

  // ---- Animasi kilat saat posisi berubah (live feel) ----
  const prevPosRef = useRef<Map<string, number> | null>(null)
  const [flash, setFlash] = useState<Map<string, FlashDir>>(new Map())

  useEffect(() => {
    const prev = prevPosRef.current
    prevPosRef.current = new Map(
      standings.map((r) => [r.teamName.toLowerCase(), r.position])
    )
    if (!prev || prev.size === 0) return // skip load pertama

    const next = new Map<string, FlashDir>()
    for (const r of standings) {
      const key = r.teamName.toLowerCase()
      const before = prev.get(key)
      if (before === undefined) continue
      if (r.position < before) next.set(key, 'up')
      else if (r.position > before) next.set(key, 'down')
    }
    if (next.size === 0) return
    // setState lewat callback agar tidak sinkron di body effect (react-hooks rules)
    const t1 = setTimeout(() => setFlash(next), 0)
    const t2 = setTimeout(() => setFlash(new Map()), 2600)
    return () => {
      clearTimeout(t1)
      clearTimeout(t2)
    }
  }, [standings])

  if (rows.length === 0) {
    return (
      <div className="glass flex flex-col items-center gap-3 rounded-2xl border-dashed p-12 text-center">
        <Trophy className="h-9 w-9 text-zinc-600" />
        <p className="text-sm text-zinc-400">
          Belum ada data klasemen. Match belum dimulai.
        </p>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-3">
      {/* Banner Champion Rush (hanya bila sistem aktif di seri ini) */}
      {rush?.enabled && (
        <div
          className={cn(
            'rounded-2xl border p-4',
            rush.champion
              ? 'border-amber-400/40 bg-gradient-to-r from-amber-400/15 via-amber-300/[0.08] to-transparent'
              : 'border-red-400/30 bg-red-400/[0.05]'
          )}
        >
          {rush.champion ? (
            <>
              <p className="font-display text-lg font-black tracking-wide text-amber-200">
                🏆 JUARA: {rush.champion.teamName}
              </p>
              <p className="mt-0.5 text-xs text-zinc-400">
                {rush.champion.reason === 'BOOYAH'
                  ? `Booyah setelah Champion Rush — dikunci di match ${rush.champion.matchNumber}`
                  : `Poin terbanyak saat batas ${rush.cap} match tercapai`}
              </p>
            </>
          ) : (
            <>
              <p className="text-sm font-black tracking-wide text-amber-200">
                ⚡ Champion Rush — target {rush.threshold} poin
                {rush.cap > 0 ? ` · batas ${rush.cap} match` : ' · unlimited match'}
              </p>
              <p className="mt-0.5 text-xs text-zinc-400">
                {rush.contenders.length > 0
                  ? 'Tim 🔥 lolos Champion Rush — menang otomatis bila meraih Booyah.'
                  : 'Belum ada tim yang mencapai target poin.'}
              </p>
              {rush.contenders.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {rush.contenders.map((c) => (
                    <span
                      key={c.teamName}
                      className="inline-flex items-center gap-1 rounded-full border border-red-400/30 bg-red-500/15 px-2 py-0.5 text-[10px] font-black text-red-200"
                    >
                      🔥 {c.teamName} · {c.totalPoints}/{rush.threshold}
                    </span>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}
      <div className="lux-scroll glass max-h-[520px] overflow-y-auto rounded-2xl">
      <Table>
        <TableHeader className="sticky top-0 z-10 bg-[#0a0c12]/92 backdrop-blur-md">
          <TableRow className="border-white/10 hover:bg-transparent">
            <TableHead className="w-14 text-center text-[11px] font-black uppercase tracking-[0.18em] text-zinc-400">
              Pos
            </TableHead>
            <TableHead className="text-[11px] font-black uppercase tracking-[0.18em] text-zinc-400">
              Tim
            </TableHead>
            <TableHead className="w-14 text-center text-[11px] font-black uppercase tracking-[0.18em] text-zinc-400" title="Placement Point">
              PP
            </TableHead>
            <TableHead className="w-16 text-center text-[11px] font-black uppercase tracking-[0.18em] text-zinc-400">
              K
            </TableHead>
            <TableHead className="w-16 text-center text-[11px] font-black uppercase tracking-[0.18em] text-amber-300">
              TP
            </TableHead>
            {trend && <TableHead className="w-16 text-center text-[11px] font-black uppercase tracking-[0.18em] text-zinc-400">
              Trend
            </TableHead>}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => {
            const key = row.teamName.toLowerCase()
            const dir = flash.get(key)
            const t = trend?.get(key)
            return (
              <TableRow
                key={row.teamName}
                className={cn(
                  'border-white/5 transition-colors hover:bg-white/[0.04]',
                  row.position <= 3 && 'bg-amber-400/[0.05]',
                  row.position <= 3 ? 'font-semibold' : '',
                  dir === 'up' && 'row-flash-up',
                  dir === 'down' && 'row-flash-down'
                )}
              >
                <TableCell className="text-center">
                  <span
                    className={cn(
                      'inline-flex h-7 w-7 items-center justify-center rounded-full text-xs font-black',
                      row.position <= 3
                        ? POS_BADGE[row.position - 1]
                        : 'border border-white/10 bg-white/[0.06] text-zinc-300'
                    )}
                  >
                    {row.position === 1 ? (
                      <Crown className="h-3.5 w-3.5" />
                    ) : (
                      row.position
                    )}
                  </span>
                </TableCell>
                <TableCell
                  className="max-w-[180px] truncate text-sm text-zinc-100"
                  title={row.teamName}
                >
                  <span className="flex items-center gap-1.5">
                    <span className="truncate">{row.teamName}</span>
                    {rush?.enabled && champKey === key && (
                      <span className="inline-flex shrink-0 items-center rounded-full border border-amber-300/40 bg-amber-400/20 px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wider text-amber-200">
                        🏆 Juara
                      </span>
                    )}
                    {rush?.enabled && !rush.champion && contenderPoints.has(key) && (
                      <span
                        className="inline-flex shrink-0 items-center rounded-full border border-red-400/30 bg-red-500/15 px-1.5 py-0.5 text-[9px] font-black text-red-200"
                        title={`Champion Rush ${contenderPoints.get(key)}/${rush.threshold} — menang otomatis bila Booyah`}
                      >
                        🔥 {contenderPoints.get(key)}/{rush.threshold}
                      </span>
                    )}
                  </span>
                </TableCell>
                <TableCell className="text-center text-sm tabular-nums text-zinc-400">
                  {row.placementPoints}
                </TableCell>
                <TableCell className="text-center text-sm tabular-nums text-zinc-300">
                  {row.kills}
                </TableCell>
                <TableCell className="text-center text-sm font-black tabular-nums text-amber-300 [text-shadow:0_0_12px_rgba(240,199,94,0.35)]">
                  {row.totalPoints}
                </TableCell>
                {trend && <TableCell className="text-center">
                  <TrendCell delta={t?.delta ?? null} />
                </TableCell>}
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
      </div>
    </div>
  )
}

function TrendCell({ delta }: { delta: number | null }) {
  if (delta === null) {
    return (
      <span className="inline-flex items-center gap-0.5 text-[10px] font-black uppercase text-amber-200/80">
        Baru
      </span>
    )
  }
  if (delta === 0) {
    return <Minus className="mx-auto h-3.5 w-3.5 text-zinc-600" aria-label="Posisi tetap" />
  }
  if (delta > 0) {
    return (
      <span
        className="inline-flex items-center gap-0.5 text-xs font-black text-emerald-400"
        aria-label={`Naik ${delta} posisi`}
      >
        <TrendingUp className="h-3.5 w-3.5" />
        {delta}
      </span>
    )
  }
  return (
    <span
      className="inline-flex items-center gap-0.5 text-xs font-black text-red-400"
      aria-label={`Turun ${Math.abs(delta)} posisi`}
    >
      <TrendingDown className="h-3.5 w-3.5" />
      {Math.abs(delta)}
    </span>
  )
}
