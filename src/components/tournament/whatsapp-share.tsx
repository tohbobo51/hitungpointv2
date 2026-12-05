'use client'

import { useMemo, useState } from 'react'
import { Check, Copy, MessageCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/textarea'
import { useToast } from '@/hooks/use-toast'
import type { StandingRow } from '@/lib/tournament'

// ============================================================
// Bagikan ke WhatsApp — susun teks juara 1-3, total poin, dan
// link sesi (?sesi=<id> sudah didukung halaman klasemen), lalu
// salin atau kirim langsung lewat wa.me. Teks bisa diedit
// sebelum dikirim.
// ============================================================

interface ShareProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  tournamentId: string
  tournamentName: string
  standings: StandingRow[]
  totalMatches: number
}

/** Teks rekap juara 1-3 + total poin + link sesi (format WhatsApp) */
export function buildShareText(
  tournamentName: string,
  standings: StandingRow[],
  totalMatches: number,
  sessionUrl: string
): string {
  const medals = ['🥇', '🥈', '🥉']
  const lines: string[] = [`🏆 *${tournamentName.toUpperCase()}* — Rekap Hasil`, '']
  standings.slice(0, 3).forEach((row, i) => {
    lines.push(
      `${medals[i]} Juara ${i + 1}: *${row.teamName}* — ${row.totalPoints} poin (TK ${row.kills})`
    )
  })
  lines.push('')
  lines.push(`Total dihitung dari ${totalMatches} match (PP/K/TP).`)
  if (sessionUrl) lines.push(`Rekap lengkap: ${sessionUrl}`)
  return lines.join('\n')
}

export function WhatsAppShareDialog({
  open,
  onOpenChange,
  tournamentId,
  tournamentName,
  standings,
  totalMatches,
}: ShareProps) {
  const { toast } = useToast()

  // Link sesi: halaman klasemen sudah mendukung ?sesi=<id>
  const sessionUrl = useMemo(() => {
    if (!tournamentId || typeof window === 'undefined') return ''
    return new URL(`/?sesi=${encodeURIComponent(tournamentId)}`, window.location.origin).toString()
  }, [tournamentId])

  // Teks terbaru mengikuti standings terkini
  const generated = useMemo(
    () => buildShareText(tournamentName || 'Turnamen', standings, totalMatches, sessionUrl),
    [tournamentName, standings, totalMatches, sessionUrl]
  )

  // Pola resmi React "reset state saat props berubah": begitu dialog dibuka,
  // draft dikembalikan ke teks hasil generate terbaru (bebas set-state-in-effect).
  const [prevOpen, setPrevOpen] = useState(false)
  const [draft, setDraft] = useState(generated)
  const [copied, setCopied] = useState(false)
  if (open !== prevOpen) {
    setPrevOpen(open)
    if (open) {
      setDraft(generated)
      setCopied(false)
    }
  }

  const copyText = async () => {
    try {
      await navigator.clipboard.writeText(draft)
      setCopied(true)
      toast({ title: 'Teks disalin', description: 'Tempel di chat grup WhatsApp kamu.' })
    } catch {
      toast({
        title: 'Gagal menyalin',
        description: 'Salin manual dari kotak teks.',
        variant: 'destructive',
      })
    }
  }

  const openWhatsApp = () => {
    window.open(`https://wa.me/?text=${encodeURIComponent(draft)}`, '_blank', 'noopener')
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto border-white/10 bg-[#0b0d13]/95 backdrop-blur-xl sm:max-w-[520px]">
        <DialogHeader>
          <DialogTitle className="font-display uppercase tracking-wide text-amber-200">
            Bagikan ke WhatsApp
          </DialogTitle>
          <DialogDescription className="text-zinc-400">
            Teks juara 1–3, total poin, dan link sesi sudah disiapkan — edit bila perlu, lalu kirim
            ke grup.
          </DialogDescription>
        </DialogHeader>
        <Textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          rows={9}
          className="resize-none border-white/10 bg-black/40 font-mono text-sm text-zinc-100"
          aria-label="Teks rekap untuk WhatsApp"
        />
        <DialogFooter className="gap-2 sm:flex-row">
          <Button variant="outline" onClick={copyText} className="rounded-full font-bold">
            {copied ? <Check className="mr-1.5 h-4 w-4" /> : <Copy className="mr-1.5 h-4 w-4" />}
            {copied ? 'Tersalin' : 'Salin Teks'}
          </Button>
          <Button
            onClick={openWhatsApp}
            className="btn-gold rounded-full border-0 font-black"
          >
            <MessageCircle className="mr-1.5 h-4 w-4" />
            Kirim ke WhatsApp
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
