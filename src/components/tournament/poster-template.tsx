'use client'

import { forwardRef, useEffect, useRef } from 'react'
import { Anton, Roboto_Condensed } from 'next/font/google'
import type { MatchWithResults, StandingRow } from '@/lib/tournament'

// ============================================================
// POSTER 2 — Rekap Hasil Turnamen di atas template gambar FF
// ("Fast Tournament"). Semua teks digambar di <canvas> memakai
// koordinat piksel template, jadi posisinya tidak bergeser saat
// diekspor. Keterangan mengikuti Poster 1 (klasemen):
//   per match PP/K/TP · total TP/TK ·
//   legenda PP : Point Placement · K : Kill · TP : Total Point ·
//   TK : Total Kill.
// Kalau template diganti, sesuaikan koordinat di LAYOUT.
// ============================================================

const titleFont = Anton({ weight: '400', subsets: ['latin'] })
const bodyFont = Roboto_Condensed({ weight: ['600', '700'], subsets: ['latin'] })

const TEMPLATE_SRC = '/poster-template.jpg'
const TEMPLATE_W = 1438
const TEMPLATE_H = 2576
const VIEW_W = 800
const VIEW_H = Math.round((TEMPLATE_H * VIEW_W) / TEMPLATE_W)
// 2x ukuran tampil, sama dengan skala ekspor PNG
const OUTPUT_W = VIEW_W * 2

// Koordinat = file teruji user (poster-template.tsx.txt): posisi sudah
// dicek langsung di atas template dan teks tidak keluar kotak.
const LAYOUT = {
  centerX: 719,
  // pita emas kosong di bawah judul template (y 278-345)
  ribbon: { y: 314, maxW: 620, size: 50 },
  heading: { y: 585, maxW: 1330 },
  subheading: { y: 695, maxW: 1250 },
  // urutan: juara 1, 2, 3 — PP/K/TP di atas dua kotak statistik
  podium: [
    { nameX: 762, nameY: 993, nameW: 325, nameSize: 70, midX: 726, labelY: 1054, valueY: 1092, labelSize: 21, valueSize: 44, statW: 400 },
    { nameX: 333, nameY: 1000, nameW: 255, nameSize: 60, midX: 274, labelY: 1060, valueY: 1096, labelSize: 19, valueSize: 37, statW: 340 },
    { nameX: 1235, nameY: 1000, nameW: 252, nameSize: 52, midX: 1182, labelY: 1060, valueY: 1096, labelSize: 19, valueSize: 37, statW: 345 },
  ],
  headerY: 1272,
  rowY: [1376, 1459, 1541, 1625, 1709, 1794, 1879, 1961, 2047, 2135, 2220, 2301],
  posX: 99,
  name: { x: 180, headerX: 334, maxW: 315 },
  // posisi teruji user: kolom match & total sesuai grid template
  matches: [
    { x: 623, maxW: 192 },
    { x: 836, maxW: 190 },
    { x: 1053, maxW: 202 },
  ],
  total: { x: 1281, maxW: 208 },
  legend: { y1: 2437, y2: 2479, maxW: 505 },
}

const GOLD = '#ffd43b'
const WHITE = '#ffffff'

interface PosterProps {
  tournamentName: string
  standings: StandingRow[]
  totalMatches: number
  matches: MatchWithResults[]
}

const teamKey = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase()

let templatePromise: Promise<HTMLImageElement> | null = null
function loadTemplate(): Promise<HTMLImageElement> {
  templatePromise ??= new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => {
      templatePromise = null
      reject(new Error(`Gagal memuat ${TEMPLATE_SRC}`))
    }
    img.src = TEMPLATE_SRC
  })
  return templatePromise
}

async function loadFonts(): Promise<void> {
  // Jika font gagal dimuat, poster tetap digambar dengan font cadangan
  await Promise.allSettled([
    document.fonts.load(`400 40px ${titleFont.style.fontFamily}`),
    document.fonts.load(`600 40px ${bodyFont.style.fontFamily}`),
    document.fonts.load(`700 40px ${bodyFont.style.fontFamily}`),
  ])
}

