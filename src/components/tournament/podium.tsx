'use client'

import { Crown, Medal, Swords } from 'lucide-react'
import type { StandingRow } from '@/lib/tournament'

const PODIUM_STYLES = [
  {
    // Champion (#1) — emas
    ring: 'border-amber-300/50',
    bg: 'bg-gradient-to-b from-amber-400/[0.18] via-amber-400/[0.05] to-transparent',
    glow: 'animate-glow',
    badge:
      'bg-gradient-to-b from-amber-200 via-amber-400 to-amber-600 text-[#241703] shadow-[0_0_26px_rgba(240,199,94,0.55)]',
    label: 'text-amber-100',
    chip: 'bg-amber-400/10 text-amber-200 border-amber-300/35',
    crown: 'text-amber-200 drop-shadow-[0_2px_10px_rgba(240,199,94,0.8)]',
    caption: 'text-amber-200/90',
  },
  {
    // Runner-up (#2) — perak
    ring: 'border-zinc-300/40',
    bg: 'bg-gradient-to-b from-zinc-300/[0.14] via-zinc-400/[0.04] to-transparent',
    glow: '',
    badge:
      'bg-gradient-to-b from-white via-zinc-300 to-zinc-500 text-zinc-900 shadow-[0_0_20px_rgba(212,212,216,0.35)]',
    label: 'text-zinc-100',
    chip: 'bg-zinc-300/10 text-zinc-200 border-zinc-300/30',
    crown: '',
    caption: '',
  },
  {
    // 3rd place — perunggu
    ring: 'border-orange-700/60',
    bg: 'bg-gradient-to-b from-orange-700/[0.16] via-orange-800/[0.04] to-transparent',
    glow: '',
    badge:
      'bg-gradient-to-b from-orange-400 via-orange-600 to-orange-800 text-orange-50 shadow-[0_0_20px_rgba(234,88,12,0.4)]',
    label: 'text-orange-200',
    chip: 'bg-orange-500/10 text-orange-300 border-orange-400/30',
    crown: '',
    caption: '',
  },
] as const

export function Podium({ top3 }: { top3: StandingRow[] }) {
  if (top3.length === 0) {
    return (
      <div className="glass rounded-2xl border-dashed p-10 text-center text-sm text-zinc-400">
        Klasemen akan tampil di sini setelah hasil match pertama diinput admin.
      </div>
    )
  }

  return (
    <div className="grid grid-cols-1 items-stretch gap-4 sm:grid-cols-3">
      {top3.map((row, i) => {
        const s = PODIUM_STYLES[i]
        const isChampion = i === 0
        return (
          <div
            key={row.teamName}
            className={`relative ${isChampion ? 'sm:-order-1 sm:scale-[1.05]' : ''}`}
          >
            {/* Mahkota di luar kartu agar tidak terpotong overflow-hidden */}
            {isChampion && (
              <Crown className={`absolute -top-4 left-1/2 z-10 h-8 w-8 -translate-x-1/2 ${s.crown}`} />
            )}
            <div
              className={`glass relative flex flex-col items-center overflow-hidden rounded-2xl border-2 p-5 pt-6 ${s.ring} ${s.bg} ${s.glow}`}
            >
              {/* Kilau menyapu pada kartu champion */}
              {isChampion && (
                <span
                  aria-hidden
                  className="animate-shimmer pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-amber-100/25 to-transparent"
                />
              )}
              {/* Alur cahaya atas */}
              <span
                aria-hidden
                className="pointer-events-none absolute -top-16 left-1/2 h-32 w-56 -translate-x-1/2 rounded-full bg-amber-300/15 blur-3xl"
              />

              <div
                className={`mb-3 flex h-12 w-12 items-center justify-center rounded-full text-xl font-black ${s.badge}`}
              >
                {row.position}
              </div>
              <p
                className={`max-w-full truncate text-center font-display text-base font-black uppercase tracking-wider ${s.label}`}
                title={row.teamName}
              >
                {row.teamName}
              </p>
              <div className="mt-3 flex flex-wrap items-center justify-center gap-2 text-xs">
                <span
                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 font-semibold ${s.chip}`}
                >
                  <Swords className="h-3 w-3" /> {row.kills} kill
                </span>
                <span
                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 font-semibold ${s.chip}`}
                  title="Placement Point"
                >
                  {row.placementPoints} PP
                </span>
                <span
                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 font-bold ${s.chip}`}
                >
                  <Medal className="h-3 w-3" /> {row.totalPoints} TP
                </span>
              </div>
              {isChampion && (
                <span className="mt-3 text-[10px] font-black uppercase tracking-[0.35em] text-amber-200/90">
                  ★ Champion ★
                </span>
              )}
            </div>
          </div>
        )
      })}
    </div>
  )
}
