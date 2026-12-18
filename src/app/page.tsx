'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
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
import { LocalScorer } from '@/components/tournament/hitung-saya'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { useToast } from '@/hooks/use-toast'
import { AdminPanel } from '@/components/tournament/admin-panel'
import { Podium } from '@/components/tournament/podium'
import { StandingsTable } from '@/components/tournament/standings-table'
import { RecapPoster } from '@/components/tournament/poster'
import { RecapPosterTemplate } from '@/components/tournament/poster-template'
import { WhatsAppShareDialog } from '@/components/tournament/whatsapp-share'
import { TrendChart } from '@/components/tournament/trend-chart'
import { StatsPanel } from '@/components/tournament/stats-panel'
import { ThemeToggle } from '@/components/tournament/theme-toggle'
import { SlotCatalog } from '@/components/tournament/slot-catalog'
import { SiteFooter } from '@/components/tournament/site-footer'
import { exportPosterToPng } from '@/lib/poster-export'
import { computeTrend, type MatchWithResults, type StandingRow } from '@/lib/tournament'
import {
  ArrowLeft,
  Calculator,
  ChevronDown,
  ChevronRight,
  Crown,
  Download,
  Flame,
  History,
  ImageDown,
  LayoutList,
  LineChart,
  LogOut,
  Medal,
  Menu,
  MessageCircle,
  Settings2,
  Shield,
  Swords,
  Ticket,
  Trophy,
  UserRound,
  Users,
} from 'lucide-react'
import type { RushState } from '@/lib/champion-rush'

interface StandingsResponse {
  standings: StandingRow[]
  totalMatches: number
  updatedAt: string | null
  rush?: RushState
}

export interface TournamentInfo {
  id: string
  name: string
  createdAt: string
  status: 'AKAN_DATANG' | 'BERLANGSUNG' | 'SELESAI'
  startedAt: string | null
  closedAt: string | null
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
  // Dialog "Bagikan ke WhatsApp" (teks juara 1-3 + link sesi)
  const [shareOpen, setShareOpen] = useState(false)
  const [, setTick] = useState(0)
  const [sseLive, setSseLive] = useState(false)
  const sseLiveRef = useRef(false)

  // ---- Navigasi ----
  const [view, setView] = useState<'slot' | 'klasemen' | 'grafik' | 'statistik' | 'hitung' | 'admin'>('slot')
  const [menuOpen, setMenuOpen] = useState(false)
  const [tournamentsLoaded, setTournamentsLoaded] = useState(false)
  // Sesi yang sedang dipilih, untuk membuang balasan fetch dari sesi sebelumnya
  const activeIdRef = useRef('')
  // Status Champion Rush klasemen aktif (dari /api/standings)
  const [rush, setRush] = useState<RushState | null>(null)

  // ---- Auth admin ----
  const [authChecked, setAuthChecked] = useState(false)
  const [isAdmin, setIsAdmin] = useState(false)
  const [adminEmail, setAdminEmail] = useState('')
  const [loginEmail, setLoginEmail] = useState('')
  const [loginPassword, setLoginPassword] = useState('')
  const [loggingIn, setLoggingIn] = useState(false)
  const [memberUser, setMemberUser] = useState<{ username: string; expiresAt: string } | null>(null)
  const [memberChecked, setMemberChecked] = useState(false)

  const posterRef = useRef<HTMLDivElement>(null)
  const poster2Ref = useRef<HTMLDivElement>(null)
  // Pilihan poster di dialog pratinjau: klasemen (Poster 1) atau template FF (Poster 2)
  const [posterTab, setPosterTab] = useState<'klasemen' | 'template'>('klasemen')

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

  const refreshMember = useCallback(async () => {
    try {
      const res = await fetch('/api/member/me', { cache: 'no-store' })
      const data = await res.json()
      setMemberUser(data.user ?? null)
    } catch {
      setMemberUser(null)
    } finally {
      setMemberChecked(true)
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
    } finally {
      setTournamentsLoaded(true)
    }
    return []
  }, [])