type Face = 'title' | 'bold' | 'semi'

function font(face: Face, size: number): string {
  if (face === 'title') return `400 ${size}px ${titleFont.style.fontFamily}, Impact, sans-serif`
  const weight = face === 'bold' ? 700 : 600
  return `${weight} ${size}px ${bodyFont.style.fontFamily}, "Arial Narrow", sans-serif`
}

/** Kecilkan huruf sampai muat; bila masih terlalu panjang, potong dengan … */
function fit(ctx: CanvasRenderingContext2D, text: string, face: Face, size: number, maxW: number) {
  let s = size
  ctx.font = font(face, s)
  while (ctx.measureText(text).width > maxW && s > size * 0.55) {
    s -= 1
    ctx.font = font(face, s)
  }
  let out = text
  while (out.length > 1 && ctx.measureText(out).width > maxW) {
    out = out.replace(/.…$|.$/, '').trimEnd() + '…'
  }
  return { text: out, size: s }
}

interface TextOptions {
  face?: Face
  size: number
  maxW: number
  color?: string | CanvasGradient
  align?: 'left' | 'center'
  shadow?: number
  stroke?: number
}

/** Tulis teks dengan titik tengah vertikal di y (textBaseline middle, gaya file teruji user) */
function write(ctx: CanvasRenderingContext2D, value: string, x: number, y: number, o: TextOptions) {
  const face = o.face ?? 'bold'
  const f = fit(ctx, value, face, o.size, o.maxW)
  ctx.save()
  ctx.font = font(face, f.size)
  ctx.textAlign = o.align ?? 'center'
  ctx.textBaseline = 'middle'
  ctx.shadowColor = 'rgba(0, 0, 0, 0.9)'
  ctx.shadowBlur = o.shadow ?? 5
  ctx.shadowOffsetY = o.shadow === 0 ? 0 : 3
  if (o.stroke) {
    ctx.lineJoin = 'round'
    ctx.lineWidth = o.stroke
    ctx.strokeStyle = '#15100a'
    ctx.strokeText(f.text, x, y)
    ctx.shadowColor = 'transparent'
  }
  ctx.fillStyle = o.color ?? WHITE
  ctx.fillText(f.text, x, y)
  ctx.restore()
}

/** Deretan potongan teks beda warna dalam satu baris, rata tengah */
function writeParts(
  ctx: CanvasRenderingContext2D,
  parts: Array<{ text: string; color: string; face: Face; size: number }>,
  centerX: number,
  y: number,
  maxW: number
) {
  const measure = (scale: number) =>
    parts.reduce((sum, p) => {
      ctx.font = font(p.face, p.size * scale)
      return sum + ctx.measureText(p.text).width
    }, 0)
  const scale = Math.min(1, maxW / measure(1))
  let x = centerX - measure(scale) / 2
  ctx.save()
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.shadowColor = 'rgba(0, 0, 0, 0.9)'
  ctx.shadowBlur = 5
  ctx.shadowOffsetY = 2
  for (const p of parts) {
    ctx.font = font(p.face, p.size * scale)
    ctx.fillStyle = p.color
    ctx.fillText(p.text, x, y)
    x += ctx.measureText(p.text).width
  }
  ctx.restore()
}

