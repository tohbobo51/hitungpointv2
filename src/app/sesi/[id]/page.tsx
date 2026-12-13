import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { ChevronDown, History, Trophy } from 'lucide-react'
import { ArchiveShell } from '@/components/tournament/archive-shell'
import { Podium } from '@/components/tournament/podium'
import { StandingsTable } from '@/components/tournament/standings-table'
import { formatArchiveDate, getArchivedSession } from '@/lib/archive'

export const dynamic = 'force-dynamic'

export default async function SessionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const data = await getArchivedSession(id)
  if (!data) notFound()
  if (data.session.status !== 'SELESAI') redirect(`/?sesi=${encodeURIComponent(id)}`)
  const { session, snapshot, standings, matches } = data
  return (
    <ArchiveShell>
      <Link href="/riwayat" className="text-sm font-bold text-amber-200 hover:underline">← Kembali ke riwayat</Link>
      <div className="flex flex-col gap-3">
        <span className="text-xs font-bold uppercase tracking-widest text-amber-200">Hasil akhir · Sesi selesai</span>
        <h1 className="text-gold font-display text-3xl font-black uppercase sm:text-5xl">{snapshot?.tournamentName ?? session.name}</h1>
        <p className="text-sm leading-relaxed text-zinc-300">{session.startedAt ? `Dimulai ${formatArchiveDate(session.startedAt)}` : `Dibuat ${formatArchiveDate(session.createdAt)} · Waktu mulai tidak tercatat`}</p>
        {session.closedAt && <p className="text-sm text-zinc-400">Ditutup {formatArchiveDate(session.closedAt)} · {matches.length} match</p>}
      </div>
      {!snapshot ? <p className="glass rounded-2xl p-6 text-sm text-zinc-300">Snapshot hasil sesi ini belum tersedia.</p> : <>
        <section className="flex flex-col gap-5" aria-label="Podium hasil akhir"><h2 className="flex items-center gap-2 font-display text-xl font-bold text-amber-200"><Trophy className="h-5 w-5" /> 3 Besar Final</h2><Podium top3={standings.slice(0, 3)} /></section>
        <section className="flex flex-col gap-4" aria-label="Klasemen akhir"><h2 className="font-display text-xl font-bold text-amber-200">Klasemen Akhir</h2><StandingsTable standings={standings} /><p className="text-sm leading-relaxed text-zinc-400">PP = Placement Point · K = Total Kill · TP = Total Poin. Hasil tersimpan saat sesi ditutup.</p></section>
        <section className="flex flex-col gap-4" aria-label="Riwayat match"><h2 className="flex items-center gap-2 font-display text-xl font-bold text-amber-200"><History className="h-5 w-5" /> Riwayat Match</h2><div className="flex flex-col gap-3">{matches.map((match) => <details key={match.id} className="glass group rounded-2xl"><summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-5 py-4 text-sm font-bold text-zinc-100 [&::-webkit-details-marker]:hidden"><span>Match {match.matchNumber} <span className="font-normal text-zinc-400">· {match.results.length} tim · {match.results.reduce((sum, result) => sum + result.kills, 0)} kill</span></span><ChevronDown className="h-4 w-4 shrink-0 text-zinc-400 transition-transform group-open:rotate-180" /></summary><div className="lux-scroll overflow-x-auto border-t border-white/10 px-4 pb-3"><table className="w-full min-w-80 text-sm"><caption className="sr-only">Hasil match {match.matchNumber}</caption><thead><tr className="text-left text-zinc-400"><th scope="col" className="py-2">Pos</th><th scope="col">Tim</th><th scope="col">PP</th><th scope="col">K</th><th scope="col">TP</th></tr></thead><tbody>{match.results.map((result) => <tr key={result.id ?? `${result.rank}-${result.teamName}`} className="border-t border-white/10"><td className="py-2 text-zinc-400">{result.rank}</td><td className="pr-3 text-zinc-200">{result.teamName}</td><td className="text-zinc-300">{result.placementPoint}</td><td className="text-zinc-300">{result.kills}</td><td className="font-bold text-amber-200">{result.totalPoint}</td></tr>)}</tbody></table></div></details>)}</div></section>
      </>}
    </ArchiveShell>
  )
}
