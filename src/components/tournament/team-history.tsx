import Link from 'next/link'
import { formatArchiveDate } from '@/lib/archive'
import type { TeamHistoryRow, TeamSummary } from '@/lib/team-history'

export function TeamStats({ team }: { team: TeamSummary }) {
  const stats = [
    ['Sesi', team.sessions], ['Juara', team.championships], ['3 Besar', team.topThree],
    ['Peringkat terbaik', team.bestPosition ? `#${team.bestPosition}` : '—'], ['Total PP', team.placementPoints], ['Total kill', team.kills],
  ]
  return <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">{stats.map(([label, value]) => <div key={label} className="rounded-xl border border-white/10 bg-black/20 p-3"><dt className="text-xs text-zinc-400">{label}</dt><dd className="mt-1 font-display text-lg font-bold text-amber-200">{value}</dd></div>)}</dl>
}

export function TeamHistoryTable({ history }: { history: TeamHistoryRow[] }) {
  if (!history.length) return <p className="text-sm text-zinc-400">Belum ada hasil sesi selesai untuk tim ini.</p>
  return <div className="lux-scroll overflow-x-auto"><table className="w-full min-w-[600px] text-left text-sm"><caption className="sr-only">Riwayat hasil akhir tim per sesi</caption><thead><tr className="text-zinc-400"><th scope="col" className="py-3 pr-4">Sesi dan waktu</th><th scope="col" className="px-3">Peringkat</th><th scope="col" className="px-3">TP</th><th scope="col" className="px-3">PP</th><th scope="col" className="px-3">Kill</th></tr></thead><tbody>{history.map((row) => <tr key={row.tournamentId} className="border-t border-white/10"><td className="py-3 pr-4"><Link href={`/sesi/${encodeURIComponent(row.tournamentId)}`} className="font-bold text-amber-200 hover:underline">{row.tournamentName}</Link><span className="block text-xs text-zinc-400">{row.startedAt ? `Dimulai ${formatArchiveDate(row.startedAt)}` : `Dibuat ${formatArchiveDate(row.createdAt)} · Waktu mulai tidak tercatat`}</span></td><td className="px-3 text-zinc-200">#{row.position}</td><td className="px-3 font-bold text-zinc-100">{row.totalPoints}</td><td className="px-3 text-zinc-200">{row.placementPoints}</td><td className="px-3 text-zinc-200">{row.kills}</td></tr>)}</tbody></table></div>
}

export function TeamResultCard({ team }: { team: TeamSummary & { history: TeamHistoryRow[] } }) {
  return <article className="glass flex flex-col gap-5 rounded-2xl p-5"><div className="flex flex-wrap items-start justify-between gap-3"><div className="flex flex-col gap-1"><span className="text-xs font-bold uppercase tracking-widest text-amber-200">Hasil tim</span><h2 className="break-words font-display text-xl font-bold text-zinc-100">{team.name}</h2></div><Link href={`/tim/${encodeURIComponent(team.id)}`} className="text-sm font-bold text-amber-200 hover:underline">Lihat profil tim →</Link></div><TeamStats team={team} /><div className="flex flex-col gap-2"><h3 className="font-display text-base font-bold text-zinc-100">Riwayat sesi terbaru</h3><TeamHistoryTable history={team.history} />{team.sessions > team.history.length && <Link href={`/tim/${encodeURIComponent(team.id)}`} className="text-sm font-bold text-amber-200 hover:underline">Lihat semua {team.sessions} sesi</Link>}</div></article>
}
