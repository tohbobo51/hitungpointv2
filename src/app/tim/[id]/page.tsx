import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ArchiveShell } from '@/components/tournament/archive-shell'
import { TeamHistoryTable, TeamStats } from '@/components/tournament/team-history'
import { getTeamProfile, parsePage } from '@/lib/team-history'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Riwayat Tim — Klasemen Free Fire', description: 'Ringkasan dan riwayat hasil akhir tim Free Fire.' }

export default async function TeamPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ page?: string }> }) {
  const { id } = await params
  const page = parsePage((await searchParams).page)
  const team = await getTeamProfile(id, page)
  if (!team) notFound()
  const base = `/tim/${encodeURIComponent(team.id)}`
  return <ArchiveShell><Link href="/riwayat" className="text-sm font-bold text-amber-200 hover:underline">← Kembali ke riwayat</Link><div className="flex flex-col gap-3"><span className="text-xs font-bold uppercase tracking-widest text-amber-200">Profil tim</span><h1 className="text-gold break-words font-display text-3xl font-black uppercase sm:text-5xl">{team.name}</h1><p className="text-sm leading-relaxed text-zinc-300">Statistik dari hasil akhir sesi yang telah ditutup.</p></div><section className="flex flex-col gap-4" aria-label="Ringkasan tim"><h2 className="font-display text-xl font-bold text-zinc-100">Ringkasan</h2><TeamStats team={team} /></section><section className="glass flex flex-col gap-4 rounded-2xl p-5"><h2 className="font-display text-xl font-bold text-zinc-100">Riwayat sesi</h2><TeamHistoryTable history={team.history} /><nav aria-label="Halaman riwayat tim" className="flex flex-wrap gap-4 text-sm font-bold text-amber-200">{page > 1 && <Link href={`${base}?page=${page - 1}`} className="hover:underline">← Sebelumnya</Link>}{team.hasMore && <Link href={`${base}?page=${page + 1}`} className="hover:underline">Berikutnya →</Link>}</nav></section></ArchiveShell>
}
