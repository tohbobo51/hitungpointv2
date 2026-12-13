'use client'

import Link from 'next/link'
import { ArchiveShell } from '@/components/tournament/archive-shell'

export default function TeamError({ reset }: { reset: () => void }) {
  return <ArchiveShell><div className="glass flex flex-col items-start gap-4 rounded-2xl p-6"><h1 className="font-display text-xl font-bold text-zinc-100">Riwayat tim belum dapat dimuat</h1><p className="text-sm leading-relaxed text-zinc-300">Terjadi gangguan saat mengambil data. Silakan coba lagi.</p><button onClick={reset} className="rounded-full border border-amber-300/30 px-4 py-2 text-sm font-bold text-amber-200">Coba lagi</button><Link href="/riwayat" className="text-sm text-zinc-300 underline">Kembali ke riwayat</Link></div></ArchiveShell>
}
