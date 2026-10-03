'use client'

import { forwardRef } from 'react'
import type { StandingRow } from '@/lib/tournament'

// ============================================================
// Poster Rekap Hasil Turnamen — edisi "Booyah Royale Gold"
// CATATAN: Semua styling memakai inline style dengan warna HEX
// murni + layout flex agar 100% kompatibel dengan html2canvas
// (tidak mendukung oklch / CSS grid / box-shadow).
// Background memakai url(/bg-poster.jpg) same-origin — aman.
// ============================================================

const C = {
  bg: '#0a0b0f',
  panel: 'rgba(10, 12, 18, 0.72)',
  panelBorder: '#8a5a13',
  gold: '#f0c75e',
  goldLight: '#f7e3ae',
  goldDeep: '#8a5a13',
  goldDark: '#241703',
  silver: '#d4d4d8',
  bronze: '#ea580c',
  white: '#fafafa',
  muted: '#b9a77a',
  rowAlt: 'rgba(255, 255, 255, 0.03)',
  rowTop: 'rgba(240, 199, 94, 0.10)',
}

function formatTanggalID(d: Date): string {
  const bulan = [
    'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
    'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
  ]
  return `${d.getDate()} ${bulan[d.getMonth()]} ${d.getFullYear()}`
}

// Pangkas nama tim via JS (bukan CSS ellipsis) karena html2canvas
// memotong teks secara salah saat overflow:hidden dipakai.
const trunc = (s: string, n: number) =>
  s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s

export const RecapPoster = forwardRef<
  HTMLDivElement,
  { tournamentName: string; standings: StandingRow[]; totalMatches: number }
