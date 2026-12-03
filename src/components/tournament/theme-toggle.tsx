'use client'

import { useEffect, useState } from 'react'
import { Moon, Sun } from 'lucide-react'
import { Button } from '@/components/ui/button'

/**
 * Pengalih mode gelap / terang. Pilihan disimpan di localStorage
 * dan diterapkan sebagai class .theme-light pada <html>.
 */
export function ThemeToggle({ className }: { className?: string }) {
  const [light, setLight] = useState(false)
  const [ready, setReady] = useState(false)

  useEffect(() => {
    // Baca preferensi tema via callback (bukan sinkron di body effect)
    const t = setTimeout(() => {
      try {
        setLight(localStorage.getItem('ff_theme') === 'light')
      } catch {
        // ignore
      }
      setReady(true)
    }, 0)
    return () => clearTimeout(t)
  }, [])

  useEffect(() => {
    if (!ready) return
    document.documentElement.classList.toggle('theme-light', light)
    try {
      localStorage.setItem('ff_theme', light ? 'light' : 'dark')
    } catch {
      // ignore
    }
  }, [light, ready])

  return (
    <Button
      variant="outline"
      size="icon"
      onClick={() => setLight((v) => !v)}
      aria-label={light ? 'Aktifkan mode gelap' : 'Aktifkan mode terang'}
      title={light ? 'Mode gelap' : 'Mode terang'}
      className="rounded-full border-white/15 bg-black/40 text-amber-200 hover:bg-white/10 hover:text-amber-100"
    >
      {light ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
    </Button>
  )
}