  const selectTournament = useCallback((id: string) => {
    if (id === activeIdRef.current) return
    activeIdRef.current = id
    setSelectedId(id)
    // Kosongkan data lama agar klasemen sesi lain tidak sempat terlihat
    setStandings([])
    setMatches([])
    setTotalMatches(0)
    setLastUpdateAt(null)
    setLoading(true)
  }, [])

  const fetchData = useCallback(
    async (tid: string) => {
      if (!tid) return
      try {
        const [standingsRes, matchesRes] = await Promise.all([
          fetch(`/api/standings?tournamentId=${encodeURIComponent(tid)}`),
          fetch(`/api/matches?tournamentId=${encodeURIComponent(tid)}`),
        ])
        if (tid !== activeIdRef.current) return
        if (standingsRes.ok) {
          const data: StandingsResponse = await standingsRes.json()
          if (tid !== activeIdRef.current) return
          setStandings(data.standings)
          setTotalMatches(data.totalMatches)
          setLastUpdateAt(data.updatedAt ?? null)
          setRush(data.rush ?? null)
        } else {
          setStandings([])
          setTotalMatches(0)
          setLastUpdateAt(null)
          setRush(null)
        }
        if (matchesRes.ok) {
          const data = await matchesRes.json()
          if (tid !== activeIdRef.current) return
          setMatches(data.matches)
        } else {
          setMatches([])
        }
      } catch {
        // senyap: polling akan mencoba lagi
      } finally {
        if (tid === activeIdRef.current) setLoading(false)
      }
    },
    []
  )