>(function RecapPoster({ tournamentName, standings, totalMatches }, ref) {
  const top3 = standings.slice(0, 3)
  const podiumOrder = [top3[1], top3[0], top3[2]].filter(Boolean) // 2 - 1 - 3
  const dateStr = formatTanggalID(new Date())

  const podiumBox = (row: StandingRow, idx: number) => {
    const isFirst = row.position === 1
    const colors =
      row.position === 1
        ? { accent: C.gold, light: C.goldLight, plate: 'rgba(138, 90, 19, 0.4)' }
        : row.position === 2
          ? { accent: C.silver, light: '#f4f4f5', plate: 'rgba(90, 92, 100, 0.35)' }
          : { accent: C.bronze, light: '#fdba74', plate: 'rgba(120, 40, 8, 0.4)' }
    const height = isFirst ? 96 : row.position === 2 ? 76 : 64

    return (
      <div
        key={row.teamName + idx}
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          flex: isFirst ? 1.15 : 1,
        }}
      >
        {isFirst && (
          <div
            style={{
              fontSize: 22,
              color: C.gold,
              marginBottom: 2,
              fontWeight: 900,
              letterSpacing: 3,
            }}
          >
            ★ CHAMPION ★
          </div>
        )}
        <div
          style={{
            width: '100%',
            background: `linear-gradient(180deg, ${colors.plate} 0%, rgba(8, 9, 14, 0.9) 100%)`,
            border: `2px solid ${colors.accent}`,
            borderRadius: 12,
            padding: '10px 8px',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
          }}
        >
          <div
            style={{
              width: 44,
              height: 44,
              borderRadius: '50%',
              background: colors.accent,
              color: C.goldDark,
              fontWeight: 900,
              fontSize: 22,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            {row.position}
          </div>
          <div
            style={{
              marginTop: 8,
              fontWeight: 800,
              fontSize: isFirst ? 16 : 14,
              lineHeight: 1.5,
              color: colors.light,
              maxWidth: '100%',
              whiteSpace: 'nowrap',
            }}
          >
            {trunc(row.teamName, 18)}
          </div>
          <div style={{ marginTop: 2, fontSize: 12, lineHeight: 1.5, color: C.muted }}>
            {row.kills} kill · {row.totalPoints} TP
          </div>
        </div>
        <div
          style={{
            width: '86%',
            height,
            background: `linear-gradient(180deg, ${colors.accent}44 0%, rgba(8, 9, 14, 0) 100%)`,
            borderTop: `3px solid ${colors.accent}`,
            borderRadius: '0 0 8px 8px',
          }}
        />
      </div>
    )
  }

  return (
    <div
      ref={ref}
      style={{
        width: 800,
        backgroundColor: C.bg,
        backgroundImage: 'url(/bg-poster.jpg)',
        backgroundSize: '100% 100%',
        backgroundPosition: 'center',
        backgroundRepeat: 'no-repeat',
        fontFamily: 'Arial, Helvetica, sans-serif',
        color: C.white,
        padding: '56px 64px 48px',
        position: 'relative',
      }}
    >
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
        <div
          style={{
            width: 60,
            height: 60,
            borderRadius: 14,
            background:
              'linear-gradient(135deg, #f7e3ae 0%, #f0c75e 45%, #8a5a13 100%)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: 26,
            fontWeight: 900,
            color: C.goldDark,
          }}
        >
          FF
        </div>
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <span
            style={{
              fontSize: 13,
              fontWeight: 800,
              letterSpacing: 5,
              color: C.gold,
              textTransform: 'uppercase',
            }}
          >
            Rekap Hasil Turnamen
          </span>
          <span
            style={{
              fontSize: 29,
              fontWeight: 900,
              letterSpacing: 0.5,
              textTransform: 'uppercase',
              lineHeight: 1.3,
              color: C.goldLight,
            }}
          >
            {trunc(tournamentName.toUpperCase(), 26)}
          </span>
        </div>
      </div>

      <div
        style={{
          marginTop: 20,
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          background: C.panel,
          border: '1px solid rgba(240, 199, 94, 0.35)',
          borderRadius: 10,
          padding: '9px 14px',
        }}
      >
        <span style={{ fontSize: 12, color: C.muted, fontWeight: 700, letterSpacing: 1 }}>
          TOTAL {totalMatches} MATCH SELESAI
        </span>
        <span style={{ fontSize: 12, color: C.muted, fontWeight: 700, letterSpacing: 1 }}>
          {dateStr}
        </span>
      </div>

      {/* Podium */}
      <div
        style={{
          marginTop: 28,
          display: 'flex',
          alignItems: 'flex-end',
          gap: 12,
        }}
      >
        {podiumOrder.map((row, i) => podiumBox(row, i))}
        {top3.length === 0 && (
          <div style={{ width: '100%', textAlign: 'center', color: C.muted, padding: 30 }}>
            Belum ada data
          </div>
        )}
      </div>

      {/* Tabel Klasemen */}
      <div
        style={{
          marginTop: 28,
          border: '1px solid rgba(240, 199, 94, 0.4)',
          borderRadius: 12,
          overflow: 'hidden',
          background: C.panel,
        }}
      >
        {/* Header tabel — gradasi emas */}
        <div
          style={{
            display: 'flex',
            background:
              'linear-gradient(90deg, #8a5a13 0%, #f0c75e 50%, #8a5a13 100%)',
            padding: '10px 14px',
            fontWeight: 900,
            fontSize: 12,
            letterSpacing: 1.5,
            color: C.goldDark,
          }}
        >
          <div style={{ width: 64, textAlign: 'center' }}>POS</div>
          <div style={{ flex: 1 }}>TIM</div>
          <div style={{ width: 90, textAlign: 'center' }}>R</div>
          <div style={{ width: 90, textAlign: 'center' }}>K</div>
          <div style={{ width: 90, textAlign: 'center' }}>TP</div>
        </div>

        {standings.map((row, i) => {
          const isTop3 = row.position <= 3
          const bg = isTop3
            ? C.rowTop
            : i % 2 === 0
              ? 'rgba(8, 9, 14, 0.55)'
              : C.rowAlt
          return (
            <div
              key={row.teamName}
              style={{
                display: 'flex',
                alignItems: 'center',
                padding: '8px 14px',
                background: bg,
                borderTop: '1px solid rgba(240, 199, 94, 0.14)',
                fontSize: 14,
              }}
            >
              <div style={{ width: 64, textAlign: 'center' }}>
                <span
                  style={{
                    display: 'inline-block',
                    width: 26,
                    height: 26,
                    lineHeight: '26px',
                    borderRadius: '50%',
                    background: isTop3
                      ? row.position === 1
                        ? C.gold
                        : row.position === 2
                          ? C.silver
                          : C.bronze
                      : 'rgba(255, 255, 255, 0.08)',
                    color: isTop3 ? C.goldDark : C.muted,
                    fontWeight: 900,
                    fontSize: 12,
                  }}
                >
                  {row.position}
                </span>
              </div>
              <div
                style={{
                  flex: 1,
                  fontWeight: isTop3 ? 800 : 600,
                  lineHeight: 1.6,
                  color: isTop3 ? C.goldLight : C.white,
                  whiteSpace: 'nowrap',
                  paddingRight: 12,
                }}
              >
                {trunc(row.teamName, 30)}
              </div>
              <div
                style={{
                  width: 90,
                  textAlign: 'center',
                  color: C.muted,
                  fontVariantNumeric: 'tabular-nums',
                  fontWeight: 700,
                }}
              >
                {row.matchesPlayed}
              </div>
              <div
                style={{
                  width: 90,
                  textAlign: 'center',
                  color: C.white,
                  fontVariantNumeric: 'tabular-nums',
                  fontWeight: 700,
                }}
              >
                {row.kills}
              </div>
              <div
                style={{
                  width: 90,
                  textAlign: 'center',
                  color: C.gold,
                  fontVariantNumeric: 'tabular-nums',
                  fontWeight: 900,
                  fontSize: 15,
                }}
              >
                {row.totalPoints}
              </div>
            </div>
          )
        })}
      </div>

      {/* Footer */}
      <div
        style={{
          marginTop: 22,
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          borderTop: '1px solid rgba(240, 199, 94, 0.3)',
          paddingTop: 14,
        }}
      >
        <span style={{ fontSize: 11, color: C.muted, letterSpacing: 1 }}>
          PP: Rank 1 = 12 poin · s.d. Rank 10 = 1 poin &nbsp;|&nbsp; KP: 1 kill = 1 poin
        </span>
        <span
          style={{
            fontSize: 11,
            fontWeight: 800,
            letterSpacing: 2,
            color: C.gold,
            textTransform: 'uppercase',
          }}
        >
          ★ AI Scoring System
        </span>
      </div>
    </div>
  )
})
