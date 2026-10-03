'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Skeleton } from '@/components/ui/skeleton'
import { useToast } from '@/hooks/use-toast'
import { AdminPanel } from '@/components/tournament/admin-panel'
import { Podium } from '@/components/tournament/podium'
import { StandingsTable } from '@/components/tournament/standings-table'
import { RecapPoster } from '@/components/tournament/poster'
import type { MatchWithResults, StandingRow } from '@/lib/tournament'
import {
  ChevronDown,
  Crown,
  Download,
  Flame,
  History,
  ImageDown,
  Radio,
  Settings2,
  Shield,
  Swords,
  Timer,
  Trophy,
  Users,
} from 'lucide-react'

interface StandingsResponse {
  standings: StandingRow[]
  totalMatches: number
  updatedAt: string
}

export default function Home() {
  const { toast } = useToast()

  const [standings, setStandings] = useState<StandingRow[]>([])
  const [totalMatches, setTotalMatches] = useState(0)
  const [updatedAt, setUpdatedAt] = useState<string>('')
  const [matches, setMatches] = useState<MatchWithResults[]>([])
  const [tournamentName, setTournamentName] = useState('TURNAMEN FREE FIRE')
  const [loading, setLoading] = useState(true)
  const [exporting, setExporting] = useState(false)
  const [timeStr, setTimeStr] = useState('')

  const posterRef = useRef<HTMLDivElement>(null)

  const fetchData = useCallback(async () => {
    try {
      const [standingsRes, matchesRes, settingsRes] = await Promise.all([
        fetch('/api/standings'),
        fetch('/api/matches'),
        fetch('/api/settings'),
      ])
      if (standingsRes.ok) {
        const data: StandingsResponse = await standingsRes.json()
        setStandings(data.standings)
        setTotalMatches(data.totalMatches)
        setUpdatedAt(data.updatedAt)
      }
      if (matchesRes.ok) {
        const data = await matchesRes.json()
        setMatches(data.matches)
      }
      if (settingsRes.ok) {
        const data = await settingsRes.json()
        setTournamentName(data.tournamentName)
      }
    } catch {
      // senyap: polling akan mencoba lagi
    } finally {
      setLoading(false)
      setTimeStr(
        new Date().toLocaleTimeString('id-ID', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        })
      )
    }
  }, [])

  // Load awal + polling live setiap 5 detik
  useEffect(() => {
    fetchData()
    const interval = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        fetchData()
      }
    }, 5000)
    return () => clearInterval(interval)
  }, [fetchData])

  const saveTournamentName = useCallback(async (name: string) => {
    const res = await fetch('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tournamentName: name }),
    })
    if (res.ok) {
      const data = await res.json()
      setTournamentName(data.tournamentName)
    }
  }, [])

  const downloadPoster = async () => {
    if (!posterRef.current) return
    setExporting(true)
    try {
      const html2canvas = (await import('html2canvas')).default

      // CATATAN: Tailwind 4 memakai warna oklch() yang tidak didukung parser
      // html2canvas dan membuat proses menggantung. Poster 100% memakai inline
      // style hex, jadi kita buang semua stylesheet dari klon dokumen agar aman.
      const capture = html2canvas(posterRef.current, {
        scale: 2,
        backgroundColor: '#0a0b0f',
        useCORS: true,
        logging: false,
        onclone: (doc) => {
          doc
            .querySelectorAll('style, link[rel="stylesheet"]')
            .forEach((n) => n.remove())
        },
      })
      const timeout = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('timeout')), 60000)
      )
      const canvas = await Promise.race([capture, timeout])
      const url = canvas.toDataURL('image/png')
      const a = document.createElement('a')
      a.href = url
      a.download = `rekap-${tournamentName.toLowerCase().replace(/\s+/g, '-')}-match-${totalMatches}.png`
      a.click()
      toast({
        title: 'Poster rekap berhasil diunduh',
        description: 'File PNG kualitas tinggi telah disimpan.',
      })
    } catch {
      toast({
        title: 'Gagal membuat gambar',
        description: 'Coba lagi atau gunakan screenshot manual.',
        variant: 'destructive',
      })
    } finally {
      setExporting(false)
    }
  }

  const top3 = standings.slice(0, 3)
  const totalKills = standings.reduce((acc, r) => acc + r.kills, 0)

  return (
    <div className="dark relative flex min-h-screen flex-col bg-[#06070b] text-zinc-100">
      {/* ================= Background gambar full-page ================= */}
      <div aria-hidden className="pointer-events-none fixed inset-0 z-0">
        <img
          src="/bg-page.jpg"
          alt=""
          className="h-full w-full object-cover opacity-45"
        />
        <div className="absolute inset-0 bg-gradient-to-b from-[#06070b]/55 via-[#06070b]/82 to-[#06070b]" />
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgba(240,199,94,0.07),transparent_55%)]" />
      </div>

      {/* ================= Hero Header ================= */}
      <header className="relative z-10 overflow-hidden">
        <img
          src="/bg-hero.jpg"
          alt=""
          className="absolute inset-0 h-full w-full object-cover"
        />
        {/* Overlay gradasi agar teks terbaca & transisi mulus ke konten */}
        <div className="absolute inset-0 bg-gradient-to-r from-[#06070b]/92 via-[#06070b]/55 to-[#06070b]/85" />
        <div className="absolute inset-0 bg-gradient-to-b from-transparent via-transparent to-[#06070b]" />

        <div className="relative mx-auto w-full max-w-6xl px-4 pb-12 pt-10 sm:px-6 sm:pb-14 sm:pt-14">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 flex-1">
              <span className="inline-flex items-center gap-2 whitespace-nowrap rounded-full border border-amber-300/30 bg-black/40 px-3.5 py-1.5 text-[10px] font-black uppercase tracking-[0.28em] text-amber-200 backdrop-blur-md">
                <Shield className="h-3 w-3" />
                Sistem Skoring Resmi
              </span>
              <h1 className="text-gold mt-4 font-display text-3xl font-black uppercase leading-[1.08] tracking-wide drop-shadow-[0_4px_24px_rgba(0,0,0,0.8)] sm:text-5xl sm:leading-[1.05]">
                {tournamentName}
              </h1>
              <p className="mt-3 max-w-xl text-sm text-zinc-300/90 sm:text-base">
                Parsing papan skor otomatis via AI Vision · akumulasi poin lintas
                match secara real-time untuk penonton.
              </p>
            </div>

            <div className="flex flex-col items-end gap-3">
              <span className="glass-deep inline-flex items-center gap-2 rounded-full px-4 py-2 text-xs font-black tracking-widest text-red-300">
                <span className="relative flex h-2.5 w-2.5">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-400 opacity-70" />
                  <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-red-500" />
                </span>
                LIVE
                {totalMatches > 0 && (
                  <span className="text-amber-200">· {totalMatches} MATCH</span>
                )}
              </span>
              {timeStr && (
                <span className="text-[11px] tracking-wider text-zinc-400">
                  Diperbarui {timeStr}
                </span>
              )}
            </div>
          </div>

          {/* Stat strip */}
          <div className="mt-9 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <HeroStat icon={<Trophy className="h-4 w-4" />} label="Match Selesai" value={totalMatches > 0 ? String(totalMatches) : '—'} />
            <HeroStat icon={<Users className="h-4 w-4" />} label="Tim Bertanding" value={standings.length > 0 ? String(standings.length) : '—'} />
            <HeroStat icon={<Swords className="h-4 w-4" />} label="Total Kill" value={totalKills > 0 ? String(totalKills) : '—'} />
            <HeroStat icon={<Crown className="h-4 w-4" />} label="Puncak Klasemen" value={top3[0]?.teamName ?? '—'} small />
          </div>
        </div>
      </header>

      {/* ================= Konten ================= */}
      <main className="relative z-10 mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6">
        <Tabs defaultValue="klasemen">
          <TabsList className="glass-deep mb-7 grid w-full max-w-md grid-cols-2 gap-1 rounded-full border-white/10 p-1.5">
            <TabsTrigger
              value="klasemen"
              className="gap-2 rounded-full font-bold tracking-wide text-zinc-400 transition-all data-[state=active]:bg-gradient-to-r data-[state=active]:from-amber-200 data-[state=active]:via-amber-400 data-[state=active]:to-yellow-600 data-[state=active]:text-[#241703] data-[state=active]:shadow-[0_2px_18px_rgba(240,199,94,0.4)]"
            >
              <Trophy className="h-4 w-4" /> Klasemen
            </TabsTrigger>
            <TabsTrigger
              value="admin"
              className="gap-2 rounded-full font-bold tracking-wide text-zinc-400 transition-all data-[state=active]:bg-gradient-to-r data-[state=active]:from-amber-200 data-[state=active]:via-amber-400 data-[state=active]:to-yellow-600 data-[state=active]:text-[#241703] data-[state=active]:shadow-[0_2px_18px_rgba(240,199,94,0.4)]"
            >
              <Settings2 className="h-4 w-4" /> Admin
            </TabsTrigger>
          </TabsList>

          {/* ---------- TAB KLASMEN (PUBLIK) ---------- */}
          <TabsContent value="klasemen" className="space-y-8">
            {loading ? (
              <div className="space-y-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <Skeleton className="glass h-40 rounded-2xl" />
                  <Skeleton className="glass h-40 rounded-2xl" />
                  <Skeleton className="glass h-40 rounded-2xl" />
                </div>
                <Skeleton className="glass h-96 rounded-2xl" />
              </div>
            ) : (
              <>
                <section aria-label="Podium 3 besar">
                  <SectionTitle
                    icon={<Flame className="h-4 w-4 text-amber-300" />}
                    title="3 Besar Sementara"
                  />
                  <Podium top3={top3} />
                </section>

                <section aria-label="Tabel klasemen lengkap">
                  <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                    <SectionTitle
                      icon={<Trophy className="h-4 w-4 text-amber-300" />}
                      title="Klasemen Lengkap"
                      noLine
                    />
                    {/* Export poster */}
                    <Dialog>
                      <DialogTrigger asChild>
                        <Button
                          size="sm"
                          className="btn-gold rounded-full border-0 font-black tracking-wide"
                          disabled={standings.length === 0}
                        >
                          <ImageDown className="mr-1.5 h-4 w-4" />
                          Download Gambar Rekap
                        </Button>
                      </DialogTrigger>
                      <DialogContent className="max-h-[90vh] overflow-y-auto border-white/10 bg-[#0b0d13]/95 backdrop-blur-xl sm:max-w-[860px]">
                        <DialogHeader>
                          <DialogTitle className="text-gold font-display uppercase tracking-wide">
                            Poster Rekap Hasil Turnamen
                          </DialogTitle>
                          <DialogDescription className="text-zinc-400">
                            Pratinjau poster yang akan diunduh (PNG, kualitas 2x).
                          </DialogDescription>
                        </DialogHeader>
                        <div className="overflow-x-auto rounded-xl border border-white/10">
                          <RecapPoster
                            ref={posterRef}
                            tournamentName={tournamentName}
                            standings={standings}
                            totalMatches={totalMatches}
                          />
                        </div>
                        <Button
                          onClick={downloadPoster}
                          disabled={exporting || standings.length === 0}
                          className="btn-gold w-full rounded-full border-0 font-black tracking-wide"
                        >
                          <Download className="mr-2 h-4 w-4" />
                          {exporting ? 'Membuat gambar...' : 'Download PNG'}
                        </Button>
                      </DialogContent>
                    </Dialog>
                  </div>
                  <StandingsTable standings={standings} />
                  <p className="mt-3 text-xs leading-relaxed text-zinc-500">
                    R = Match dimainkan · K = Total Kill · TP = Total Poin (PP + KP).
                    Tiebreaker: TP → Kill → Rank terbaik.
                  </p>
                </section>

                {/* Riwayat match */}
                {matches.length > 0 && (
                  <section aria-label="Riwayat match">
                    <SectionTitle
                      icon={<History className="h-4 w-4 text-amber-300" />}
                      title="Riwayat Match"
                    />
                    <div className="space-y-3">
                      {matches.map((m) => (
                        <details
                          key={m.matchNumber}
                          className="glass group rounded-2xl transition-colors hover:border-amber-300/25"
                        >
                          <summary className="flex cursor-pointer list-none items-center justify-between px-5 py-4 text-sm font-bold text-zinc-100 [&::-webkit-details-marker]:hidden">
                            <span className="flex items-center gap-3">
                              <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-amber-300/30 bg-amber-400/10 text-xs font-black text-amber-200">
                                {m.matchNumber}
                              </span>
                              Match {m.matchNumber}
                              <span className="text-xs font-normal text-zinc-500">
                                {m.results.length} tim ·{' '}
                                {m.results.reduce((a, r) => a + r.kills, 0)} kill
                              </span>
                            </span>
                            <ChevronDown className="h-4 w-4 text-zinc-500 transition-transform group-open:rotate-180" />
                          </summary>
                          <div className="lux-scroll max-h-72 overflow-y-auto border-t border-white/8 px-3 pb-3">
                            <table className="w-full text-xs">
                              <tbody>
                                {m.results.map((r) => (
                                  <tr
                                    key={r.id}
                                    className="border-b border-white/5 last:border-0"
                                  >
                                    <td className="w-10 py-2 pl-2 text-center font-black text-zinc-500">
                                      {r.rank}
                                    </td>
                                    <td className="py-2 font-semibold text-zinc-200">
                                      {r.teamName}
                                    </td>
                                    <td className="w-14 py-2 text-center tabular-nums text-zinc-400">
                                      {r.kills} K
                                    </td>
                                    <td className="w-16 py-2 text-center font-bold tabular-nums text-amber-300">
                                      {r.totalPoint} TP
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </details>
                      ))}
                    </div>
                  </section>
                )}
              </>
            )}
          </TabsContent>

          {/* ---------- TAB ADMIN ---------- */}
          <TabsContent value="admin">
            <AdminPanel
              matches={matches}
              tournamentName={tournamentName}
              onDataChanged={fetchData}
              onSaveTournamentName={saveTournamentName}
            />
          </TabsContent>
        </Tabs>
      </main>

      {/* ================= Footer (sticky bottom) ================= */}
      <footer className="relative z-10 mt-auto border-t border-white/8 bg-black/40 py-5 backdrop-blur-md">
        <div className="mx-auto flex w-full max-w-6xl flex-col items-center gap-2 px-4 sm:px-6">
          <span className="gold-line w-40" aria-hidden />
          <p className="text-center text-xs leading-relaxed text-zinc-500">
            Sistem Klasemen Turnamen Free Fire · Parsing screenshot via AI Vision ·
            Klasemen diperbarui otomatis setiap 5 detik
          </p>
          <p className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.3em] text-amber-200/60">
            <Timer className="h-3 w-3" /> Booyah Royale Scoring
          </p>
        </div>
      </footer>
    </div>
  )
}

function SectionTitle({
  icon,
  title,
  noLine,
}: {
  icon: React.ReactNode
  title: string
  noLine?: boolean
}) {
  return (
    <h2 className="mb-4 flex items-center gap-3 font-display text-sm font-black uppercase tracking-[0.22em] text-amber-200">
      <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-amber-300/30 bg-amber-400/10">
        {icon}
      </span>
      {title}
      {!noLine && <span className="gold-line ml-2 flex-1" aria-hidden />}
    </h2>
  )
}

function HeroStat({
  icon,
  label,
  value,
  small,
}: {
  icon: React.ReactNode
  label: string
  value: string
  small?: boolean
}) {
  return (
    <div className="glass-deep rounded-2xl px-4 py-3.5">
      <p className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.2em] text-zinc-400">
        <span className="text-amber-300">{icon}</span>
        {label}
      </p>
      <p
        className={`mt-1.5 truncate font-black tabular-nums text-amber-100 ${
          small ? 'text-sm tracking-wide' : 'text-2xl'
        }`}
        title={value}
      >
        {value}
      </p>
    </div>
  )
}
