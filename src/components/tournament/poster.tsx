'use client'

import { forwardRef } from 'react'
import type { StandingRow } from '@/lib/tournament'

// ============================================================
// Poster Rekap Hasil Turnamen
// CATATAN: Semua styling memakai inline style dengan warna HEX
// murni + layout flex agar 100% kompatibel dengan html2canvas
// (tidak mendukung oklch / CSS grid / box-shadow).
// ============================================================

const C = {
  bg: '#0c0e13',
  panel: '#14171f',
  panelBorder: '#2a2f3d',
  orange: '#f97316',
  orangeDeep: '#c2410c',
  amber: '#fbbf24',
  gold: '#f59e0b',
  goldLight: '#fde68a',
  silver: '#d4d4d8',
  bronze: '#ea580c',
  white: '#fafafa',
  muted: '#9ca3af',
  rowAlt: '#181c26',
  rowTop: '#2a2113',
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
        ? { accent: C.gold, light: C.goldLight, plate: '#3a2c0e' }
        : row.position === 2
          ? { accent: C.silver, light: '#f4f4f5', plate: '#2b2d33' }
          : { accent: C.bronze, light: '#fdba74', plate: '#331c0d' }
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
              color: C.amber,
              marginBottom: 2,
              fontWeight: 900,
              letterSpacing: 2,
            }}
          >
            ★ CHAMPION ★
          </div>
        )}
        <div
          style={{
            width: '100%',
            background: `linear-gradient(180deg, ${colors.plate} 0%, #14171f 100%)`,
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
              color: '#1c1917',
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
            background: `linear-gradient(180deg, ${colors.accent}33 0%, #0c0e13 100%)`,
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
        background: `linear-gradient(160deg, #17131f 0%, ${C.bg} 34%, #14100c 100%)`,
        fontFamily: 'Arial, Helvetica, sans-serif',
        color: C.white,
        padding: '36px 40px 28px',
        position: 'relative',
      }}
    >
      {/* Aksen dekoratif atas */}
      <div
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          height: 6,
          background: `linear-gradient(90deg, ${C.orange} 0%, ${C.amber} 50%, ${C.orangeDeep} 100%)`,
        }}
      />
      <div
        style={{
          position: 'absolute',
          top: 18,
          right: 28,
          width: 150,
          height: 150,
          borderRadius: '50%',
          border: `2px solid ${C.orange}22`,
        }}
      />

      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
        <div
          style={{
            width: 58,
            height: 58,
            borderRadius: 14,
            background: `linear-gradient(135deg, ${C.orange} 0%, ${C.orangeDeep} 100%)`,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: 28,
            fontWeight: 900,
            color: '#fff',
          }}
        >
          FF
        </div>
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <span
            style={{
              fontSize: 13,
              fontWeight: 800,
              letterSpacing: 4,
              color: C.orange,
              textTransform: 'uppercase',
            }}
          >
            Rekap Hasil Turnamen
          </span>
          <span
            style={{
              fontSize: 30,
              fontWeight: 900,
              letterSpacing: 0.5,
              textTransform: 'uppercase',
              lineHeight: 1.3,
            }}
          >
            {trunc(tournamentName.toUpperCase(), 26)}
          </span>
        </div>
      </div>

      <div
        style={{
          marginTop: 18,
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          background: C.panel,
          border: `1px solid ${C.panelBorder}`,
          borderRadius: 10,
          padding: '8px 14px',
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
          marginTop: 26,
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
          marginTop: 26,
          border: `1px solid ${C.panelBorder}`,
          borderRadius: 12,
          overflow: 'hidden',
        }}
      >
        {/* Header tabel */}
        <div
          style={{
            display: 'flex',
            background: `linear-gradient(90deg, ${C.orangeDeep} 0%, ${C.orange} 100%)`,
            padding: '9px 14px',
            fontWeight: 800,
            fontSize: 12,
            letterSpacing: 1.5,
            color: '#fff',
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
              ? C.panel
              : C.rowAlt
          return (
            <div
              key={row.teamName}
              style={{
                display: 'flex',
                alignItems: 'center',
                padding: '8px 14px',
                background: bg,
                borderTop: `1px solid ${C.panelBorder}`,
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
                      : '#232838',
                    color: isTop3 ? '#1c1917' : C.muted,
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
                  color: C.amber,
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
          marginTop: 20,
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          borderTop: `1px solid ${C.panelBorder}`,
          paddingTop: 12,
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
            color: C.orange,
            textTransform: 'uppercase',
          }}
        >
          AI Scoring System
        </span>
      </div>
    </div>
  )
})