/** Nama tim podium: jadi dua baris bila terlalu panjang untuk satu baris */
function writePodiumName(ctx: CanvasRenderingContext2D, name: string, x: number, y: number, maxW: number, size: number) {
  ctx.font = font('title', size * 0.72)
  const words = name.split(' ')
  if (ctx.measureText(name).width <= maxW || words.length < 2) {
    write(ctx, name, x, y, { face: 'title', size, maxW, stroke: 6 })
    return
  }
  let best = 1
  let bestWidth = Infinity
  for (let i = 1; i < words.length; i++) {
    const width = Math.max(
      ctx.measureText(words.slice(0, i).join(' ')).width,
      ctx.measureText(words.slice(i).join(' ')).width
    )
    if (width < bestWidth) {
      best = i
      bestWidth = width
    }
  }
  const lineSize = size * 0.66
  const gap = lineSize * 0.58
  write(ctx, words.slice(0, best).join(' '), x, y - gap, { face: 'title', size: lineSize, maxW, stroke: 5 })
  write(ctx, words.slice(best).join(' '), x, y + gap, { face: 'title', size: lineSize, maxW, stroke: 5 })
}

function drawPoster(ctx: CanvasRenderingContext2D, template: HTMLImageElement, props: PosterProps) {
  const { tournamentName, standings, totalMatches, matches } = props
  const L = LAYOUT
  ctx.drawImage(template, 0, 0, TEMPLATE_W, TEMPLATE_H)

  // ---------- Judul ----------
  write(ctx, tournamentName.toUpperCase(), L.centerX, L.ribbon.y, {
    face: 'title', size: L.ribbon.size, maxW: L.ribbon.maxW, color: '#1c1202', shadow: 0,
  })

  const silver = ctx.createLinearGradient(0, L.heading.y - 60, 0, L.heading.y + 60)
  silver.addColorStop(0, '#ffffff')
  silver.addColorStop(0.55, '#e4e4e7')
  silver.addColorStop(1, '#9ca3af')
  write(ctx, 'REKAPITULASI POIN TURNAMEN', L.centerX, L.heading.y, {
    face: 'title', size: 128, maxW: L.heading.maxW, color: silver, stroke: 12, shadow: 14,
  })

  // ---------- Match yang ditampilkan (template punya 3 kolom) ----------
  const ordered = [...matches].sort((a, b) => a.matchNumber - b.matchNumber)
  const shown = ordered.slice(-L.matches.length)
  const columnNumbers = shown.map((m) => m.matchNumber)
  while (columnNumbers.length < L.matches.length) {
    columnNumbers.push((columnNumbers[columnNumbers.length - 1] ?? 0) + 1)
  }

  const notes: string[] = []
  if (ordered.length > shown.length) {
    notes.push(`Menampilkan ${shown.length} match terakhir — total dihitung dari ${totalMatches} match`)
  }
  if (standings.length > L.rowY.length) notes.push(`${L.rowY.length} dari ${standings.length} tim teratas`)
  const subheading =
    notes.length > 0
      ? notes.join('  •  ')
      : `Total Akumulasi TP (M1–M${columnNumbers[columnNumbers.length - 1] ?? totalMatches}) dan TK (Total Kill)`
  write(ctx, subheading.toUpperCase(), L.centerX, L.subheading.y, {
    face: 'semi', size: 46, maxW: L.subheading.maxW,
  })

  // ---------- Podium — kotak PP/K/TP seperti Poster 1 ----------
  standings.slice(0, 3).forEach((row, i) => {
    const p = L.podium[i]
    writePodiumName(ctx, row.teamName.toUpperCase(), p.nameX, p.nameY, p.nameW, p.nameSize)
    // label kecil di atas angka: PP / K / TP
    write(ctx, 'PP / K / TP', p.midX, p.labelY, { face: 'semi', size: p.labelSize, maxW: p.statW, color: '#e8d9b0' })
    const valueColor = i === 0 ? GOLD : WHITE
    write(ctx, `${row.placementPoints} / ${row.kills} / ${row.totalPoints}`, p.midX, p.valueY, {
      face: 'title', size: p.valueSize, maxW: p.statW, color: valueColor, stroke: 3,
    })
  })

  // ---------- Kepala tabel ----------
  write(ctx, 'POS', L.posX, L.headerY, { size: 33, maxW: 90 })
  write(ctx, 'NAMA TIM', L.name.headerX, L.headerY, { size: 36, maxW: L.name.maxW })
  columnNumbers.forEach((num, i) => {
    const box = L.matches[i]
    write(ctx, `M${num}`, box.x, L.headerY - 17, { size: 31, maxW: box.maxW })
    write(ctx, 'PP / K / TP', box.x, L.headerY + 21, { face: 'semi', size: 26, maxW: box.maxW })
  })
  write(ctx, 'TOTAL AKUMULASI', L.total.x, L.headerY - 17, { size: 31, maxW: L.total.maxW, color: GOLD })
  write(ctx, 'TP / TK', L.total.x, L.headerY + 21, { face: 'semi', size: 26, maxW: L.total.maxW })

  // ---------- Isi tabel ----------
  const perMatch = shown.map(
    (m) => new Map(m.results.map((r) => [teamKey(r.teamName), r]))
  )
  standings.slice(0, L.rowY.length).forEach((row, i) => {
    const y = L.rowY[i]
    const key = teamKey(row.teamName)
    write(ctx, String(row.position), L.posX, y, { face: 'title', size: i < 3 ? 52 : 41, maxW: 80, stroke: i < 3 ? 6 : 0 })
    write(ctx, row.teamName.toUpperCase(), L.name.x, y, { size: 37, maxW: L.name.maxW, align: 'left' })
    L.matches.forEach((box, col) => {
      const r = perMatch[col]?.get(key)
      // per match: PP (placement) / K (kill) / TP (total poin match)
      write(ctx, r ? `${r.placementPoint} / ${r.kills} / ${r.totalPoint}` : '–', box.x, y, { size: 36, maxW: box.maxW })
    })
    // total: TP (akumulasi) / TK (total kill)
    write(ctx, `${row.totalPoints} / ${row.kills}`, L.total.x, y, {
      size: 40, maxW: L.total.maxW, color: i === 0 ? GOLD : WHITE,
    })
  })

  // ---------- Keterangan (sama dengan Poster 1) ----------
  const legend = (entries: Array<[string, string]>, y: number) =>
    writeParts(
      ctx,
      entries.flatMap(([k, v], i) => [
        { text: k, color: GOLD, face: 'bold' as Face, size: 28 },
        { text: ` : ${v}${i < entries.length - 1 ? '      ' : ''}`, color: WHITE, face: 'semi' as Face, size: 28 },
      ]),
      L.centerX,
      y,
      L.legend.maxW
    )
  legend([['PP', 'Point Placement'], ['K', 'Kill']], L.legend.y1)
  legend([['TP', 'Total Point'], ['TK', 'Total Kill']], L.legend.y2)
}

