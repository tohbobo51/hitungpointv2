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
  'bg-amber-400 text-amber-950',
  'bg-zinc-300 text-zinc-900',
  'bg-orange-600 text-orange-50',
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
      <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-zinc-700 bg-zinc-900/40 p-10 text-center">
        <Trophy className="h-8 w-8 text-zinc-600" />
        <p className="text-sm text-zinc-400">
          Belum ada data klasemen. Match belum dimulai.
        </p>
      </div>
    )
  }

  return (
    <div className="max-h-[480px] overflow-y-auto rounded-xl border border-zinc-800 [scrollbar-width:thin]">
      <Table>
        <TableHeader className="sticky top-0 z-10 bg-zinc-900/95 backdrop-blur">
          <TableRow className="border-zinc-800 hover:bg-transparent">
            <TableHead className="w-14 text-center text-[11px] font-bold uppercase tracking-wider text-zinc-400">
              Pos
            </TableHead>
            <TableHead className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
              Tim
            </TableHead>
            <TableHead className="w-14 text-center text-[11px] font-bold uppercase tracking-wider text-zinc-400">
              R
            </TableHead>
            <TableHead className="w-16 text-center text-[11px] font-bold uppercase tracking-wider text-zinc-400">
              K
            </TableHead>
            <TableHead className="w-16 text-center text-[11px] font-bold uppercase tracking-wider text-amber-400">
              TP
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow
              key={row.teamName}
              className={cn(
                'border-zinc-800/80',
                row.position <= 3 && 'bg-zinc-900/60',
                row.position <= 3 ? 'font-semibold' : ''
              )}
            >
              <TableCell className="text-center">
                <span
                  className={cn(
                    'inline-flex h-7 w-7 items-center justify-center rounded-full text-xs font-black',
                    row.position <= 3
                      ? POS_BADGE[row.position - 1]
                      : 'bg-zinc-800 text-zinc-300'
                  )}
                >
                  {row.position === 1 ? (
                    <Crown className="h-3.5 w-3.5" />
                  ) : (
                    row.position
                  )}
                </span>
              </TableCell>
              <TableCell className="max-w-[180px] truncate text-sm text-zinc-100" title={row.teamName}>
                {row.teamName}
              </TableCell>
              <TableCell className="text-center text-sm tabular-nums text-zinc-300">
                {row.matchesPlayed}
              </TableCell>
              <TableCell className="text-center text-sm tabular-nums text-zinc-300">
                {row.kills}
              </TableCell>
              <TableCell className="text-center text-sm font-black tabular-nums text-amber-400">
                {row.totalPoints}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}
