import { ArrowLeft, UserRound } from 'lucide-react'
import Link from 'next/link'
import type { Metadata } from 'next'
import { SlotCatalog } from '@/components/tournament/slot-catalog'
import { SiteFooter } from '@/components/tournament/site-footer'

export const metadata: Metadata = {
  title: 'Daftar Slot — Booyah Royale',
  description: 'Katalog jadwal slot turnamen Free Fire: harga, sisa slot, dan pendaftaran langsung via website.',
}

/** Halaman /daftar — katalog slot yang bisa dibagikan sebagai tautan sendiri */
export default function DaftarPage() {
  return (
    <div className="relative flex min-h-screen flex-col bg-[#08090f] text-zinc-100">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(60%_40%_at_50%_0%,rgba(240,199,94,0.08),transparent)]" aria-hidden />
      <header className="relative z-10 border-b border-white/10 bg-black/30 backdrop-blur-md">
        <div className="mx-auto flex w-full max-w-6xl items-center gap-4 px-4 py-4 sm:px-6">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-sm font-bold text-zinc-300 transition-colors hover:text-amber-200"
          >
            <ArrowLeft className="h-4 w-4" /> Beranda
          </Link>
          <p className="text-gold font-display text-lg font-black uppercase tracking-wider">Booyah Royale</p>
          <Link href="/akun" className="ml-auto inline-flex items-center gap-2 rounded-full border border-amber-300/40 px-3 py-2 text-xs font-bold text-amber-100 transition-colors hover:bg-amber-300/10 sm:px-4 sm:text-sm">
            <UserRound className="h-4 w-4" /> Masuk / Daftar
          </Link>
        </div>
      </header>
      <main className="relative z-10 mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6">
        <SlotCatalog />
      </main>
      <SiteFooter />
    </div>
  )
}