export const RecapPosterTemplate = forwardRef<HTMLDivElement, PosterProps>(function RecapPosterTemplate(
  { tournamentName, standings, totalMatches, matches },
  ref
) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    let cancelled = false
    Promise.all([loadTemplate(), loadFonts()])
      .then(([template]) => {
        const canvas = canvasRef.current
        if (cancelled || !canvas) return
        const scale = OUTPUT_W / TEMPLATE_W
        canvas.width = OUTPUT_W
        canvas.height = Math.round(TEMPLATE_H * scale)
        const ctx = canvas.getContext('2d')
        if (!ctx) return
        ctx.setTransform(scale, 0, 0, scale, 0, 0)
        drawPoster(ctx, template, { tournamentName, standings, totalMatches, matches })
        canvas.dataset.ready = 'true'
      })
      .catch((error) => console.error('Poster gagal digambar:', error))
    return () => {
      cancelled = true
    }
  }, [tournamentName, standings, totalMatches, matches])

  return (
    <div ref={ref} style={{ width: VIEW_W, height: VIEW_H, backgroundColor: '#0a0b0f' }}>
      <canvas
        ref={canvasRef}
        role="img"
        aria-label={`Poster rekap ${tournamentName}`}
        style={{ display: 'block', width: VIEW_W, height: VIEW_H }}
      />
    </div>
  )
})
