'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { compressToDataUrl } from '@/lib/compress-image'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  ImageDown,
  ImagePlus,
  KeyRound,
  Layers,
  Lock,
  MessageCircle,
  Pencil,
  RefreshCcw,
  Save,
  ShieldCheck,
  Sparkles,
  Trophy,
  X,
} from 'lucide-react'
import { useToast } from '@/hooks/use-toast'
import { ThemeToggle } from '@/components/tournament/theme-toggle'
import { RecapPoster } from '@/components/tournament/poster'
import { RecapPosterTemplate } from '@/components/tournament/poster-template'
import { WhatsAppShareDialog } from '@/components/tournament/whatsapp-share'
import { exportPosterToPng } from '@/lib/poster-export'
import { matchRosterEntry, type RosterTeam } from '@/lib/roster'
import { placementPoint, type MatchWithResults, type StandingRow } from '@/lib/tournament'

interface DraftRow {
  rank: string
  teamName: string
  kills: string
}

interface Block {
  matchNumber: number
  images: [string | null, string | null]
  rows: DraftRow[]
  parsing: boolean
}

interface TournamentInfo {
  id: string
  name: string
  status: 'AKAN_DATANG' | 'BERLANGSUNG' | 'SELESAI'
  _count: { matches: number }
}

type Mode = 'batch' | 'step'

const CODE_KEY = 'ff_scorer_code'

