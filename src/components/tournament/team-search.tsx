'use client'

import { useEffect, useRef, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Search } from 'lucide-react'

export function TeamSearch({ initialQuery }: { initialQuery: string }) {
  const router = useRouter()
  const [query, setQuery] = useState(initialQuery)
  const [pending, startTransition] = useTransition()
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])

  function navigate(value: string) {
    const params = new URLSearchParams()
    if (value.trim()) params.set('q', value.trim())
    startTransition(() => router.replace(`/riwayat${params.size ? `?${params}` : ''}`, { scroll: false }))
  }

  return (
    <form action="/riwayat" role="search" onSubmit={(event) => { event.preventDefault(); if (timer.current) clearTimeout(timer.current); navigate(query) }} className="glass flex flex-col gap-3 rounded-2xl p-5">
      <label htmlFor="team-search" className="font-display text-base font-bold text-zinc-100">Cari riwayat tim</label>
      <div className="flex items-center gap-3 rounded-xl border border-white/20 bg-black/20 px-4 focus-within:border-amber-200">
        <Search aria-hidden="true" className="h-5 w-5 shrink-0 text-amber-200" />
        <input id="team-search" name="q" type="search" maxLength={100} value={query} onChange={(event) => { const value = event.target.value; setQuery(value); if (timer.current) clearTimeout(timer.current); timer.current = setTimeout(() => navigate(value), 300) }} placeholder="Ketik nama tim..." className="min-w-0 flex-1 bg-transparent py-3 text-sm text-zinc-100 outline-none placeholder:text-zinc-400" />
        <button type="submit" className="text-sm font-bold text-amber-200 hover:underline">Cari</button>
      </div>
      <p aria-live="polite" className="text-sm text-zinc-400">{pending ? 'Mencari tim...' : 'Cari dengan sebagian nama tim.'}</p>
    </form>
  )
}
