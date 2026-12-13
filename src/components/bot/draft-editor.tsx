'use client'

import { useCallback, useEffect, useState } from 'react'
import { Loader2, Save, Send, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useToast } from '@/hooks/use-toast'

// ============================================================
// Editor draf bot di web (tombol ✏️ Edit di web pada pesan Telegram).
// Wajib login admin; menyimpan lewat POST /api/bot/draft/<id>
// yang klaim draf secara atomik (aman dari tombol bot di tekan
// bersamaan).
// ============================================================

interface DraftRow {
  rank: number
  teamName: string
  kills: number
}

interface DraftInfo {
  id: string
  tournamentName: string
  matchNumber: number | null
  results: DraftRow[]
  status: string
  expired: boolean
  provider?: string
}

export function DraftEditor({ draftId, loggedIn }: { draftId: string; loggedIn: boolean }) {
  const { toast } = useToast()
  const [authed, setAuthed] = useState(loggedIn)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [loggingIn, setLoggingIn] = useState(false)

  const [draft, setDraft] = useState<DraftInfo | null>(null)
  const [rows, setRows] = useState<DraftRow[]>([])
  const [matchNumber, setMatchNumber] = useState('')
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [savedMatch, setSavedMatch] = useState<number | null>(null)
  const [error, setError] = useState('')

  const loadDraft = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const res = await fetch(`/api/bot/draft/${encodeURIComponent(draftId)}`)
      const data = await res.json()
      if (!res.ok) throw new Error(data?.error || 'Gagal memuat draf.')
      setDraft(data)
      setRows((data.results ?? []).map((r: DraftRow) => ({ ...r })))
      setMatchNumber(String(data.matchNumber ?? ''))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal memuat draf.')
    } finally {
      setLoading(false)
    }
  }, [draftId])

  // Muat draf begitu login (atau saat halaman dibuka sambil login).
  // Hooks dipanggil di atas — sebelum early return form login.
  useEffect(() => {
    if (authed) void loadDraft()
  }, [authed, loadDraft])

  if (!authed) {
    const doLogin = async () => {
      if (!email.trim() || !password) {
        toast({ title: 'Email dan sandi wajib diisi.', variant: 'destructive' })
        return
      }
      setLoggingIn(true)
      try {
        const res = await fetch('/api/auth', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password }),
        })
        const data = await res.json()
        if (!res.ok) throw new Error(data?.error || 'Login gagal.')
        setAuthed(true)
      } catch (e) {
        toast({ title: 'Login gagal', description: e instanceof Error ? e.message : 'Coba lagi.', variant: 'destructive' })
      } finally {
        setLoggingIn(false)
      }
    }
    return (
      <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 px-4">
        <h1 className="text-center font-display text-xl font-black uppercase tracking-wide text-amber-200">
          Edit Draf Match
        </h1>
        <p className="text-center text-sm text-zinc-400">
          Halaman ini khusus admin. Masuk dengan email dan sandi admin yang sama dengan website.
        </p>
        <Input
          type="email"
          inputMode="email"
          autoComplete="email"
          placeholder="Email admin"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <Input
          type="password"
          autoComplete="current-password"
          placeholder="Sandi"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void doLogin()
          }}
        />
        <Button onClick={() => void doLogin()} disabled={loggingIn} className="btn-gold rounded-full font-black">
          {loggingIn ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
          Masuk
        </Button>
      </main>
    )
  }

  const updateRow = (idx: number, patch: Partial<DraftRow>) => {
    setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, ...patch } : r)))
  }
  const removeRow = (idx: number) => setRows((prev) => prev.filter((_, i) => i !== idx))

  const save = async () => {
    const num = Number(matchNumber)
    if (!Number.isFinite(num) || num < 1 || num > 50) {
      toast({ title: 'Nomor match harus 1-50.', variant: 'destructive' })
      return
    }
    setSaving(true)
    try {
      const res = await fetch(`/api/bot/draft/${encodeURIComponent(draftId)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          matchNumber: num,
          results: rows.map((r, i) => ({
            rank: i + 1,
            teamName: r.teamName.trim(),
            kills: Math.max(0, Math.round(Number(r.kills) || 0)),
          })),
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data?.error || 'Gagal menyimpan.')
      setSavedMatch(num)
      toast({ title: `Match ${num} tersimpan`, description: 'Klasemen sudah diperbarui.' })
    } catch (e) {
      toast({ title: 'Gagal menyimpan', description: e instanceof Error ? e.message : 'Coba lagi.', variant: 'destructive' })
    } finally {
      setSaving(false)
    }
  }

  return (
    <main className="mx-auto min-h-dvh max-w-md space-y-4 px-4 py-6">
      <h1 className="font-display text-xl font-black uppercase tracking-wide text-amber-200">Edit Draf Match</h1>

      {loading && (
        <p className="flex items-center gap-2 text-sm text-zinc-400">
          <Loader2 className="h-4 w-4 animate-spin" /> Memuat draf...
        </p>
      )}

      {error && (
        <div className="rounded-xl border border-red-400/30 bg-red-500/10 p-3 text-sm text-red-200">
          {error}
          <Button size="sm" variant="outline" onClick={() => void loadDraft()} className="ml-2 rounded-full">
            Coba lagi
          </Button>
        </div>
      )}

      {draft && draft.status === 'TERSIMPAN' && (
        <div className="rounded-xl border border-emerald-400/30 bg-emerald-500/10 p-3 text-sm text-emerald-200">
          Draf ini sudah tersimpan sebelumnya (kemungkinan tombol ✅ Simpan di bot ditekan). Tidak perlu disimpan lagi.
        </div>
      )}

      {draft && draft.status === 'AKTIF' && draft.expired && !savedMatch && (
        <div className="rounded-xl border border-amber-400/30 bg-amber-500/10 p-3 text-sm text-amber-200">
          ⏰ Draf sudah kedaluwarsa (15 menit). Kirim ulang screenshot di bot untuk membuat draf baru.
        </div>
      )}

      {draft && draft.status !== 'TERSIMPAN' && (
        <>
          <p className="text-sm text-zinc-400">
            Seri: <span className="font-bold text-zinc-200">{draft.tournamentName}</span>
            {' · '}dibaca dari bot ({draft.provider === 'telegram' ? 'Telegram' : 'WhatsApp'})
          </p>

          {savedMatch !== null ? (
            <div className="space-y-3 rounded-xl border border-emerald-400/30 bg-emerald-500/10 p-4 text-sm text-emerald-200">
              <p className="flex items-center gap-2 font-bold">
                <Send className="h-4 w-4" /> Match {savedMatch} tersimpan — klasemen sudah diperbarui.
              </p>
              <p className="text-zinc-300">
                Bot tidak perlu menekan ✅ Simpan lagi. Cek klasemen di halaman utama atau tekan tombol 🏆 Klasemen di bot.
              </p>
            </div>
          ) : (
            <>
              <div className="flex items-center gap-2">
                <label htmlFor="matchNumber" className="text-sm text-zinc-300">
                  Nomor match
                </label>
                <Input
                  id="matchNumber"
                  inputMode="numeric"
                  className="w-24"
                  value={matchNumber}
                  onChange={(e) => setMatchNumber(e.target.value.replace(/\D/g, ''))}
                />
              </div>

              <div className="space-y-2">
                {rows.map((row, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <span className="w-6 text-center font-mono text-sm text-amber-200">{idx + 1}</span>
                    <Input
                      className="min-w-0 flex-1"
                      value={row.teamName}
                      onChange={(e) => updateRow(idx, { teamName: e.target.value })}
                      aria-label={`Nama tim baris ${idx + 1}`}
                    />
                    <Input
                      inputMode="numeric"
                      className="w-16 text-center"
                      value={String(row.kills)}
                      onChange={(e) => updateRow(idx, { kills: Number(e.target.value.replace(/\D/g, '') || 0) })}
                      aria-label={`Kill baris ${idx + 1}`}
                    />
                    <Button size="icon" variant="ghost" onClick={() => removeRow(idx)} aria-label={`Hapus baris ${idx + 1}`}>
                      <Trash2 className="h-4 w-4 text-red-300" />
                    </Button>
                  </div>
                ))}
              </div>

              <Button onClick={() => void save()} disabled={saving || rows.length === 0} className="btn-gold w-full rounded-full font-black">
                {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
                Simpan ke Klasemen
              </Button>
              <p className="text-xs leading-relaxed text-zinc-500">
                Peringatan: kalau nomor match sudah terisi, menyimpan di sini akan MENIMPA match lama (nama tim
                harus ada di Daftar Tim Resmi — tim asing ditolak).
              </p>
            </>
          )}
        </>
      )}
    </main>
  )
}
