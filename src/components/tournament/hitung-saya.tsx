'use client'

// Hitung Point untuk pengguna biasa: data hanya disimpan di browser ini.
// Hanya boleh ada satu hitungan; hapus dulu sebelum membuat yang baru.
import { useMemo, useState } from 'react'
import { Calculator, ImagePlus, Loader2, Pencil, Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { StandingsTable } from '@/components/tournament/standings-table'
import { compressToDataUrl } from '@/lib/compress-image'
import { calculateResult, computeStandings, type RawTeamResult } from '@/lib/tournament'

const STORAGE_KEY = 'ff-hitung-lokal-v1'
const MAX_MATCHES = 10
const TEAM_SLOTS = 12

interface LocalMatch {
  matchNumber: number
  results: RawTeamResult[]
}

interface LocalSession {
  name: string
  matches: LocalMatch[]
}

interface Row {
  teamName: string
  kills: string
}

const emptyRows = (): Row[] =>
  Array.from({ length: TEAM_SLOTS }, () => ({ teamName: '', kills: '' }))

function loadSession(): LocalSession | null {
  try {
    const data = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')
    return data && typeof data.name === 'string' && Array.isArray(data.matches) ? data : null
  } catch {
    return null
  }
}

export function LocalScorer() {
  const [session, setSession] = useState<LocalSession | null>(loadSession)
  const [name, setName] = useState('')
  const [editing, setEditing] = useState<number | null>(null)
  const [rows, setRows] = useState<Row[]>(emptyRows)
  const [reading, setReading] = useState(false)
  const [message, setMessage] = useState('')

  const standings = useMemo(
    () =>
      computeStandings(
        (session?.matches ?? []).map((m) => ({
          id: m.matchNumber,
          matchNumber: m.matchNumber,
          createdAt: '',
          results: m.results.map(calculateResult),
        }))
      ),
    [session]
  )

  const save = (next: LocalSession) => {
    setSession(next)
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
    } catch {
      setMessage('Browser menolak penyimpanan. Hitungan akan hilang jika halaman ditutup.')
    }
  }

  const closeForm = () => {
    setEditing(null)
    setRows(emptyRows())
  }

  const remove = () => {
    try {
      localStorage.removeItem(STORAGE_KEY)
    } catch {
      // penyimpanan tidak tersedia; cukup kosongkan tampilan
    }
    setSession(null)
    setName('')
    setMessage('')
    closeForm()
  }

  const openForm = (matchNumber: number) => {
    const next = emptyRows()
    for (const r of session?.matches.find((m) => m.matchNumber === matchNumber)?.results ?? []) {
      next[r.rank - 1] = { teamName: r.teamName, kills: String(r.kills) }
    }
    setRows(next)
    setMessage('')
    setEditing(matchNumber)
  }

  const updateRow = (index: number, patch: Partial<Row>) =>
    setRows((prev) => prev.map((r, i) => (i === index ? { ...r, ...patch } : r)))

  const readScreenshots = async (files: FileList | null) => {
    if (!files || files.length === 0) return
    if (files.length > 2) {
      setMessage('Pilih maksimal 2 screenshot.')
      return
    }
    setReading(true)
    setMessage('')
    try {
      const images = await Promise.all(Array.from(files).map(compressToDataUrl))
      const roster = standings.map((s) => s.teamName)
      const res = await fetch('/api/parse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ images, roster }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error ?? 'Screenshot gagal dibaca.')
      const next = emptyRows()
      for (const r of data.results ?? []) {
        if (r.rank >= 1 && r.rank <= TEAM_SLOTS) {
          next[r.rank - 1] = { teamName: String(r.teamName), kills: String(r.kills) }
        }
      }
      setRows(next)
      setMessage('Screenshot terbaca. Periksa nama tim dan kill, lalu simpan.')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Screenshot gagal dibaca.')
    } finally {
      setReading(false)
    }
  }

  const saveMatch = () => {
    if (!session || editing === null) return
    const results: RawTeamResult[] = rows.flatMap((r, i) => {
      const teamName = r.teamName.trim().replace(/\s+/g, ' ')
      const kills = Math.min(99, Math.max(0, Math.round(Number(r.kills) || 0)))
      return teamName ? [{ rank: i + 1, teamName, kills }] : []
    })
    if (results.length === 0) {
      setMessage('Isi minimal satu nama tim.')
      return
    }
    if (new Set(results.map((r) => r.teamName.toLowerCase())).size !== results.length) {
      setMessage('Ada nama tim yang sama dalam satu match.')
      return
    }
    const matches = [
      ...session.matches.filter((m) => m.matchNumber !== editing),
      { matchNumber: editing, results },
    ].sort((a, b) => a.matchNumber - b.matchNumber)
    setMessage('')
    save({ ...session, matches })
    closeForm()
  }

  const nextNumber = Array.from({ length: MAX_MATCHES }, (_, i) => i + 1).find(
    (n) => !session?.matches.some((m) => m.matchNumber === n)
  )

  const notice = message && (
    <p role="status" className="text-sm text-amber-200">
      {message}
    </p>
  )

  if (!session) {
    return (
      <form
        className="glass mx-auto max-w-md space-y-4 rounded-2xl p-6"
        onSubmit={(e) => {
          e.preventDefault()
          if (name.trim()) save({ name: name.trim(), matches: [] })
        }}
      >
        <h2 className="flex items-center gap-2 font-display text-lg font-black uppercase text-amber-200">
          <Calculator className="h-5 w-5" /> Hitung Point Saya
        </h2>
        <p className="text-sm text-zinc-400">
          Hanya tersimpan di HP atau browser ini, jadi cuma kamu yang bisa melihatnya. Satu hitungan
          dalam satu waktu: untuk membuat yang baru, hapus dulu yang lama.
        </p>
        <Input
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={60}
          required
          placeholder="Nama hitungan, mis. Jam 18.00 C1"
          aria-label="Nama hitungan"
        />
        <Button type="submit" className="btn-gold w-full rounded-full font-bold">
          Mulai Hitung
        </Button>
      </form>
    )
  }

  return (
    <div className="space-y-6">
      <div className="glass flex flex-wrap items-center justify-between gap-3 rounded-2xl p-5">
        <div>
          <h2 className="break-words font-display text-lg font-black uppercase text-zinc-100">
            {session.name}
          </h2>
          <p className="text-xs text-zinc-400">
            {session.matches.length} match · hanya tersimpan di perangkat ini
          </p>
        </div>
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button variant="destructive" size="sm" className="rounded-full">
              <Trash2 className="mr-1.5 h-4 w-4" /> Hapus Hitungan
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Hapus hitungan ini?</AlertDialogTitle>
              <AlertDialogDescription>
                Semua match di &quot;{session.name}&quot; akan hilang dan tidak bisa dikembalikan.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Batal</AlertDialogCancel>
              <AlertDialogAction onClick={remove}>Ya, hapus</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>

      <div className="flex flex-wrap gap-2">
        {session.matches.map((m) => (
          <Button
            key={m.matchNumber}
            variant="outline"
            size="sm"
            onClick={() => openForm(m.matchNumber)}
            className="rounded-full border-white/15 bg-white/[0.03] text-zinc-300"
          >
            <Pencil className="mr-1.5 h-3.5 w-3.5" /> Match {m.matchNumber}
          </Button>
        ))}
        {nextNumber !== undefined && (
          <Button
            size="sm"
            onClick={() => openForm(nextNumber)}
            className="btn-gold rounded-full font-bold"
          >
            <Plus className="mr-1.5 h-4 w-4" /> Tambah Match {nextNumber}
          </Button>
        )}
      </div>

      {editing === null ? (
        notice
      ) : (
        <div className="glass space-y-4 rounded-2xl p-4">
          <h3 className="font-display font-black uppercase text-amber-200">Match {editing}</h3>
          <label className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-white/20 p-4 text-center text-sm text-zinc-300">
            {reading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <ImagePlus className="h-4 w-4" />
            )}
            {reading ? 'Membaca screenshot…' : 'Isi otomatis dari screenshot (maks. 2 gambar)'}
            <input
              type="file"
              accept="image/*"
              multiple
              className="sr-only"
              disabled={reading}
              onChange={(e) => {
                readScreenshots(e.target.files)
                e.target.value = ''
              }}
            />
          </label>
          <p className="text-xs text-zinc-500">
            Atau isi manual. Nomor di kiri adalah placement; baris kosong dilewati.
          </p>
          <datalist id="tim-lokal">
            {standings.map((s) => (
              <option key={s.teamName} value={s.teamName} />
            ))}
          </datalist>
          <ol className="space-y-2">
            {rows.map((row, i) => (
              <li key={i} className="flex items-center gap-2">
                <span className="w-6 shrink-0 text-right text-sm font-black text-zinc-400">
                  {i + 1}
                </span>
                <Input
                  list="tim-lokal"
                  value={row.teamName}
                  onChange={(e) => updateRow(i, { teamName: e.target.value })}
                  maxLength={40}
                  placeholder="Nama tim"
                  aria-label={`Nama tim placement ${i + 1}`}
                  className="min-w-0 flex-1"
                />
                <Input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={99}
                  value={row.kills}
                  onChange={(e) => updateRow(i, { kills: e.target.value })}
                  placeholder="Kill"
                  aria-label={`Kill placement ${i + 1}`}
                  className="w-20 shrink-0"
                />
              </li>
            ))}
          </ol>
          {notice}
          <div className="flex flex-wrap gap-2">
            <Button
              onClick={saveMatch}
              disabled={reading}
              className="btn-gold rounded-full font-bold"
            >
              Simpan Match
            </Button>
            <Button variant="outline" disabled={reading} onClick={closeForm} className="rounded-full">
              Batal
            </Button>
            {session.matches.some((m) => m.matchNumber === editing) && (
              <Button
                variant="ghost"
                disabled={reading}
                className="rounded-full text-red-400"
                onClick={() => {
                  save({
                    ...session,
                    matches: session.matches.filter((m) => m.matchNumber !== editing),
                  })
                  closeForm()
                }}
              >
                Hapus Match Ini
              </Button>
            )}
          </div>
        </div>
      )}

      {standings.length > 0 && <StandingsTable standings={standings} />}
    </div>
  )
}
