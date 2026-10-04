'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Skeleton } from '@/components/ui/skeleton'
import { useToast } from '@/hooks/use-toast'
import { AdminPanel } from '@/components/tournament/admin-panel'
import { Podium } from '@/components/tournament/podium'
import { StandingsTable } from '@/components/tournament/standings-table'
import { RecapPoster } from '@/components/tournament/poster'
import { ThemeToggle } from '@/components/tournament/theme-toggle'
import { exportPosterToPng } from '@/lib/poster-export'
import { computeTrend, type MatchWithResults, type StandingRow } from '@/lib/tournament'
import {
  ChevronDown,
  Crown,
  Download,
  Flame,
  History,
  ImageDown,
  Layers,
  LogOut,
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
  updatedAt: string | null
}

export interface TournamentInfo {
  id: string
  name: string
  createdAt: string
  _count: { matches: number }
}

export default function Home() {
  const { toast } = useToast()

  const [tournaments, setTournaments] = useState<TournamentInfo[]>([])
  const [selectedId, setSelectedId] = useState<string>('')

  const [standings, setStandings] = useState<StandingRow[]>([])
  const [totalMatches, setTotalMatches] = useState(0)
  const [matches, setMatches] = useState<MatchWithResults[]>([])
  const [loading, setLoading] = useState(true)
  const [exporting, setExporting] = useState(false)
  const [lastUpdateAt, setLastUpdateAt] = useState<string | null>(null)
  const [posterOpen, setPosterOpen] = useState(false)
  const [, setTick] = useState(0)

  // ---- Auth admin ----
  const [authChecked, setAuthChecked] = useState(false)
  const [isAdmin, setIsAdmin] = useState(false)
  const [adminEmail, setAdminEmail] = useState('')
  const [loginEmail, setLoginEmail] = useState('')
  const [loginPassword, setLoginPassword] = useState('')
  const [loggingIn, setLoggingIn] = useState(false)

  const posterRef = useRef<HTMLDivElement>(null)

  const selected = tournaments.find((t) => t.id === selectedId)

  // ---------------- Auth ----------------
  const refreshAuth = useCallback(async () => {
    try {
      const res = await fetch('/api/auth')
      const data = await res.json()
      setIsAdmin(Boolean(data.authenticated))
      setAdminEmail(data.email ?? '')
    } catch {
      setIsAdmin(false)
    } finally {
      setAuthChecked(true)
    }
  }, [])

  const login = async () => {
    if (!loginEmail.trim() || !loginPassword) return
    setLoggingIn(true)
    try {
      const res = await fetch('/api/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: loginEmail, password: loginPassword }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data?.error || 'Login gagal.')
      setIsAdmin(true)
      setAdminEmail(data.email ?? loginEmail.toLowerCase())
      setLoginPassword('')
      toast({ title: 'Login berhasil', description: 'Selamat datang, Admin!' })
    } catch (e) {
      toast({
        title: 'Login gagal',
        description: e instanceof Error ? e.message : 'Terjadi kesalahan.',
        variant: 'destructive',
      })
    } finally {
      setLoggingIn(false)
    }
  }

  const logout = async () => {
    try {
      await fetch('/api/auth', { method: 'DELETE' })
    } finally {
      setIsAdmin(false)
      setAdminEmail('')
      toast({ title: 'Telah keluar', description: 'Sesi admin diakhiri.' })
    }
  }

  // ---------------- Data ----------------
  const fetchTournaments = useCallback(async (): Promise<TournamentInfo[]> => {
    try {
      const res = await fetch('/api/tournaments')
      if (res.ok) {
        const data = await res.json()
        setTournaments(data.tournaments)
        return data.tournaments as TournamentInfo[]
      }
    } catch {
      // senyap
    }
    return []
  }, [])

  const selectTournament = useCallback((id: string) => {
    setSelectedId(id)
    try {
      localStorage.setItem('ff_active_tournament', id)
    } catch {
      // ignore
    }
  }, [])

  const fetchData = useCallback(
    async (tid: string) => {
      if (!tid) return
      try {
        const [standingsRes, matchesRes] = await Promise.all([
          fetch(`/api/standings?tournamentId=${encodeURIComponent(tid)}`),
          fetch(`/api/matches?tournamentId=${encodeURIComponent(tid)}`),
        ])
        if (standingsRes.ok) {
          const data: StandingsResponse = await standingsRes.json()
          setStandings(data.standings)
          setTotalMatches(data.totalMatches)
          setLastUpdateAt(data.updatedAt ?? null)
        } else {
          setStandings([])
          setTotalMatches(0)
          setLastUpdateAt(null)
        }
        if (matchesRes.ok) {
          const data = await matchesRes.json()
          setMatches(data.matches)
        } else {
          setMatches([])
        }
      } catch {
        // senyap: polling akan mencoba lagi
      } finally {
        setLoading(false)
      }
    },
    []
  )

  // Load awal: auth + turnamen (pilih tersimpan / pertama)
  useEffect(() => {
    refreshAuth()
    fetchTournaments().then((list) => {
      if (list.length > 0) {
        let saved: string | null = null
        try {
          saved = localStorage.getItem('ff_active_tournament')
        } catch {
          // ignore
        }
        const valid = list.find((t) => t.id === saved)
        setSelectedId(valid ? saved! : list[0].id)
      }
    })
  }, [refreshAuth, fetchTournaments])

  // Polling live setiap 5 detik + ticker "X menit lalu" tiap 30 detik
  useEffect(() => {
    fetchData(selectedId)
    const interval = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        fetchData(selectedId)
      }
    }, 5000)
    const ticker = setInterval(() => setTick((t) => t + 1), 30000)
    return () => {
      clearInterval(interval)
      clearInterval(ticker)
    }
  }, [selectedId, fetchData])

  const refreshAll = useCallback(async () => {
    await fetchTournaments()
    await fetchData(selectedId)
  }, [fetchTournaments, fetchData, selectedId])

  const downloadPoster = async () => {
    if (!posterRef.current) return
    setExporting(true)
    try {
      const slug = (selected?.name ?? 'turnamen').toLowerCase().replace(/\s+/g, '-')
      await exportPosterToPng(
        posterRef.current,
        `rekap-${slug}-match-${totalMatches}.png`
      )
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

  const trend = useMemo(() => computeTrend(standings, matches), [standings, matches])

  const lastUpdateLabel = useMemo(() => {
    if (!lastUpdateAt) return ''
    const diff = Date.now() - new Date(lastUpdateAt).getTime()
    if (diff < 60_000) return 'baru saja'
    const m = Math.floor(diff / 60_000)
    if (m < 60) return `${m} menit lalu`
    const h = Math.floor(m / 60)
    if (h < 24) return `${h} jam lalu`
    return `${Math.floor(h / 24)} hari lalu`
  }, [lastUpdateAt])

  const top3 = standings.slice(0, 3)
  const totalKills = standings.reduce((acc, r) => acc + r.kills, 0)
  const displayName = selected?.name ?? 'TURNAMEN FREE FIRE'

  return (
    <div className="bg-app dark relative flex min-h-screen flex-col text-zinc-100">
      {/* ================= Background gambar full-page ================= */}
      <div aria-hidden className="pointer-events-none fixed inset-0 z-0">
        <img
          src="/bg-page.jpg"
          alt=""
          className="bg-page-img h-full w-full object-cover opacity-45"
        />
        <div className="page-bg-overlay absolute inset-0" />
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgba(240,199,94,0.07),transparent_55%)]" />
      </div>

      {/* ================= Hero Header ================= */}
      <header className="relative z-10 overflow-hidden">
        <img
          src="/bg-hero.jpg"
          alt=""
          className="hero-img absolute inset-0 h-full w-full object-cover"
        />
        <div className="hero-ov-a absolute inset-0" />
        <div className="hero-ov-b absolute inset-0" />

        <div className="relative mx-auto w-full max-w-6xl px-4 pb-12 pt-10 sm:px-6 sm:pb-14 sm:pt-14">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 flex-1">
              <span className="inline-flex items-center gap-2 whitespace-nowrap rounded-full border border-amber-300/30 bg-black/40 px-3.5 py-1.5 text-[10px] font-black uppercase tracking-[0.28em] text-amber-200 backdrop-blur-md">
                <Shield className="h-3 w-3" />
                Sistem Skoring Resmi
              </span>
              <h1 className="text-gold mt-4 font-display text-3xl font-black uppercase leading-[1.08] tracking-wide drop-shadow-[0_4px_24px_rgba(0,0,0,0.8)] sm:text-5xl sm:leading-[1.05]">
                {displayName}
              </h1>
              <p className="mt-3 max-w-xl text-sm text-zinc-300/90 sm:text-base">
                Parsing papan skor otomatis via AI Vision · akumulasi poin lintas
                match secara real-time untuk penonton.
              </p>
            </div>

            <div className="flex flex-col items-end gap-3">
              <ThemeToggle />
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
              {lastUpdateLabel && (
                <span className="text-[11px] tracking-wider text-zinc-400">
                  Terakhir update {lastUpdateLabel}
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

      {/* ================= Pemilih Turnamen (chips) ================= */}
      {tournaments.length > 0 && (
        <nav
          aria-label="Daftar seri turnamen"
          className="relative z-10 border-b border-white/8 bg-black/30 backdrop-blur-md"
        >
          <div className="lux-scroll mx-auto flex w-full max-w-6xl items-center gap-2 overflow-x-auto px-4 py-3 sm:px-6">
            <span className="mr-1 flex shrink-0 items-center gap-1.5 text-[10px] font-black uppercase tracking-[0.25em] text-zinc-500">
              <Layers className="h-3.5 w-3.5 text-amber-300" />
              Seri
            </span>
            {tournaments.map((t) => {
              const active = t.id === selectedId
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => selectTournament(t.id)}
                  aria-pressed={active}
                  className={`shrink-0 whitespace-nowrap rounded-full border px-4 py-1.5 text-xs font-bold transition-all ${
                    active
                      ? 'btn-gold border-amber-200/50'
                      : 'border-white/12 bg-white/[0.04] text-zinc-300 hover:border-amber-300/40 hover:text-amber-200'
                  }`}
                >
                  {t.name}
                  <span
                    className={`ml-1.5 text-[10px] font-semibold ${active ? 'text-[#5a3d06]' : 'text-zinc-500'}`}
                  >
                    ({t._count.matches})
                  </span>
                </button>
              )
            })}
          </div>
        </nav>
      )}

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
                  <Button
                    size="sm"
                    className="btn-gold rounded-full border-0 font-black tracking-wide"
                    disabled={standings.length === 0}
                    onClick={() => setPosterOpen(true)}
                  >
                    <ImageDown className="mr-1.5 h-4 w-4" />
                    Download Gambar Rekap
                  </Button>
                </div>
                <StandingsTable standings={standings} trend={trend} />
                <p className="mt-3 text-xs leading-relaxed text-zinc-500">
                  R = Match dimainkan · K = Total Kill · TP = Total Poin (PP + KP).
                  Tiebreaker: TP → Kill → Placement terbaik.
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
                          key={m.id}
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
            {!authChecked ? (
              <div className="glass mx-auto max-w-md rounded-2xl p-8">
                <Skeleton className="mx-auto h-8 w-48 bg-white/10" />
                <Skeleton className="mx-auto mt-4 h-10 w-full bg-white/10" />
                <Skeleton className="mx-auto mt-3 h-10 w-full bg-white/10" />
              </div>
            ) : isAdmin ? (
              <div className="space-y-4">
                {/* Bar status admin */}
                <div className="glass-deep flex flex-wrap items-center justify-between gap-3 rounded-2xl px-5 py-3">
                  <p className="flex items-center gap-2 text-xs font-bold tracking-wide text-amber-200">
                    <Shield className="h-4 w-4" />
                    Mode Admin Aktif
                    <span className="text-zinc-400">· {adminEmail}</span>
                  </p>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={logout}
                    className="rounded-full border-white/15 bg-white/[0.03] text-zinc-300 hover:bg-red-950/60 hover:text-red-300"
                  >
                    <LogOut className="mr-1.5 h-4 w-4" />
                    Keluar
                  </Button>
                </div>

                {/* Banner rekap otomatis: muncul begitu match ke-3 terbit */}
                {matches.length >= 3 && standings.length > 0 && (
                  <div className="glass-deep flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300/40 px-5 py-4 shadow-[0_0_44px_rgba(240,199,94,0.14)]">
                    <div className="min-w-0">
                      <p className="flex items-center gap-2 text-sm font-black uppercase tracking-wide text-amber-200">
                        <Trophy className="h-4 w-4" />
                        Rekap Klasemen Siap
                      </p>
                      <p className="mt-0.5 text-xs text-zinc-400">
                        {totalMatches} match sudah terbit di seri ini — download
                        gambar rekap dan bagikan ke grup pemain.
                      </p>
                    </div>
                    <Button
                      onClick={() => setPosterOpen(true)}
                      className="btn-gold animate-glow shrink-0 rounded-full border-0 font-black"
                    >
                      <ImageDown className="mr-1.5 h-4 w-4" />
                      Download Rekap
                    </Button>
                  </div>
                )}

                <AdminPanel
                  matches={matches}
                  tournamentId={selectedId}
                  tournaments={tournaments}
                  tournamentName={displayName}
                  onSelectTournament={selectTournament}
                  onDataChanged={refreshAll}
                />
              </div>
            ) : (
              <LoginForm
                email={loginEmail}
                password={loginPassword}
                loggingIn={loggingIn}
                onEmailChange={setLoginEmail}
                onPasswordChange={setLoginPassword}
                onSubmit={login}
              />
            )}
          </TabsContent>
        </Tabs>

        {/* Dialog pratinjau poster — di luar Tabs agar bisa dibuka dari tab Klasemen & banner Admin */}
        <Dialog open={posterOpen} onOpenChange={setPosterOpen}>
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
                tournamentName={displayName}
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
      </main>

      {/* ================= Footer (sticky bottom) ================= */}
      <footer className="relative z-10 mt-auto border-t border-white/8 bg-black/40 py-5 backdrop-blur-md">
        <div className="mx-auto flex w-full max-w-6xl flex-col items-center gap-2 px-4 sm:px-6">
          <span className="gold-line w-40" aria-hidden />
          <p className="text-center text-xs leading-relaxed text-zinc-500">
            Sistem Klasemen Turnamen Free Fire · Parsing screenshot via AI Vision
            (z.ai) · Klasemen diperbarui otomatis setiap 5 detik
          </p>
          <p className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.3em] text-amber-200/60">
            <Timer className="h-3 w-3" /> Booyah Royale Scoring
          </p>
        </div>
      </footer>
    </div>
  )
}

