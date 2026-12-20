'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { NeonBackdrop } from '@/components/neon-backdrop'

type Row = {
  id: string; username: string; email: string; role: 'OWNER' | 'ADMIN' | 'SCORING' | 'USER'
  emailVerified: boolean; bannedAt: string | null; banReason: string | null
  displayName: string | null; teamName: string | null; whatsapp: string | null; whatsappVerifiedAt?: string | null; createdAt: string
}

const ROLE_BADGE: Record<Row['role'], string> = {
  OWNER: 'border-amber-300/60 text-amber-200',
  ADMIN: 'border-rose-400/60 text-rose-200',
  SCORING: 'border-sky-300/60 text-sky-200',
  USER: 'border-white/20 text-zinc-300',
}

export default function OwnerPage() {
  const [allowed, setAllowed] = useState<boolean | null>(null)
  const [meId, setMeId] = useState('')
  const [q, setQ] = useState('')
  const [rows, setRows] = useState<Row[]>([])
  const [loading, setLoading] = useState(false)
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null)

  useEffect(() => {
    fetch('/api/member/me', { cache: 'no-store' }).then(r => r.json()).then(d => {
      if (!d.user) window.location.replace('/akun?next=/owner')
      else { setAllowed(d.user.role === 'OWNER'); setMeId(d.user.id) }
    }).catch(() => setAllowed(false))
  }, [])

  const load = useCallback(async (query: string) => {
    setLoading(true)
    try {
      const r = await fetch(`/api/owner/users?q=${encodeURIComponent(query)}`, { cache: 'no-store' })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error)
      setRows(d.users)
    } catch (e) { setNotice({ ok: false, text: (e as Error).message || 'Gagal memuat.' }) }
    finally { setLoading(false) }
  }, [])

  useEffect(() => {
    if (!allowed) return
    const t = window.setTimeout(() => load(q), 250)
    return () => window.clearTimeout(t)
  }, [allowed, q, load])

  async function act(row: Row, body: Record<string, unknown>, okText: string) {
    setNotice(null)
    const r = await fetch(`/api/owner/users/${row.id}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    const d = await r.json()
    if (!r.ok) { setNotice({ ok: false, text: d.error || 'Aksi gagal.' }); return }
    setNotice({ ok: true, text: okText })
    await load(q)
  }

  return (
    <div className="relative min-h-screen text-zinc-100">
      <NeonBackdrop />
      <main className="relative z-10 mx-auto w-full max-w-5xl px-4 py-8 sm:px-6">
        <nav className="mb-6 flex items-center justify-between text-sm">
          <Link href="/" className="font-semibold text-zinc-300 hover:text-amber-200">← Beranda</Link>
          <Link href="/profil" className="font-semibold text-zinc-300 hover:text-amber-200">Profil saya</Link>
        </nav>
        <h1 className="neon-text font-display text-3xl font-black uppercase tracking-wider">Panel Owner</h1>
        <p className="mt-1 text-sm text-zinc-400">Kelola anggota: ban/unban, ganti username, dan atur role (Admin, Scoring, atau Anggota biasa), dan hapus akun anggota lain.</p>

        {allowed === null && <p className="mt-8 text-zinc-400">Memeriksa akses…</p>}
        {allowed === false && <p className="neon-card mt-8 p-6 text-rose-200">Halaman ini khusus owner.</p>}

        {allowed && <>
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="Cari username, email, atau nama…" className="neon-input mt-6" />
          {notice && <p role="status" className={`mt-4 rounded-lg border px-3 py-2 text-sm ${notice.ok ? 'border-emerald-400/30 bg-emerald-500/10 text-emerald-200' : 'border-rose-400/30 bg-rose-500/10 text-rose-200'}`}>{notice.text}</p>}
          <div className="mt-5 space-y-3">
            {loading && rows.length === 0 && <p className="text-zinc-400">Memuat…</p>}
            {!loading && rows.length === 0 && <p className="text-zinc-400">Tidak ada anggota ditemukan.</p>}
            {rows.map(row => <UserCard key={row.id} row={row} isMe={row.id === meId} onAct={act} />)}
          </div>
        </>}
      </main>
    </div>
  )
}

function UserCard({ row, isMe, onAct }: { row: Row; isMe: boolean; onAct: (row: Row, body: Record<string, unknown>, ok: string) => Promise<void> }) {
  const [username, setUsername] = useState(row.username)
  const [busy, setBusy] = useState(false)
  const isOwner = row.role === 'OWNER'
  const banned = Boolean(row.bannedAt)
  const run = async (body: Record<string, unknown>, ok: string) => { setBusy(true); try { await onAct(row, body, ok) } finally { setBusy(false) } }

  return (
    <article className={`neon-card p-4 ${banned ? '!border-rose-500/60' : ''}`}>
      <div className="flex flex-wrap items-center gap-2">
        <p className="font-extrabold text-white">@{row.username}</p>
        <span className={`rounded-full border px-2 py-0.5 text-[10px] font-black uppercase tracking-wider ${ROLE_BADGE[row.role]}`}>{row.role}</span>
        {banned && <span className="rounded-full border border-rose-500/70 bg-rose-500/15 px-2 py-0.5 text-[10px] font-black uppercase text-rose-200">Diblokir</span>}
        {isMe && <span className="text-[10px] uppercase tracking-wider text-zinc-500">kamu</span>}
      </div>
      <p className="mt-1 text-xs text-zinc-400">{row.email}{row.displayName ? ` · ${row.displayName}` : ''}{row.teamName ? ` · tim ${row.teamName}` : ''}{row.whatsapp ? ` · ${row.whatsapp}` : ''}{row.whatsappVerifiedAt ? ' ✓ terverifikasi' : row.whatsapp ? ' (belum verifikasi)' : ''}</p>
      {banned && row.banReason && <p className="mt-1 text-xs text-rose-300">Alasan: {row.banReason}</p>}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <input value={username} onChange={e => setUsername(e.target.value.toLowerCase())} maxLength={24} className="neon-input !w-44 !py-1.5 text-sm" aria-label={`Username baru untuk ${row.username}`} />
        <button disabled={busy || username === row.username} onClick={() => run({ action: 'set_username', username }, 'Username diganti.')} className="neon-btn-ghost !px-3 !py-1.5 text-xs disabled:opacity-40">Ganti username</button>

        <button disabled={busy} onClick={() => { const phone = window.prompt(`Verifikasi WhatsApp @${row.username} tanpa OTP.\nNomor (kosongkan untuk pakai ${row.whatsapp || 'nomor yang tersimpan'}):`, row.whatsapp ?? ''); if (phone !== null) void run({ action: 'verify_whatsapp', phone }, 'WhatsApp diverifikasi.') }} className="neon-btn-ghost !border-emerald-400/60 !px-3 !py-1.5 text-xs text-emerald-200">Verifikasi WA</button>
        <button disabled={busy} onClick={() => { if (window.confirm(`Reset cooldown & batas kirim kode WA untuk @${row.username}?`)) void run({ action: 'reset_wa_cooldown' }, 'Cooldown kirim kode di-reset.') }} className="neon-btn-ghost !px-3 !py-1.5 text-xs">Reset cooldown WA</button>

        {!isOwner && !isMe && <>
          <select value={row.role} disabled={busy} onChange={e => run({ action: 'set_role', role: e.target.value }, 'Role diperbarui.')} className="neon-input !w-36 !py-1.5 text-sm" aria-label="Role">
            <option value="USER">Anggota</option>
            <option value="SCORING">Scoring</option>
            <option value="ADMIN">Admin</option>
          </select>
          {banned
            ? <button disabled={busy} onClick={() => run({ action: 'unban' }, 'Akun di-unban.')} className="neon-btn-ghost !border-emerald-400/60 !px-3 !py-1.5 text-xs text-emerald-200">Unban</button>
            : <button disabled={busy} onClick={() => { const reason = window.prompt(`Ban @${row.username}? Isi alasan (opsional):`); if (reason !== null) void run({ action: 'ban', reason }, 'Akun diblokir.') }} className="neon-btn-ghost !border-rose-400/60 !px-3 !py-1.5 text-xs text-rose-200">Ban</button>}
          <button disabled={busy} onClick={() => { if (window.confirm(`HAPUS PERMANEN akun @${row.username} (${row.email})?\nSesi login dan data akunnya ikut terhapus. Tindakan ini tidak bisa dibatalkan.`)) void run({ action: 'delete' }, `Akun @${row.username} dihapus.`) }} className="neon-btn-ghost !border-rose-500/70 !bg-rose-500/10 !px-3 !py-1.5 text-xs text-rose-200">Hapus akun</button>
        </>}
      </div>
    </article>
  )
}
