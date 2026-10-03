'use client'

import { Crown, Medal, Swords } from 'lucide-react'
import type { StandingRow } from '@/lib/tournament'

const PODIUM_STYLES = [
  {
    // Champion (#1)
    ring: 'border-amber-400/80',
    bg: 'bg-gradient-to-b from-amber-400/25 via-amber-500/10 to-transparent',
    badge: 'bg-gradient-to-b from-amber-300 to-amber-500 text-amber-950 shadow-lg shadow-amber-500/30',
    label: 'text-amber-300',
    chip: 'bg-amber-400/15 text-amber-300 border-amber-400/30',
  },
  {
    // Runner-up (#2)
    ring: 'border-zinc-300/60',
    bg: 'bg-gradient-to-b from-zinc-300/20 via-zinc-400/5 to-transparent',
    badge: 'bg-gradient-to-b from-zinc-200 to-zinc-400 text-zinc-900',
    label: 'text-zinc-200',
    chip: 'bg-zinc-300/10 text-zinc-200 border-zinc-300/25',
  },
  {
    // 3rd place
    ring: 'border-orange-700/70',
    bg: 'bg-gradient-to-b from-orange-700/20 via-orange-800/5 to-transparent',
    badge: 'bg-gradient-to-b from-orange-500 to-orange-700 text-orange-50',
    label: 'text-orange-400',
    chip: 'bg-orange-600/15 text-orange-300 border-orange-500/30',
  },
] as const

export function Podium({ top3 }: { top3: StandingRow[] }) {
  if (top3.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-zinc-700 bg-zinc-900/40 p-8 text-center text-sm text-zinc-400">
        Klasemen akan tampil di sini setelah hasil match pertama diinput admin.
      </div>
    )
  }

  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
      {top3.map((row, i) => {
        const s = PODIUM_STYLES[i]
        const isChampion = i === 0
        return (
          <div
            key={row.teamName}
            className={`relative flex flex-col items-center rounded-xl border-2 ${s.ring} ${s.bg} p-4 ${
              isChampion ? 'sm:-order-1 sm:scale-[1.04]' : ''
            }`}
          >
            {isChampion && (
              <Crown className="absolute -top-4 h-7 w-7 text-amber-300 drop-shadow-[0_2px_6px_rgba(251,191,36,0.6)]" />
            )}
            <div
              className={`mb-2 flex h-11 w-11 items-center justify-center rounded-full text-lg font-black ${s.badge}`}
            >
              {row.position}
            </div>
            <p
              className={`max-w-full truncate text-center text-base font-bold ${s.label}`}
              title={row.teamName}
            >
              {row.teamName}
            </p>
            <div className="mt-2 flex items-center gap-2 text-xs">
              <span
                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-semibold ${s.chip}`}
              >
                <Swords className="h-3 w-3" /> {row.kills} kill
              </span>
              <span
                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-bold ${s.chip}`}
              >
                <Medal className="h-3 w-3" /> {row.totalPoints} TP
              </span>
            </div>
            {isChampion && (
              <span className="mt-2 text-[10px] font-bold uppercase tracking-[0.25em] text-amber-300/90">
                Champion
              </span>
            )}
          </div>
        )
      })}
    </div>
  )
}
