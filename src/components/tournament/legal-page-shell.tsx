import type { ReactNode } from 'react'
import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import { SiteFooter } from '@/components/tournament/site-footer'

const HELP_LINKS = [
  { href: '/faq', label: 'FAQ' },
  { href: '/refund', label: 'Kebijakan refund' },
  { href: '/syarat-ketentuan', label: 'Syarat & ketentuan' },
  { href: '/kontak', label: 'Kontak' },
]

export function LegalPageShell({
  title,
  description,
  currentPath,
  updatedAt = 'Diperbarui 14 Desember 2026',
  children,
}: {
  title: string
  description: string
  currentPath: string
  updatedAt?: string | null
  children: ReactNode
}) {
  return (
    <div className="relative flex min-h-screen flex-col bg-[#08090f] text-zinc-100">
      <div
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(60%_40%_at_50%_0%,rgba(240,199,94,0.08),transparent)]"
        aria-hidden
      />
      <header className="relative z-10 border-b border-white/10 bg-black/30 backdrop-blur-md">
        <div className="mx-auto flex w-full max-w-5xl items-center gap-4 px-4 py-4 sm:px-6">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-sm font-bold text-zinc-300 transition-colors hover:text-amber-200"
          >
            <ArrowLeft className="h-4 w-4" /> Beranda
          </Link>
          <p className="text-gold font-display text-lg font-black uppercase tracking-wider">Booyah Royale</p>
        </div>
      </header>
      <main className="relative z-10 mx-auto w-full max-w-5xl flex-1 px-4 py-8 sm:px-6 sm:py-12">
        <div className="mx-auto max-w-3xl">
          <nav aria-label="Halaman bantuan dan kebijakan" className="mb-8 flex flex-wrap gap-2">
            {HELP_LINKS.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                aria-current={link.href === currentPath ? 'page' : undefined}
                className={`rounded-full border px-3 py-1.5 text-xs font-bold transition-colors ${
                  link.href === currentPath
                    ? 'border-amber-300/40 bg-amber-300/10 text-amber-200'
                    : 'border-white/10 text-zinc-400 hover:border-amber-300/30 hover:text-amber-200'
                }`}
              >
                {link.label}
              </Link>
            ))}
          </nav>
          <article className="glass rounded-2xl p-5 sm:p-8">
            <p className="mb-2 text-xs font-bold uppercase tracking-[0.25em] text-amber-200/70">Booyah Royale · Hitung Point</p>
            <h1 className="text-gold font-display text-3xl font-black uppercase sm:text-4xl">{title}</h1>
            <p className="mt-3 text-sm leading-relaxed text-zinc-400">{description}</p>
            <div className="mt-7 border-t border-white/10 pt-6">{children}</div>
          </article>
          {updatedAt && <p className="mt-5 text-center text-xs text-zinc-500">{updatedAt}</p>}
        </div>
      </main>
      <SiteFooter />
    </div>
  )
}
