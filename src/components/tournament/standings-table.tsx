'use client'

import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Crown, Trophy } from 'lucide-react'
import type { StandingRow } from '@/lib/tournament'
import { cn } from '@/lib/utils'

const POS_BADGE = [
  'bg-gradient-to-b from-amber-200 via-amber-400 to-amber-600 text-[#241703] shadow-[0_0_14px_rgba(240,199,94,0.5)]',
  'bg-gradient-to-b from-white via-zinc-300 to-zinc-500 text-zinc-900',
  'bg-gradient-to-b from-orange-400 via-orange-600 to-orange-800 text-orange-50',
] as const

export function StandingsTable({
  standings,
  maxRows,
}: {
  standings: StandingRow[]
  maxRows?: number
}) {
  const rows = maxRows ? standings.slice(0, maxRows) : standings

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
            <TableHead className="w-14 text-center text-[11px] font-black uppercase tracking-[0.18em] text-zinc-400">
              R
            </TableHead>
            <TableHead className="w-16 text-center text-[11px] font-black uppercase tracking-[0.18em] text-zinc-400">
              K
            </TableHead>
            <TableHead className="w-16 text-center text-[11px] font-black uppercase tracking-[0.18em] text-amber-300">
              TP
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow
              key={row.teamName}
              className={cn(
                'border-white/5 transition-colors hover:bg-white/[0.04]',
                row.position <= 3 && 'bg-amber-400/[0.05]',
                row.position <= 3 ? 'font-semibold' : ''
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
                {row.teamName}
              </TableCell>
              <TableCell className="text-center text-sm tabular-nums text-zinc-400">
                {row.matchesPlayed}
              </TableCell>
              <TableCell className="text-center text-sm tabular-nums text-zinc-300">
                {row.kills}
              </TableCell>
              <TableCell className="text-center text-sm font-black tabular-nums text-amber-300 [text-shadow:0_0_12px_rgba(240,199,94,0.35)]">
                {row.totalPoints}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}
