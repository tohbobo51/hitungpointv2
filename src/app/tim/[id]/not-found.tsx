import Link from 'next/link'
import { ArchiveShell } from '@/components/tournament/archive-shell'

export default function TeamNotFound() {
  return <ArchiveShell><div className="glass flex flex-col items-start gap-4 rounded-2xl p-6"><h1 className="font-display text-xl font-bold text-zinc-100">Tim tidak ditemukan</h1><p className="text-sm leading-relaxed text-zinc-300">Tautan tim tidak tersedia. Cari nama tim di halaman riwayat.</p><Link href="/riwayat" className="text-sm font-bold text-amber-200 hover:underline">Kembali ke riwayat</Link></div></ArchiveShell>
}
