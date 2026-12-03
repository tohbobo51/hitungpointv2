import Link from 'next/link'
import { ArrowLeft, Shield } from 'lucide-react'

export function ArchiveShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="bg-app dark relative min-h-screen text-zinc-100">
      <div aria-hidden className="pointer-events-none fixed inset-0">
        <img src="/bg-page.jpg" alt="" className="bg-page-img h-full w-full object-cover opacity-45" />
        <div className="page-bg-overlay absolute inset-0" />
      </div>
      <header className="relative border-b border-white/10">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-5 sm:px-6">
          <Link href="/" className="flex items-center gap-2 text-sm font-bold text-amber-200 hover:underline"><ArrowLeft className="h-4 w-4" /> Daftar sesi</Link>
          <span className="flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-zinc-400"><Shield className="h-4 w-4" /> Sistem Skoring Resmi</span>
        </div>
      </header>
      <main className="relative mx-auto flex w-full max-w-6xl flex-col gap-8 px-4 py-10 sm:px-6">{children}</main>
    </div>
  )
}