  // Load awal: auth + daftar sesi (belum ada yang dipilih)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      refreshAuth()
      void fetchTournaments()
      void refreshMember()
    }, 0)
    return () => window.clearTimeout(timer)
  }, [refreshAuth, fetchTournaments, refreshMember])

  useEffect(() => {
    if (!memberUser?.expiresAt) return
    const remaining = new Date(memberUser.expiresAt).getTime() - Date.now()
    const timer = window.setTimeout(() => window.location.replace('/akun?expired=1'), Math.max(remaining, 0))
    return () => window.clearTimeout(timer)
  }, [memberUser?.expiresAt])

  useEffect(() => {
    if (!tournamentsLoaded) return
    const id = new URLSearchParams(window.location.search).get('sesi')
    const requested = tournaments.find((t) => t.id === id)
    if (requested?.status === 'SELESAI') window.location.replace(`/sesi/${encodeURIComponent(requested.id)}`)
    else if (requested) {
      selectTournament(requested.id)
      const url = new URL(window.location.href)
      url.searchParams.delete('sesi')
      window.history.replaceState(window.history.state, '', url)
    }
  }, [tournamentsLoaded, tournaments, selectTournament])

  // Real-time via SSE: server memberi tahu saat data berubah, klien refetch.
  // Fallback polling 15 detik bila SSE tidak tersambung (mis. proxy lama).
  useEffect(() => {
    const initialFetch = window.setTimeout(() => fetchData(selectedId), 0)
    let es: EventSource | null = null
    if (selectedId && typeof window !== 'undefined' && typeof window.EventSource === 'function') {
      es = new EventSource(`/api/stream?tournamentId=${encodeURIComponent(selectedId)}`)
      es.addEventListener('update', () => {
        if (typeof document === 'undefined' || document.visibilityState === 'visible') {
          sseLiveRef.current = true
          setSseLive(true)
          fetchData(selectedId)
        }
      })
      es.onopen = () => {
        sseLiveRef.current = true
        setSseLive(true)
      }
      es.onerror = () => {
        sseLiveRef.current = false
        setSseLive(false)
      }
    }
    const fallback = setInterval(() => {
      if (!sseLiveRef.current && typeof document !== 'undefined' && document.visibilityState === 'visible') {
        fetchData(selectedId)
      }
    }, 15000)
    const ticker = setInterval(() => setTick((t) => t + 1), 30000)
    return () => {
      window.clearTimeout(initialFetch)
      es?.close()
      clearInterval(fallback)
      clearInterval(ticker)
    }
  }, [selectedId, fetchData])

  const refreshAll = useCallback(async () => {
    await fetchTournaments()
    await fetchData(selectedId)
  }, [fetchTournaments, fetchData, selectedId])

  const openList = () => {
    setMenuOpen(false)
    setView('klasemen')
    selectTournament('')
    fetchTournaments()
  }

  const openSeries = (id: string) => {
    if (tournaments.find((t) => t.id === id)?.status === 'SELESAI') {
      window.location.assign(`/sesi/${encodeURIComponent(id)}`)
      return
    }
    setMenuOpen(false)
    setView('klasemen')
    selectTournament(id)
  }

  const openHitung = () => {
    setMenuOpen(false)
    setView('hitung')
    selectTournament('')
  }

  const openAdmin = () => {
    setMenuOpen(false)
    setView('admin')
    // Panel admin butuh satu sesi aktif untuk input match
    if (!selected && tournaments.length > 0) selectTournament(tournaments[0].id)
  }

  const downloadPoster = async () => {
    const target = posterTab === 'template' ? poster2Ref.current : posterRef.current
    if (!target) return
    setExporting(true)
    try {
      const slug = (selected?.name ?? 'turnamen').toLowerCase().replace(/\s+/g, '-')
      await exportPosterToPng(
        target,
        `rekap-${slug}-${posterTab}-match-${totalMatches}.png`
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
              <div className="flex items-center gap-2">
                <ThemeToggle />
                <Link href="/akun" className="inline-flex h-10 items-center gap-2 rounded-full border border-amber-300/40 bg-black/50 px-3 text-xs font-bold text-amber-100 transition-colors hover:bg-amber-300/10 sm:px-4 sm:text-sm">
                  <UserRound className="h-4 w-4" />
                  <span>{!memberChecked ? 'Memeriksa sesi…' : memberUser ? `Profil @${memberUser.username}` : 'Masuk / Daftar'}</span>
                </Link>
                <Button
                  variant="outline"
                  size="icon"
                  onClick={() => setMenuOpen(true)}
                  aria-label="Buka menu"
                  className="rounded-full border-white/15 bg-black/40 text-amber-200 hover:bg-white/10 hover:text-amber-100"
                >
                  <Menu className="h-5 w-5" />
                </Button>
              </div>
              {selected && (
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
              )}
              {lastUpdateLabel && (
                <span className="text-[11px] tracking-wider text-zinc-400">
                  Terakhir update {lastUpdateLabel}
                </span>
              )}
            </div>
          </div>

          {/* Stat strip */}
          {selected && (
          <div className="mt-9 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <HeroStat icon={<Trophy className="h-4 w-4" />} label="Match Selesai" value={totalMatches > 0 ? String(totalMatches) : '—'} />
            <HeroStat icon={<Users className="h-4 w-4" />} label="Tim Bertanding" value={standings.length > 0 ? String(standings.length) : '—'} />
            <HeroStat icon={<Swords className="h-4 w-4" />} label="Total Kill" value={totalKills > 0 ? String(totalKills) : '—'} />
            <HeroStat icon={<Crown className="h-4 w-4" />} label="Puncak Klasemen" value={top3[0]?.teamName ?? '—'} small />
          </div>
          )}
        </div>
      </header>

      {/* ================= Menu garis 3 ================= */}
      <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
        <SheetContent
          side="right"
          className="gap-0 border-white/10 bg-[#0b0d14] text-zinc-100"
        >
          <SheetHeader className="border-b border-white/10">
            <SheetTitle className="font-display uppercase tracking-wider text-amber-200">
              Menu
            </SheetTitle>
            <SheetDescription className="text-zinc-400">
              Pilih sesi, hitung sendiri, atau masuk sebagai admin.
            </SheetDescription>
          </SheetHeader>
          <nav aria-label="Navigasi utama" className="flex min-h-0 flex-1 flex-col gap-1 p-3">
            <MenuItem
              icon={<LayoutList className="h-4 w-4" />}
              label="Daftar Sesi"
              active={view === 'klasemen' && !selected}
              onClick={openList}
            />
            <Link href="/riwayat" className="flex items-center gap-3 rounded-xl px-3 py-3 text-sm font-bold text-zinc-300 transition-colors hover:bg-white/10 hover:text-amber-200">
              <History className="h-4 w-4" /> Riwayat Sesi
            </Link>
            <Link href="/akun" onClick={() => setMenuOpen(false)} className="flex items-center gap-3 rounded-xl px-3 py-3 text-sm font-bold text-amber-100 transition-colors hover:bg-amber-300/10 hover:text-amber-200">
              <UserRound className="h-4 w-4" /> {memberUser ? `Profil @${memberUser.username}` : 'Masuk / Daftar Akun'}
            </Link>
            <MenuItem
              icon={<Ticket className="h-4 w-4" />}
              label="Daftar Slot"
              active={view === 'slot'}
              onClick={() => {
                setMenuOpen(false)
                setView('slot')
              }}
            />
            <MenuItem
              icon={<Calculator className="h-4 w-4" />}
              label="Hitung Point Saya"
              active={view === 'hitung'}
              onClick={openHitung}
            />
            {selected && (
              <>
                <MenuItem
                  icon={<LineChart className="h-4 w-4" />}
                  label="Grafik Tren Poin"
                  active={view === 'grafik'}
                  onClick={() => {
                    setMenuOpen(false)
                    setView('grafik')
                  }}
                />
                <MenuItem
                  icon={<Medal className="h-4 w-4" />}
                  label="Statistik & MVP"
                  active={view === 'statistik'}
                  onClick={() => {
                    setMenuOpen(false)
                    setView('statistik')
                  }}
                />
              </>
            )}
            <MenuItem
              icon={<Settings2 className="h-4 w-4" />}
              label="Admin"
              active={view === 'admin'}
              onClick={openAdmin}
            />
            {tournaments.length > 0 && (
              <>
                <p className="mt-3 border-t border-white/10 px-3 pb-1 pt-4 text-[10px] font-black uppercase tracking-[0.25em] text-zinc-500">
                  Sesi
                </p>
                <div className="lux-scroll min-h-0 flex-1 overflow-y-auto">
                  {tournaments.map((t) => (
                    <MenuItem
                      key={t.id}
                      icon={<Trophy className="h-4 w-4" />}
                      label={t.name}
                      active={view === 'klasemen' && t.id === selectedId}
                      onClick={() => openSeries(t.id)}
                    />
                  ))}
                </div>
              </>
            )}
          </nav>
        </SheetContent>
      </Sheet>

      {/* ================= Konten ================= */}
      <main className="relative z-10 mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6">
        {/* ---------- DAFTAR SESI (belum memilih) ---------- */}
        {view === 'klasemen' && !selected && (
          <section aria-label="Daftar sesi">
            <SectionTitle
              icon={<LayoutList className="h-4 w-4 text-amber-300" />}
              title="Pilih Sesi"
            />
            <Link href="/riwayat" className="mb-5 inline-flex items-center gap-2 text-sm font-bold text-amber-200 hover:underline">
              <History className="h-4 w-4" /> Lihat arsip sesi <ChevronRight className="h-4 w-4" />
            </Link>
            {!tournamentsLoaded ? (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <Skeleton className="glass h-28 rounded-2xl" />
                <Skeleton className="glass h-28 rounded-2xl" />
                <Skeleton className="glass h-28 rounded-2xl" />
              </div>
            ) : tournaments.length === 0 ? (
              <div className="glass rounded-2xl border-dashed p-10 text-center text-sm text-zinc-400">
                Belum ada sesi. Admin bisa membuatnya lewat menu garis 3.
              </div>
            ) : (
              <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {tournaments.map((t) => (
                  <li key={t.id}>
                    <button
                      type="button"
                      onClick={() => openSeries(t.id)}
                      className="glass flex w-full flex-col gap-4 rounded-2xl p-5 text-left transition-colors hover:border-amber-300/40"
                    >
                      <span>
                        <span className="block break-words font-display text-lg font-black uppercase tracking-wide text-zinc-100">
                          {t.name}
                        </span>
                        <span className="mt-1 block text-xs text-zinc-400">
                          {t._count.matches} match ·{' '}
                          {new Date(t.createdAt).toLocaleDateString('id-ID', {
                            day: 'numeric',
                            month: 'short',
                            year: 'numeric',
                          })}
                        </span>
                      </span>
                      <span className="flex items-center gap-1 text-xs font-bold text-amber-200">
                        Lihat klasemen <ChevronRight className="h-4 w-4" />
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {/* ---------- KLASEMEN SESI TERPILIH ---------- */}
        {view === 'klasemen' && selected && (
          <div className="space-y-8">
            <Button
              size="sm"
              variant="outline"
              onClick={openList}
              className="rounded-full border-white/15 bg-white/[0.03] text-zinc-300 hover:bg-white/10 hover:text-amber-200"
            >
              <ArrowLeft className="mr-1.5 h-4 w-4" />
              Daftar Sesi
            </Button>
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
                  {sseLive && (
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/40 bg-emerald-400/10 px-2.5 py-1 text-[10px] font-black uppercase tracking-widest text-emerald-300">
                      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
                      Real-time
                    </span>
                  )}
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
                <StandingsTable standings={standings} trend={trend} rush={rush ?? undefined} />
                <p className="mt-3 text-xs leading-relaxed text-zinc-500">
                  PP = Placement Point · K = Total Kill · KP = Kill Point · TP = Total Poin (PP + KP).
                  Tiebreaker: TP → Kill → Placement di Match 3.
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
                                    <td className="w-14 whitespace-nowrap py-2 text-center tabular-nums text-zinc-400" title="Placement Point">
                                      {r.placementPoint} PP
                                    </td>
                                    <td className="w-14 whitespace-nowrap py-2 text-center tabular-nums text-zinc-400">
                                      {r.kills} K
                                    </td>
                                    <td className="w-16 whitespace-nowrap py-2 text-center font-bold tabular-nums text-amber-300">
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
          </div>
        )}

        {/* ---------- GRAFIK TREN POIN ---------- */}
        {view === 'grafik' && selected && (
          <div className="space-y-6">
            <Button
              size="sm"
              variant="outline"
              onClick={openList}
              className="rounded-full border-white/15 bg-white/[0.03] text-zinc-300 hover:bg-white/10 hover:text-amber-200"
            >
              <ArrowLeft className="mr-1.5 h-4 w-4" />
              Daftar Sesi
            </Button>
            <SectionTitle
              icon={<LineChart className="h-4 w-4 text-amber-300" />}
              title="Grafik Tren Poin"
            />
            <TrendChart matches={matches} standings={standings} />
          </div>
        )}

        {/* ---------- STATISTIK & MVP ---------- */}
        {view === 'statistik' && selected && (
          <div className="space-y-6">
            <Button
              size="sm"
              variant="outline"
              onClick={openList}
              className="rounded-full border-white/15 bg-white/[0.03] text-zinc-300 hover:bg-white/10 hover:text-amber-200"
            >
              <ArrowLeft className="mr-1.5 h-4 w-4" />
              Daftar Sesi
            </Button>
            <SectionTitle
              icon={<Medal className="h-4 w-4 text-amber-300" />}
              title="Statistik & MVP"
            />
            <StatsPanel matches={matches} standings={standings} />
          </div>
        )}

        {/* ---------- DAFTAR SLOT (tampilan default saat website dibuka) ---------- */}
        {view === 'slot' && <SlotCatalog />}

        {/* ---------- HITUNG POINT PRIBADI (lokal) ---------- */}
        {view === 'hitung' && <LocalScorer />}

        {/* ---------- ADMIN ---------- */}
        {view === 'admin' && (
          <div>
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
                    <div className="flex shrink-0 flex-wrap gap-2">
                      <Button
                        onClick={() => setShareOpen(true)}
                        className="shrink-0 rounded-full border border-amber-300/50 bg-transparent font-black text-amber-200 hover:bg-amber-300/10"
                      >
                        <MessageCircle className="mr-1.5 h-4 w-4" />
                        Bagikan ke WhatsApp
                      </Button>
                      <Button
                        onClick={() => setPosterOpen(true)}
                        className="btn-gold animate-glow rounded-full border-0 font-black"
                      >
                        <ImageDown className="mr-1.5 h-4 w-4" />
                        Download Rekap
                      </Button>
                    </div>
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
          </div>
        )}

        {/* Dialog pratinjau poster — dipakai halaman klasemen & banner Admin */}
        <Dialog open={posterOpen} onOpenChange={setPosterOpen}>
          <DialogContent className="max-h-[90vh] overflow-y-auto border-white/10 bg-[#0b0d13]/95 backdrop-blur-xl sm:max-w-[860px]">
            <DialogHeader>
              <DialogTitle className="text-gold font-display uppercase tracking-wide">
                Poster Rekap Hasil Turnamen
              </DialogTitle>
              <DialogDescription className="text-zinc-400">
                Pilih desain poster, lalu unduh (PNG, kualitas 2x).
              </DialogDescription>
            </DialogHeader>
            <div className="flex gap-2">
              <Button
                size="sm"
                variant={posterTab === 'klasemen' ? 'default' : 'outline'}
                onClick={() => setPosterTab('klasemen')}
                className="rounded-full font-bold"
              >
                Poster 1 — Klasemen
              </Button>
              <Button
                size="sm"
                variant={posterTab === 'template' ? 'default' : 'outline'}
                onClick={() => setPosterTab('template')}
                className="rounded-full font-bold"
              >
                Poster 2 — Template FF
              </Button>
            </div>
            <div className="overflow-x-auto rounded-xl border border-white/10">
              {posterTab === 'klasemen' ? (
                <RecapPoster
                  ref={posterRef}
                  tournamentName={displayName}
                  standings={standings}
                  totalMatches={totalMatches}
                  matches={matches}
                />
              ) : (
                <RecapPosterTemplate
                  ref={poster2Ref}
                  tournamentName={displayName}
                  standings={standings}
                  totalMatches={totalMatches}
                  matches={matches}
                />
              )}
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

        {/* Dialog bagikan rekap ke WhatsApp */}
        <WhatsAppShareDialog
          open={shareOpen}
          onOpenChange={setShareOpen}
          tournamentId={selectedId}
          tournamentName={displayName}
          standings={standings}
          totalMatches={totalMatches}
        />
      </main>

      {/* ================= Footer: kontak & bantuan ================= */}
      <SiteFooter />
    </div>
  )
}

// ---------------- Komponen kecil ----------------

function MenuItem({
  icon,
  label,
  active,
  onClick,
}: {
  icon: React.ReactNode
  label: string
  active: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? 'page' : undefined}
      className={`flex w-full shrink-0 items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-bold transition-colors ${
        active ? 'btn-gold' : 'text-zinc-300 hover:bg-white/5 hover:text-amber-200'
      }`}
    >
      <span className="shrink-0">{icon}</span>
      <span className="truncate">{label}</span>
    </button>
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