// ---------------- Komponen kecil ----------------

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

function LoginForm({
  email,
  password,
  loggingIn,
  onEmailChange,
  onPasswordChange,
  onSubmit,
}: {
  email: string
  password: string
  loggingIn: boolean
  onEmailChange: (v: string) => void
  onPasswordChange: (v: string) => void
  onSubmit: () => void
}) {
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        onSubmit()
      }}
      className="glass mx-auto max-w-md rounded-2xl p-8"
    >
      <div className="mb-6 text-center">
        <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-b from-amber-200 via-amber-400 to-amber-600 text-[#241703] shadow-[0_0_30px_rgba(240,199,94,0.4)]">
          <Shield className="h-7 w-7" />
        </span>
        <h2 className="text-gold mt-4 font-display text-xl font-black uppercase tracking-wider">
          Login Admin
        </h2>
        <p className="mt-1 text-xs text-zinc-400">
          Masukkan email & sandi untuk mengelola turnamen.
        </p>
      </div>

      <div className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="admin-email" className="text-zinc-300">
            Email
          </Label>
          <Input
            id="admin-email"
            type="email"
            autoComplete="username"
            value={email}
            onChange={(e) => onEmailChange(e.target.value)}
            placeholder="admin@email.com"
            className="border-white/10 bg-black/40 text-zinc-100 placeholder:text-zinc-600 focus-visible:ring-amber-300/40"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="admin-password" className="text-zinc-300">
            Sandi
          </Label>
          <Input
            id="admin-password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => onPasswordChange(e.target.value)}
            placeholder="••••••••"
            className="border-white/10 bg-black/40 text-zinc-100 placeholder:text-zinc-600 focus-visible:ring-amber-300/40"
          />
        </div>
        <Button
          type="submit"
          disabled={loggingIn || !email.trim() || !password}
          className="btn-gold w-full rounded-full border-0 font-black"
        >
          {loggingIn ? 'Memeriksa...' : 'Masuk'}
        </Button>
      </div>
    </form>
  )
}