export default function ScorerPage() {
  const { toast } = useToast()

  // ---- Gerbang kode akses ----
  const [code, setCode] = useState('')
  const [codeInput, setCodeInput] = useState('')
  const [verifying, setVerifying] = useState(false)
  const [authChecked, setAuthChecked] = useState(false)

  // ---- Data turnamen ----
  const [tournaments, setTournaments] = useState<TournamentInfo[]>([])
  const [selectedId, setSelectedId] = useState('')
  const [matches, setMatches] = useState<MatchWithResults[]>([])
  const [standings, setStandings] = useState<StandingRow[]>([])
  const [roster, setRoster] = useState<RosterTeam[]>([])
  const [loading, setLoading] = useState(false)

  // ---- Mode input ----
  const [mode, setMode] = useState<Mode>('batch')
  const [blocks, setBlocks] = useState<Block[]>([])
  const [savedNums, setSavedNums] = useState<Set<number>>(new Set())
  const [savingAll, setSavingAll] = useState(false)
  const [exporting, setExporting] = useState(false)
  // Dialog "Bagikan ke WhatsApp" (teks juara 1-3 + link sesi)
  const [shareOpen, setShareOpen] = useState(false)
  /** Seri yang datanya sudah selesai dimuat (agar blok pakai nomor match benar) */
  const [dataLoadedFor, setDataLoadedFor] = useState('')

  const posterRef = useRef<HTMLDivElement>(null)
  const poster2Ref = useRef<HTMLDivElement>(null)
  const fileRefs = useRef<Map<string, HTMLInputElement | null>>(new Map())

  const selected = tournaments.find((t) => t.id === selectedId)
  const nextMatchNumber =
    matches.length > 0 ? Math.max(...matches.map((m) => m.matchNumber)) + 1 : 1

  const authHeaders = useCallback(
    (): HeadersInit => ({
      'Content-Type': 'application/json',
      'x-scorer-code': code,
    }),
    [code]
  )

  // ================= Verifikasi kode =================
  const verifyCode = useCallback(
    async (candidate: string, silent: boolean) => {
      if (!candidate) {
        if (!silent) toast({ title: 'Kode wajib diisi', variant: 'destructive' })
        return false
      }
      setVerifying(true)
      try {
        const res = await fetch('/api/scorer/verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code: candidate }),
        })
        if (res.ok) {
          setCode(candidate)
          try {
            localStorage.setItem(CODE_KEY, candidate)
          } catch {
            // ignore
          }
          return true
        }
        if (!silent) {
          toast({
            title: 'Kode akses salah',
            description: 'Minta kode yang benar kepada admin turnamen.',
            variant: 'destructive',
          })
        } else {
          try {
            localStorage.removeItem(CODE_KEY)
          } catch {
            // ignore
          }
        }
        return false
      } catch {
        if (!silent) toast({ title: 'Gagal memverifikasi kode', variant: 'destructive' })
        return false
      } finally {
        setVerifying(false)
      }
    },
    [toast]
  )

  useEffect(() => {
    let saved: string | null = null
    try {
      saved = localStorage.getItem(CODE_KEY)
    } catch {
      // ignore
    }
    if (saved) {
      verifyCode(saved, true).finally(() => setAuthChecked(true))
    } else {
      setAuthChecked(true)
    }
  }, [verifyCode])

  // ================= Muat data =================
  useEffect(() => {
    if (!code) return
    let active = true
    const refreshSessions = () => {
      fetch('/api/tournaments')
        .then((r) => r.ok ? r.json() : null)
        .then((data) => {
          if (!active || !data) return
          const list: TournamentInfo[] = data.tournaments ?? []
          setTournaments(list)
          if (list.length > 0) setSelectedId((prev) => prev || list[0].id)
        })
        .catch(() => {})
    }
    refreshSessions()
    const interval = setInterval(refreshSessions, 5000)
    return () => { active = false; clearInterval(interval) }
  }, [code])

  const refreshData = useCallback(
    async (tid: string): Promise<MatchWithResults[]> => {
      if (!tid || !code) return []
      setLoading(true)
      try {
        const [mRes, sRes] = await Promise.all([
          fetch(`/api/matches?tournamentId=${encodeURIComponent(tid)}`),
          fetch(`/api/standings?tournamentId=${encodeURIComponent(tid)}`),
        ])
        let freshMatches: MatchWithResults[] = []
        if (mRes.ok) {
          freshMatches = ((await mRes.json()).matches ?? []) as MatchWithResults[]
          setMatches(freshMatches)
        }
        if (sRes.ok) setStandings((await sRes.json()).standings ?? [])
        return freshMatches
      } catch {
        // senyap
        return []
      } finally {
        setLoading(false)
        setDataLoadedFor(tid)
      }
    },
    [code]
  )

  useEffect(() => {
    if (!selectedId || !code) return
    refreshData(selectedId)
    fetch(`/api/tournaments/${selectedId}/teams`)
      .then((r) => (r.ok ? r.json() : { teams: [] }))
      .then((data) =>
        setRoster(
          (data?.teams ?? []).map((t: { name: string; players?: string[] }) => ({
            name: t.name,
            players: t.players ?? [],
          }))
        )
      )
      .catch(() => {})
  }, [selectedId, code, refreshData])

  // ================= Blok input per mode =================
  const resetBlocks = useCallback((m: Mode, nextNumber: number) => {
    setSavedNums(new Set())
    if (m === 'batch') {
      setBlocks(
        Array.from({ length: 3 }, (_, i) => ({
          matchNumber: nextNumber + i,
          images: [null, null],
          rows: [],
          parsing: false,
        }))
      )
    } else {
      setBlocks([
        { matchNumber: nextNumber, images: [null, null], rows: [], parsing: false },
      ])
    }
  }, [])

  // Ganti seri/mode → susun ulang blok (tunggu data seri terpilih termuat dulu)
  useEffect(() => {
    if (!selectedId || dataLoadedFor !== selectedId) return
    resetBlocks(mode, nextMatchNumber)
  }, [selectedId, mode, dataLoadedFor])

  // Mode satu-per-satu: setelah blok terakhir diproses (ada hasil AI), muncul blok berikutnya
  useEffect(() => {
    if (mode !== 'step' || blocks.length === 0 || blocks.length >= 3) return
    const last = blocks[blocks.length - 1]
    if (last.rows.length > 0) {
      setBlocks((prev) => [
        ...prev,
        {
          matchNumber: last.matchNumber + 1,
          images: [null, null],
          rows: [],
          parsing: false,
        },
      ])
    }
  }, [blocks, mode])

  // ================= Operasi blok =================
  const updateBlock = (matchNumber: number, patch: Partial<Block>) => {
    setBlocks((prev) =>
      prev.map((b) => (b.matchNumber === matchNumber ? { ...b, ...patch } : b))
    )
  }

  const handleFile = async (
    matchNumber: number,
    slot: 0 | 1,
    file: File | undefined
  ) => {
    if (!file) return
    if (!file.type.startsWith('image/')) {
      toast({ title: 'File bukan gambar', variant: 'destructive' })
      return
    }
    if (file.size > 8 * 1024 * 1024) {
      toast({
        title: 'Ukuran gambar terlalu besar',
        description: 'Maksimal 8MB.',
        variant: 'destructive',
      })
      return
    }
    try {
      const dataUrl = await compressToDataUrl(file)
      const block = blocks.find((b) => b.matchNumber === matchNumber)
      if (!block) return
      const next: [string | null, string | null] = [...block.images]
      next[slot] = dataUrl
      updateBlock(matchNumber, { images: next })
    } catch {
      toast({ title: 'Gagal membaca gambar', variant: 'destructive' })
    }
  }

  const clearImage = (matchNumber: number, slot: 0 | 1) => {
    const block = blocks.find((b) => b.matchNumber === matchNumber)
    if (!block) return
    const next: [string | null, string | null] = [...block.images]
    next[slot] = null
    updateBlock(matchNumber, { images: next })
    const key = `m${matchNumber}-s${slot}`
    const el = fileRefs.current.get(key)
    if (el) el.value = ''
  }

  const parseBlock = async (matchNumber: number) => {
    const block = blocks.find((b) => b.matchNumber === matchNumber)
    if (!block) return
    const active = block.images.filter(Boolean) as string[]
    if (active.length === 0) {
      toast({
        title: `Match ${matchNumber}: belum ada screenshot`,
        description: 'Upload minimal 1 gambar papan skor.',
        variant: 'destructive',
      })
      return
    }
    updateBlock(matchNumber, { parsing: true })
    try {
      const res = await fetch('/api/parse', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({
          images: active,
          rosterTeams: roster,
          tournamentId: selectedId,
          matchNumber,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data?.error || 'Gagal memproses screenshot.')
      const rows: DraftRow[] = (
        data.results as Array<{ rank: number; teamName: string; kills: number }>
      ).map((r) => ({ rank: String(r.rank), teamName: r.teamName, kills: String(r.kills) }))
      updateBlock(matchNumber, { rows })
      const foreign = Number(data?.unknownCount ?? 0)
      toast({
        title: `Match ${matchNumber}: ${rows.length} tim terbaca`,
        description:
          foreign > 0
            ? `${foreign} tim TIDAK ada di daftar resmi seri ini — periksa baris merah.`
            : 'Periksa dan edit bila perlu sebelum menyimpan.',
      })
      const duplicates = (data?.duplicates ?? []) as Array<{ matchNumber: number | null }>
      if (duplicates.length > 0) {
        const nums = duplicates
          .map((d) => (d.matchNumber ? `Match ${d.matchNumber}` : 'match lain'))
          .join(', ')
        toast({
          title: `⚠️ Screenshot sudah pernah dipakai (${nums})`,
          description: 'Jangan simpan dua kali — cek nomor match sebelum menyimpan.',
          variant: 'destructive',
        })
      }
    } catch (e) {
      toast({
        title: `Match ${matchNumber}: parsing gagal`,
        description: e instanceof Error ? e.message : 'Terjadi kesalahan.',
        variant: 'destructive',
      })
    } finally {
      updateBlock(matchNumber, { parsing: false })
    }
  }

  const saveBlock = async (matchNumber: number): Promise<boolean> => {
    const block = blocks.find((b) => b.matchNumber === matchNumber)
    if (!block || block.rows.length === 0) return false
    if (selected?.status === 'SELESAI') {
      toast({ title: 'Sesi telah ditutup', description: 'Hubungi admin untuk membuka kembali sesi.', variant: 'destructive' })
      return false
    }
    try {
      const res = await fetch('/api/matches', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({
          tournamentId: selectedId,
          matchNumber,
          results: block.rows.map((r) => ({
            rank: Number(r.rank),
            teamName: r.teamName,
            kills: Number(r.kills),
          })),
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data?.error || 'Gagal menyimpan match.')
      setSavedNums((prev) => new Set(prev).add(matchNumber))
      return true
    } catch (e) {
      toast({
        title: `Match ${matchNumber}: gagal disimpan`,
        description: e instanceof Error ? e.message : 'Terjadi kesalahan.',
        variant: 'destructive',
      })
      return false
    }
  }

  const saveSingle = async (matchNumber: number) => {
    const ok = await saveBlock(matchNumber)
    if (!ok) return
    const fresh = await refreshData(selectedId)
    toast({
      title: `Match ${matchNumber} tersimpan`,
      description: 'Klasemen publik otomatis diperbarui.',
    })
    if (mode === 'step') {
      const next =
        fresh.length > 0 ? Math.max(...fresh.map((m) => m.matchNumber)) + 1 : 1
      resetBlocks('step', next)
    }
  }

  const saveAll = async () => {
    const pending = blocks.filter(
      (b) => b.rows.length > 0 && !savedNums.has(b.matchNumber)
    )
    if (pending.length === 0) {
      toast({ title: 'Tidak ada match baru untuk disimpan', variant: 'destructive' })
      return
    }
    setSavingAll(true)
    let ok = 0
    for (const b of pending) {
      if (await saveBlock(b.matchNumber)) ok++
    }
    const fresh = await refreshData(selectedId)
    setSavingAll(false)
    if (ok !== pending.length) {
      toast({ title: `${ok} dari ${pending.length} match tersimpan`, description: 'Hasil yang gagal tetap tersedia untuk diperiksa.', variant: 'destructive' })
      return
    }
    toast({
      title: `${ok} match tersimpan`,
      description: 'Klasemen publik otomatis diperbarui.',
    })
    const next =
      fresh.length > 0 ? Math.max(...fresh.map((m) => m.matchNumber)) + 1 : 1
    resetBlocks(mode, next)
  }

  const flagFor = (name: string) => {
    if (roster.length === 0 || !name.trim()) return null
    return matchRosterEntry(name, roster)
  }

  const downloadRekap = async () => {
    if (!posterRef.current) return
    setExporting(true)
    try {
      const slug = (selected?.name ?? 'turnamen').toLowerCase().replace(/\s+/g, '-')
      await exportPosterToPng(
        posterRef.current,
        `rekap-${slug}-match-${matches.length}.png`
      )
      toast({ title: 'Rekap berhasil diunduh', description: 'File PNG disimpan.' })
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

  // Poster 2 — desain template FF (canvas)
  const downloadRekapTemplate = async () => {
    if (!poster2Ref.current) return
    setExporting(true)
    try {
      const slug = (selected?.name ?? 'turnamen').toLowerCase().replace(/\s+/g, '-')
      await exportPosterToPng(
        poster2Ref.current,
        `rekap-${slug}-template-${matches.length}.png`
      )
      toast({ title: 'Poster FF berhasil diunduh', description: 'File PNG disimpan.' })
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

  // ================= Render =================
  if (!authChecked) {
    return (
      <div className="bg-app flex min-h-screen items-center justify-center text-zinc-100">
        <RefreshCcw className="h-6 w-6 animate-spin text-amber-300" />
      </div>
    )
  }

  if (!code) {
    return (
      <CodeGate
        codeInput={codeInput}
        setCodeInput={setCodeInput}
        verifying={verifying}
        onSubmit={() => verifyCode(codeInput, false)}
      />
    )
  }

  const rekapReady = matches.length >= 3 && standings.length > 0

  return (
    <div className="bg-app dark relative flex min-h-screen flex-col text-zinc-100">
      {/* Background */}
      <div aria-hidden className="pointer-events-none fixed inset-0 z-0">
        <img
          src="/bg-page.jpg"
          alt=""
          className="bg-page-img h-full w-full object-cover opacity-45"
        />
        <div className="page-bg-overlay absolute inset-0" />
      </div>

      {/* Header */}
      <header className="relative z-10 border-b border-white/8 bg-black/30 backdrop-blur-md">
        <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-3 px-4 py-4 sm:px-6">
          <div className="min-w-0">
            <p className="flex items-center gap-2 text-[10px] font-black uppercase tracking-[0.28em] text-amber-200">
              <KeyRound className="h-3 w-3" />
              Halaman Panitia
            </p>
            <h1 className="text-gold font-display text-xl font-black uppercase tracking-wide sm:text-2xl">
              Input Skor Turnamen
            </h1>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <ThemeToggle />
            <Link href="/">
              <Button
                variant="outline"
                size="sm"
                className="rounded-full border-white/15 bg-black/40 text-zinc-300 hover:bg-white/10 hover:text-white"
              >
                <ArrowLeft className="mr-1.5 h-3.5 w-3.5" />
                Klasemen
              </Button>
            </Link>
          </div>
        </div>
      </header>

      <main className="relative z-10 mx-auto w-full max-w-5xl flex-1 space-y-5 px-4 py-6 sm:px-6">
        {/* Pilih seri */}
        <section className="glass rounded-2xl p-4 sm:p-5">
          <p className="mb-3 flex items-center gap-2 text-[11px] font-black uppercase tracking-[0.22em] text-amber-200">
            <Layers className="h-3.5 w-3.5" />
            1 · Pilih Seri Turnamen
          </p>
          <div className="lux-scroll flex gap-2 overflow-x-auto pb-1">
            {tournaments.length === 0 && (
              <p className="text-sm text-zinc-500">Belum ada seri turnamen.</p>
            )}
            {tournaments.map((t) => {
              const active = t.id === selectedId
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setSelectedId(t.id)}
                  aria-pressed={active}
                  className={`shrink-0 whitespace-nowrap rounded-full border px-4 py-1.5 text-xs font-bold transition-all ${
                    active
                      ? 'btn-gold border-amber-200/50'
                      : 'border-white/12 bg-white/[0.04] text-zinc-300 hover:border-amber-300/40 hover:text-amber-200'
                  }`}
                >
                  {t.name}
                  <span
                    className={`ml-1.5 text-[10px] ${active ? 'text-[#5a3d06]' : 'text-zinc-500'}`}
                  >
                    ({t._count.matches})
                  </span>
                </button>
              )
            })}
          </div>

          {selected?.status === 'SELESAI' && (
            <p role="status" className="mt-4 text-sm text-amber-200">Sesi telah ditutup. Hubungi admin untuk membuka kembali sebelum mengubah hasil.</p>
          )}
          <p className="mb-3 mt-5 flex items-center gap-2 text-[11px] font-black uppercase tracking-[0.22em] text-amber-200">
            <Sparkles className="h-3.5 w-3.5" />
            2 · Cara Input
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <ModeCard
              active={mode === 'batch'}
              onClick={() => setMode('batch')}
              title="Langsung 3 Match Sekaligus"
              desc="Muncul 3 tempat upload (match berikutnya s.d. +2). Isi semua, proses, lalu klik Simpan Semua Match."
              check
            />
            <ModeCard
              active={mode === 'step'}
              onClick={() => setMode('step')}
              title="Satu Match Dulu"
              desc="Match berikutnya baru muncul setelah match sebelumnya diproses AI. Cocok saat hasil datang bergiliran."
            />
          </div>
        </section>

        {/* Banner rekap siap */}
        {rekapReady && (
          <div className="glass-deep flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300/40 px-5 py-4 shadow-[0_0_44px_rgba(240,199,94,0.14)]">
            <div className="min-w-0">
              <p className="flex items-center gap-2 text-sm font-black uppercase tracking-wide text-amber-200">
                <Trophy className="h-4 w-4" />
                Rekap Klasemen Siap
              </p>
              <p className="mt-0.5 text-xs text-zinc-400">
                {matches.length} match sudah terbit — download gambar rekap untuk dibagikan.
              </p>
            </div>
            <Button
              onClick={() => setShareOpen(true)}
              className="shrink-0 rounded-full border border-amber-300/50 bg-transparent font-black text-amber-200 hover:bg-amber-300/10"
            >
              <MessageCircle className="mr-1.5 h-4 w-4" />
              Bagikan ke WhatsApp
            </Button>
            <Button
              onClick={downloadRekap}
              disabled={exporting}
              className="btn-gold animate-glow shrink-0 rounded-full border-0 font-black"
            >
              <ImageDown className="mr-1.5 h-4 w-4" />
              {exporting ? 'Membuat gambar...' : 'Download Rekap PNG'}
            </Button>
            <Button
              onClick={downloadRekapTemplate}
              disabled={exporting}
              className="btn-gold shrink-0 rounded-full border-0 font-black"
            >
              <ImageDown className="mr-1.5 h-4 w-4" />
              {exporting ? 'Membuat gambar...' : 'Download Poster FF'}
            </Button>
          </div>
        )}

        {/* Blok match */}
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="flex items-center gap-2 text-[11px] font-black uppercase tracking-[0.22em] text-amber-200">
              <Pencil className="h-3.5 w-3.5" />
              3 · Input Hasil Match
            </p>
            <div className="flex gap-2">
              {mode === 'batch' &&
                blocks.some((b) => b.rows.length > 0 && !savedNums.has(b.matchNumber)) && (
                  <Button
                    onClick={saveAll}
                    disabled={savingAll || selected?.status === 'SELESAI'}
                    className="btn-gold rounded-full border-0 font-black"
                  >
                    {savingAll ? (
                      <RefreshCcw className="mr-2 h-4 w-4 animate-spin" />
                    ) : (
                      <Save className="mr-2 h-4 w-4" />
                    )}
                    Simpan Semua Match
                  </Button>
                )}
              <Button
                variant="outline"
                size="sm"
                onClick={() => resetBlocks(mode, nextMatchNumber)}
                className="rounded-full border-white/15 bg-white/[0.03] text-zinc-300 hover:bg-white/10 hover:text-white"
              >
                <RefreshCcw className="mr-1.5 h-3.5 w-3.5" />
                Muat Ulang
              </Button>
            </div>
          </div>

          {blocks.map((block) => (
            <MatchBlockCard
              key={block.matchNumber}
              block={block}
              saved={savedNums.has(block.matchNumber)}
              locked={selected?.status === 'SELESAI'}
              rosterOn={roster.length > 0}
              onFile={(slot, file) => handleFile(block.matchNumber, slot, file)}
              onClear={(slot) => clearImage(block.matchNumber, slot)}
              onParse={() => parseBlock(block.matchNumber)}
              onSave={() => saveSingle(block.matchNumber)}
              onUpdateRows={(rows) => updateBlock(block.matchNumber, { rows })}
              flagFor={flagFor}
              fileRef={(slot) => fileRefs.current.get(`m${block.matchNumber}-s${slot}`) ?? null}
              setFileRef={(slot, el) =>
                fileRefs.current.set(`m${block.matchNumber}-s${slot}`, el)
              }
            />
          ))}
        </section>

        <p className="pb-4 text-center text-xs leading-relaxed text-zinc-500">
          Halaman ini hanya untuk panitia berkode akses. Semua match yang disimpan
          langsung tampil di klasemen publik dan tercatat di riwayat versi.
        </p>
      </main>

      {/* Poster tersembunyi untuk ekspor rekap */}
      {standings.length > 0 && (
        <div aria-hidden className="pointer-events-none fixed left-[-9999px] top-0 opacity-0">
          <RecapPoster
            ref={posterRef}
            tournamentName={selected?.name ?? 'TURNAMEN FREE FIRE'}
            standings={standings}
            totalMatches={matches.length}
            matches={matches}
          />
          <RecapPosterTemplate
            ref={poster2Ref}
            tournamentName={selected?.name ?? 'TURNAMEN FREE FIRE'}
            standings={standings}
            totalMatches={matches.length}
            matches={matches}
          />
        </div>
      )}

      {/* Dialog bagikan rekap ke WhatsApp */}
      <WhatsAppShareDialog
        open={shareOpen}
        onOpenChange={setShareOpen}
        tournamentId={selectedId}
        tournamentName={selected?.name ?? 'TURNAMEN FREE FIRE'}
        standings={standings}
        totalMatches={matches.length}
      />
    </div>
  )
}

// ================= Komponen: gerbang kode akses =================
function CodeGate({
  codeInput,
  setCodeInput,
  verifying,
  onSubmit,
}: {
  codeInput: string
  setCodeInput: (v: string) => void
  verifying: boolean
  onSubmit: () => void
}) {
  return (
    <div className="bg-app dark relative flex min-h-screen items-center justify-center px-4 text-zinc-100">
      <div aria-hidden className="pointer-events-none fixed inset-0 z-0">
        <img
          src="/bg-page.jpg"
          alt=""
          className="bg-page-img h-full w-full object-cover opacity-45"
        />
        <div className="page-bg-overlay absolute inset-0" />
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          onSubmit()
        }}
        className="glass relative z-10 w-full max-w-md rounded-2xl p-8"
      >
        <div className="mb-6 text-center">
          <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-b from-amber-200 via-amber-400 to-amber-600 text-[#241703] shadow-[0_0_30px_rgba(240,199,94,0.4)]">
            <Lock className="h-7 w-7" />
          </span>
          <h1 className="text-gold mt-4 font-display text-xl font-black uppercase tracking-wider">
            Halaman Panitia
          </h1>
          <p className="mt-1 text-xs leading-relaxed text-zinc-400">
            Masukkan kode akses dari admin untuk membuka halaman input skor.
            Halaman ini tidak terhubung ke menu publik.
          </p>
        </div>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="scorer-code" className="text-zinc-300">
              Kode Akses
            </Label>
            <Input
              id="scorer-code"
              value={codeInput}
              onChange={(e) => setCodeInput(e.target.value)}
              placeholder="Tulis kode di sini..."
              autoComplete="off"
              className="border-white/10 bg-black/40 text-center font-mono text-lg uppercase tracking-[0.3em] text-amber-100 placeholder:tracking-normal placeholder:text-zinc-600 focus-visible:ring-amber-300/40"
            />
          </div>
          <Button
            type="submit"
            disabled={verifying || !codeInput.trim()}
            className="btn-gold w-full rounded-full border-0 font-black"
          >
            {verifying ? 'Memeriksa...' : 'Buka Halaman'}
          </Button>
        </div>
      </form>
    </div>
  )
}

// ================= Komponen: pilihan mode =================
function ModeCard({
  active,
  onClick,
  title,
  desc,
  check,
}: {
  active: boolean
  onClick: () => void
  title: string
  desc: string
  check?: boolean
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`rounded-xl border p-3.5 text-left transition-all ${
        active
          ? 'border-amber-300/60 bg-amber-400/10'
          : 'border-white/10 bg-black/25 hover:border-amber-300/30'
      }`}
    >
      <p
        className={`flex items-center gap-2 text-sm font-bold ${active ? 'text-amber-200' : 'text-zinc-200'}`}
      >
        <span
          className={`flex h-4 w-4 items-center justify-center rounded border ${
            active ? 'border-amber-300 bg-amber-300 text-[#241703]' : 'border-white/25'
          }`}
        >
          {active && check && <Check className="h-3 w-3" strokeWidth={3.5} />}
        </span>
        {title}
      </p>
      <p className="mt-1 text-xs leading-relaxed text-zinc-400">{desc}</p>
    </button>
  )
}

// ================= Komponen: satu blok match =================
function MatchBlockCard({
  block,
  saved,
  locked,
  rosterOn,
  onFile,
  onClear,
  onParse,
  onSave,
  onUpdateRows,
  flagFor,
  fileRef,
  setFileRef,
}: {
  block: Block
  saved: boolean
  locked: boolean
  rosterOn: boolean
  onFile: (slot: 0 | 1, file: File | undefined) => void
  onClear: (slot: 0 | 1) => void
  onParse: () => void
  onSave: () => void
  onUpdateRows: (rows: DraftRow[]) => void
  flagFor: (name: string) => { status: string; officialName?: string } | null
  fileRef: (slot: 0 | 1) => HTMLInputElement | null
  setFileRef: (slot: 0 | 1, el: HTMLInputElement | null) => void
}) {
  const updateRow = (idx: number, patch: Partial<DraftRow>) =>
    onUpdateRows(block.rows.map((r, i) => (i === idx ? { ...r, ...patch } : r)))
  const removeRow = (idx: number) => onUpdateRows(block.rows.filter((_, i) => i !== idx))

  const unknownCount = block.rows.filter(
    (r) => flagFor(r.teamName)?.status === 'unknown'
  ).length

  return (
    <div className="glass rounded-2xl p-4 sm:p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <p className="flex flex-wrap items-center gap-2.5 text-sm font-black text-zinc-100">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-amber-300/30 bg-amber-400/10 text-xs font-black text-amber-200">
            {block.matchNumber}
          </span>
          Match {block.matchNumber}
          {saved ? (
            <Badge className="border border-emerald-400/30 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/15">
              <Check className="mr-1 h-3 w-3" /> Tersimpan
            </Badge>
          ) : block.rows.length > 0 ? (
            <Badge
              variant="secondary"
              className="border border-amber-300/25 bg-amber-400/10 text-amber-200"
            >
              siap disimpan
            </Badge>
          ) : (
            <Badge
              variant="secondary"
              className="border border-white/10 bg-white/[0.06] text-zinc-400"
            >
              menunggu screenshot
            </Badge>
          )}
          {unknownCount > 0 && (
            <Badge className="gap-1 border border-red-400/30 bg-red-500/15 text-red-300 hover:bg-red-500/15">
              <AlertTriangle className="h-3 w-3" />
              {unknownCount} tim asing
            </Badge>
          )}
        </p>
        {rosterOn ? (
          <span className="flex items-center gap-1 text-[10px] font-semibold text-emerald-300">
            <ShieldCheck className="h-3 w-3" /> validasi daftar tim aktif
          </span>
        ) : (
          <span className="text-[10px] text-zinc-500">
            daftar tim resmi belum diisi admin — tim asing tidak terdeteksi
          </span>
        )}
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        {[0, 1].map((slot) => {
          const s = slot as 0 | 1
          const preview = block.images[s]
          const inputId = `file-m${block.matchNumber}-s${s}`
          return (
            <div key={slot} className="space-y-1.5">
              <Label htmlFor={inputId} className="text-xs text-zinc-300">
                Screenshot {s + 1} {s === 0 && <span className="text-amber-300">*</span>}
              </Label>
              {preview ? (
                <div className="relative overflow-hidden rounded-lg border border-amber-300/50">
                  <img
                    src={preview}
                    alt={`Screenshot ${s + 1}`}
                    className="h-24 w-full object-cover"
                  />
                  <button
                    type="button"
                    onClick={() => onClear(s)}
                    className="absolute right-1 top-1 rounded-full bg-black/70 p-1 text-white hover:bg-red-600"
                    aria-label={`Hapus screenshot ${s + 1}`}
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => fileRef(s)?.click()}
                  className="flex h-24 w-full flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-white/15 bg-black/30 text-zinc-500 transition-colors hover:border-amber-300/50 hover:text-amber-300"
                >
                  <ImagePlus className="h-5 w-5" />
                  <span className="text-xs">Pilih gambar</span>
                </button>
              )}
              <input
                ref={(el) => setFileRef(s, el)}
                id={inputId}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => onFile(s, e.target.files?.[0])}
              />
            </div>
          )
        })}
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        <Button
          onClick={onParse}
          disabled={block.parsing}
          className="btn-gold flex-1 rounded-full border-0 font-black sm:flex-none"
        >
          {block.parsing ? (
            <>
              <RefreshCcw className="mr-2 h-4 w-4 animate-spin" />
              AI sedang membaca...
            </>
          ) : (
            <>
              <Sparkles className="mr-2 h-4 w-4" />
              Proses dengan AI
            </>
          )}
        </Button>
        {block.rows.length > 0 && !saved && (
          <Button
            onClick={onSave}
            disabled={locked}
            className="rounded-full border border-amber-300/40 bg-amber-400/10 font-black text-amber-200 hover:bg-amber-400/20"
          >
            <Save className="mr-2 h-4 w-4" />
            Simpan Match {block.matchNumber}
          </Button>
        )}
      </div>

      {/* Tabel review hasil — bisa diedit langsung */}
      {block.rows.length > 0 && (
        <div className="mt-4">
          <div className="lux-scroll max-h-72 overflow-y-auto rounded-xl border border-white/10 bg-black/20">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-[#0b0d14] text-xs uppercase tracking-wide text-zinc-400">
                <tr>
                  <th className="w-12 px-1.5 py-2 text-center font-semibold sm:w-14 sm:px-2">Rank</th>
                  <th className="px-2 py-2 text-left font-semibold">Nama Tim</th>
                  <th className="w-12 px-1.5 py-2 text-center font-semibold sm:w-16 sm:px-2">Kill</th>
                  <th className="hidden w-14 px-2 py-2 text-center font-semibold sm:table-cell">PP</th>
                  <th className="w-12 px-1.5 py-2 text-center font-semibold text-amber-300 sm:w-16 sm:px-2">TP</th>
                  <th className="w-8 px-1 py-2 sm:w-10 sm:px-2" />
                </tr>
              </thead>
              <tbody>
                {block.rows.map((row, i) => {
                  const rank = Number(row.rank) || 0
                  const kills = Math.max(0, Number(row.kills) || 0)
                  const pp = placementPoint(rank)
                  const f = flagFor(row.teamName)
                  return (
                    <tr
                      key={i}
                      className="border-t border-white/5 [&_input]:h-10 [&_input]:rounded-md [&_input]:border [&_input]:border-white/10 [&_input]:bg-black/40 [&_input]:px-2 [&_input]:text-base [&_input]:text-zinc-100 sm:[&_input]:h-8 sm:[&_input]:text-sm"
                    >
                      <td className="px-1.5 py-1.5 text-center sm:px-2">
                        <input
                          type="number"
                          inputMode="numeric"
                          min={1}
                          value={row.rank}
                          onChange={(e) => updateRow(i, { rank: e.target.value })}
                          className="w-10 text-center sm:w-12"
                          aria-label={`Rank baris ${i + 1} match ${block.matchNumber}`}
                        />
                      </td>
                      <td className="px-2 py-1.5">
                        <input
                          value={row.teamName}
                          onChange={(e) => updateRow(i, { teamName: e.target.value })}
                          className={`w-full min-w-0 ${f?.status === 'unknown' ? 'border-red-400/60' : ''}`}
                          placeholder="Nama tim..."
                          aria-label={`Nama tim baris ${i + 1} match ${block.matchNumber}`}
                        />
                        {f?.status === 'unknown' && (
                          <span className="mt-1 flex items-start gap-1 text-[10px] font-semibold leading-tight text-red-400">
                            <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                            Tidak ada di daftar resmi
                          </span>
                        )}
                        {f?.status === 'similar' && f.officialName && (
                          <button
                            type="button"
                            onClick={() => updateRow(i, { teamName: f.officialName! })}
                            className="mt-1 block text-left text-[10px] font-semibold leading-tight text-amber-300 underline decoration-dotted underline-offset-2"
                          >
                            Mirip &quot;{f.officialName}&quot;? Klik untuk ganti
                          </button>
                        )}
                      </td>
                      <td className="px-1.5 py-1.5 text-center sm:px-2">
                        <input
                          type="number"
                          inputMode="numeric"
                          min={0}
                          value={row.kills}
                          onChange={(e) => updateRow(i, { kills: e.target.value })}
                          className="w-11 text-center sm:w-14"
                          aria-label={`Kill baris ${i + 1} match ${block.matchNumber}`}
                        />
                      </td>
                      <td className="hidden px-2 py-1.5 text-center tabular-nums text-zinc-400 sm:table-cell">
                        {rank > 0 ? pp : '–'}
                      </td>
                      <td className="px-1.5 py-1.5 text-center font-bold tabular-nums text-amber-300 sm:px-2">
                        {pp + kills}
                      </td>
                      <td className="px-1 py-1.5 text-center sm:px-2">
                        <button
                          type="button"
                          onClick={() => removeRow(i)}
                          className="rounded p-1 text-zinc-500 hover:bg-white/5 hover:text-red-400"
                          aria-label={`Hapus baris ${i + 1}`}
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-2 flex items-center gap-1 text-[11px] text-zinc-500">
            <Pencil className="h-3 w-3" />
            Salah baca AI? Edit nama/kill langsung di tabel ini — tidak perlu upload ulang.
          </p>
        </div>
      )}
    </div>
  )
}
