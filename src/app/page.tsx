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
  Download,
  Flame,
  History,
  ImageDown,
  Radio,
  Settings2,
  Trophy,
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
        backgroundColor: '#0c0e13',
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

  return (
    <div className="dark flex min-h-screen flex-col bg-[#0a0c11] text-zinc-100">
      {/* ================= Header ================= */}
      <header className="border-b border-zinc-800/80 bg-gradient-to-r from-[#160f09] via-[#0d0e13] to-[#160f09]">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center gap-3 px-4 py-5 sm:px-6">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-gradient-to-br from-orange-500 to-orange-700 text-xl font-black text-white shadow-lg shadow-orange-900/40">
            FF
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="text-lg font-black uppercase leading-tight tracking-wide sm:text-2xl">
              {tournamentName}
            </h1>
            <p className="text-xs text-zinc-400">
              Sistem Skoring Resmi · PP Rank 1 = 12 poin · 1 Kill = 1 Poin
            </p>
          </div>
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-orange-500/40 bg-orange-500/10 px-3 py-1 text-xs font-bold text-orange-300">
              <Radio className="h-3.5 w-3.5 animate-pulse" />
              LIVE{totalMatches > 0 ? ` · ${totalMatches} Match` : ''}
            </span>
            {timeStr && (
              <span className="hidden text-xs text-zinc-500 sm:inline">
                Diperbarui {timeStr}
              </span>
            )}
          </div>
        </div>
      </header>

      {/* ================= Konten ================= */}
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6">
        <Tabs defaultValue="klasemen">
          <TabsList className="mb-5 grid w-full max-w-md grid-cols-2 bg-zinc-900 p-1">
            <TabsTrigger
              value="klasemen"
              className="gap-1.5 font-semibold text-zinc-400 data-[state=active]:bg-orange-600 data-[state=active]:text-white"
            >
              <Trophy className="h-4 w-4" /> Klasemen
            </TabsTrigger>
            <TabsTrigger
              value="admin"
              className="gap-1.5 font-semibold text-zinc-400 data-[state=active]:bg-orange-600 data-[state=active]:text-white"
            >
              <Settings2 className="h-4 w-4" /> Admin
            </TabsTrigger>
          </TabsList>

          {/* ---------- TAB KLASMEN (PUBLIK) ---------- */}
          <TabsContent value="klasemen" className="space-y-5">
            {loading ? (
              <div className="space-y-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <Skeleton className="h-36 bg-zinc-900" />
                  <Skeleton className="h-36 bg-zinc-900" />
                  <Skeleton className="h-36 bg-zinc-900" />
                </div>
                <Skeleton className="h-80 bg-zinc-900" />
              </div>
            ) : (
              <>
                <section aria-label="Podium 3 besar">
                  <SectionTitle
                    icon={<Flame className="h-4 w-4 text-orange-400" />}
                    title="3 Besar Sementara"
                  />
                  <Podium top3={top3} />
                </section>

                <section aria-label="Tabel klasemen lengkap">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <SectionTitle
                      icon={<Trophy className="h-4 w-4 text-amber-400" />}
                      title="Klasemen Lengkap"
                    />
                    {/* Export poster */}
                    <Dialog>
                      <DialogTrigger asChild>
                        <Button
                          size="sm"
                          className="bg-orange-600 font-bold text-white hover:bg-orange-500"
                          disabled={standings.length === 0}
                        >
                          <ImageDown className="mr-1.5 h-4 w-4" />
                          Download Gambar Rekap
                        </Button>
                      </DialogTrigger>
                      <DialogContent className="max-h-[90vh] overflow-y-auto border-zinc-800 bg-zinc-900 sm:max-w-[860px]">
                        <DialogHeader>
                          <DialogTitle>Poster Rekap Hasil Turnamen</DialogTitle>
                          <DialogDescription>
                            Pratinjau poster yang akan diunduh (PNG, kualitas 2x).
                          </DialogDescription>
                        </DialogHeader>
                        <div className="overflow-x-auto rounded-lg border border-zinc-800">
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
                          className="w-full bg-orange-600 font-bold text-white hover:bg-orange-500"
                        >
                          <Download className="mr-2 h-4 w-4" />
                          {exporting ? 'Membuat gambar...' : 'Download PNG'}
                        </Button>
                      </DialogContent>
                    </Dialog>
                  </div>
                  <StandingsTable standings={standings} />
                  <p className="mt-2 text-xs text-zinc-500">
                    R = Match dimainkan · K = Total Kill · TP = Total Poin (PP + KP).
                    Tiebreaker: TP → Kill → Rank terbaik.
                  </p>
                </section>

                {/* Riwayat match */}
                {matches.length > 0 && (
                  <section aria-label="Riwayat match">
                    <SectionTitle
                      icon={<History className="h-4 w-4 text-orange-400" />}
                      title="Riwayat Match"
                    />
                    <div className="space-y-2">
                      {matches.map((m) => (
                        <details
                          key={m.matchNumber}
                          className="group rounded-xl border border-zinc-800 bg-zinc-900/60"
                        >
                          <summary className="flex cursor-pointer list-none items-center justify-between px-4 py-3 text-sm font-bold text-zinc-200 [&::-webkit-details-marker]:hidden">
                            <span>
                              Match {m.matchNumber}
                              <span className="ml-2 text-xs font-normal text-zinc-500">
                                {m.results.length} tim ·{' '}
                                {m.results.reduce((a, r) => a + r.kills, 0)} kill
                              </span>
                            </span>
                            <ChevronDown className="h-4 w-4 text-zinc-500 transition-transform group-open:rotate-180" />
                          </summary>
                          <div className="max-h-72 overflow-y-auto border-t border-zinc-800 px-2 pb-2">
                            <table className="w-full text-xs">
                              <tbody>
                                {m.results.map((r) => (
                                  <tr
                                    key={r.id}
                                    className="border-b border-zinc-800/50 last:border-0"
                                  >
                                    <td className="w-10 py-1.5 pl-2 text-center font-black text-zinc-500">
                                      {r.rank}
                                    </td>
                                    <td className="py-1.5 font-semibold text-zinc-200">
                                      {r.teamName}
                                    </td>
                                    <td className="w-14 py-1.5 text-center tabular-nums text-zinc-400">
                                      {r.kills} K
                                    </td>
                                    <td className="w-16 py-1.5 text-center font-bold tabular-nums text-amber-400">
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
      <footer className="mt-auto border-t border-zinc-800/80 bg-[#0c0e13] py-4">
        <p className="px-4 text-center text-xs text-zinc-600">
          Sistem Klasemen Turnamen Free Fire · Parsing screenshot via AI Vision ·
          Klasemen diperbarui otomatis setiap 5 detik
        </p>
      </footer>
    </div>
  )
}

function SectionTitle({
  icon,
  title,
}: {
  icon: React.ReactNode
  title: string
}) {
  return (
    <h2 className="mb-3 flex items-center gap-2 text-sm font-black uppercase tracking-[0.2em] text-zinc-300">
      {icon}
      {title}
    </h2>
  )
}
