import type { Metadata } from 'next'
import Link from 'next/link'
import { ArrowRight, History, Trophy } from 'lucide-react'
import { ArchiveShell } from '@/components/tournament/archive-shell'
import { TeamSearch } from '@/components/tournament/team-search'
import { TeamResultCard } from '@/components/tournament/team-history'
import { formatArchiveDate, listArchivedSessions } from '@/lib/archive'
import { normalizeSearch, parsePage, searchTeams } from '@/lib/team-history'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Riwayat Sesi — Klasemen Free Fire', description: 'Arsip hasil akhir sesi turnamen Free Fire.' }

export default async function HistoryPage({ searchParams }: { searchParams: Promise<{ cursor?: string; q?: string; page?: string }> }) {
  const { cursor, q, page: pageValue } = await searchParams
  const query = normalizeSearch(typeof q === 'string' ? q : '')
  const page = parsePage(pageValue)
  const { sessions, nextCursor } = query ? { sessions: [], nextCursor: null } : await listArchivedSessions(typeof cursor === 'string' ? cursor : undefined)
  const result = query ? await searchTeams(query, page) : null
  return (
    <ArchiveShell>
      <div className="flex flex-col gap-3">
        <span className="flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-amber-200"><History className="h-4 w-4" /> Arsip Turnamen</span>
        <h1 className="text-gold font-display text-3xl font-black uppercase sm:text-5xl">Riwayat Sesi</h1>
        <p className="max-w-xl text-sm leading-relaxed text-zinc-300">Hasil akhir sesi yang sudah ditutup, tersimpan sesuai klasemen saat sesi berakhir.</p>
      </div>
      <TeamSearch initialQuery={query} />
      {result ? <section aria-label="Hasil pencarian tim" className="flex flex-col gap-4"><h2 className="font-display text-xl font-bold text-zinc-100">Hasil pencarian tim</h2>{result.teams.length ? result.teams.map((team) => <TeamResultCard key={team.id} team={team} />) : <div className="glass rounded-2xl p-6"><h3 className="font-display text-lg font-bold text-zinc-100">Team tidak ditemukan</h3><p className="mt-2 text-sm text-zinc-400">Periksa ejaan atau coba sebagian nama tim. Hanya tim dengan sesi yang sudah selesai yang ditampilkan.</p></div>}<nav aria-label="Halaman hasil pencarian" className="flex gap-4 text-sm font-bold text-amber-200">{page > 1 && <Link href={`/riwayat?q=${encodeURIComponent(query)}&page=${page - 1}`} className="hover:underline">← Sebelumnya</Link>}{result.hasMore && <Link href={`/riwayat?q=${encodeURIComponent(query)}&page=${page + 1}`} className="hover:underline">Berikutnya →</Link>}</nav></section> : sessions.length === 0 ? (
        <div className="glass flex flex-col items-center gap-3 rounded-2xl border-dashed p-10 text-center">
          <Trophy className="h-8 w-8 text-amber-200" />
          <h2 className="font-display text-lg font-bold text-zinc-100">Belum ada arsip sesi</h2>
          <p className="max-w-md text-sm leading-relaxed text-zinc-400">Sesi akan muncul di sini setelah admin menutupnya.</p>
          {cursor && <Link href="/riwayat" className="text-sm font-bold text-amber-200 hover:underline">Kembali ke arsip terbaru</Link>}
        </div>
      ) : (
        <ul className="grid gap-4 md:grid-cols-2">
          {sessions.map(({ id, name, closedAt, snapshot, podium }) => (
            <li key={id}>
              <Link href={`/sesi/${encodeURIComponent(id)}`} className="glass flex h-full flex-col gap-5 rounded-2xl p-5 transition-colors hover:border-amber-300/40 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-amber-200">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 flex-col gap-2"><span className="text-xs font-bold uppercase tracking-widest text-amber-200">Selesai</span><h2 className="break-words font-display text-xl font-bold text-zinc-100">{snapshot?.tournamentName ?? name}</h2></div>
                  <ArrowRight className="h-5 w-5 shrink-0 text-amber-200" />
                </div>
                <p className="text-sm text-zinc-400">Ditutup {closedAt ? formatArchiveDate(closedAt) : '—'}</p>
                {podium.length ? <ol className="flex flex-col gap-2 border-t border-white/10 pt-4">{podium.map((row) => <li key={row.id} className="flex items-center justify-between gap-3 text-sm"><span className="min-w-0 truncate text-zinc-200"><span className="mr-3 font-bold text-amber-200">#{row.position}</span>{row.teamName}</span><span className="shrink-0 font-bold text-amber-200">{row.totalPoints} TP</span></li>)}</ol> : <p className="text-sm text-zinc-400">Snapshot hasil belum tersedia.</p>}
              </Link>
            </li>
          ))}
        </ul>
      )}
      {nextCursor && <nav aria-label="Halaman arsip"><Link href={`/riwayat?cursor=${encodeURIComponent(nextCursor)}`} className="inline-flex items-center gap-2 rounded-full border border-amber-300/30 px-5 py-3 text-sm font-bold text-amber-200 hover:bg-white/10">Sesi lebih lama <ArrowRight className="h-4 w-4" /></Link></nav>}
    </ArchiveShell>
  )
}
