'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { NeonBackdrop } from '@/components/neon-backdrop'
import { ROLE_LABEL, type MemberUser } from '@/components/member-types'

const ROLE_STYLE: Record<MemberUser['role'], string> = {
  OWNER: 'border-amber-300/60 bg-amber-300/10 text-amber-200 shadow-[0_0_14px_rgba(252,211,77,0.45)]',
  ADMIN: 'border-rose-400/60 bg-rose-500/10 text-rose-200 shadow-[0_0_14px_rgba(251,113,133,0.4)]',
  SCORING: 'border-cyan-300/60 bg-cyan-400/10 text-cyan-200 shadow-[0_0_14px_rgba(34,211,238,0.4)]',
  USER: 'border-white/20 bg-white/5 text-zinc-300',
}

const dateFmt = new Intl.DateTimeFormat('id-ID', { dateStyle: 'long', timeZone: 'Asia/Jakarta' })

export default function ProfilPage() {
  const [user, setUser] = useState<MemberUser | null>(null)
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    fetch('/api/member/me', { cache: 'no-store' })
      .then(r => r.json())
      .then(d => {
        if (!d.user) window.location.replace('/akun?next=/profil')
        else setUser(d.user)
      })
      .catch(() => window.location.replace('/akun?next=/profil'))
      .finally(() => setLoaded(true))
  }, [])

  useEffect(() => {
    if (!user?.expiresAt) return
    const remaining = new Date(user.expiresAt).getTime() - Date.now()
    const t = window.setTimeout(() => window.location.replace('/akun?expired=1'), Math.max(remaining, 0))
    return () => window.clearTimeout(t)
  }, [user?.expiresAt])

  return (
    <div className="relative min-h-screen text-zinc-100">
      <NeonBackdrop />
      <main className="relative z-10 mx-auto w-full max-w-3xl px-4 py-8 sm:px-6">
        <nav className="mb-6 flex items-center justify-between text-sm">
          <Link href="/" className="font-semibold text-zinc-300 hover:text-cyan-200">← Beranda</Link>
          {user?.role === 'OWNER' && <Link href="/owner" className="neon-btn-ghost !py-1.5 text-xs">Panel Owner</Link>}
        </nav>
        {!loaded || !user ? <p className="text-zinc-400">Memuat profil…</p> : <ProfileView user={user} onSaved={setUser} />}
      </main>
    </div>
  )
}

function ProfileView({ user, onSaved }: { user: MemberUser; onSaved: (u: MemberUser) => void }) {
  const [form, setForm] = useState({
    username: user.username,
    displayName: user.displayName ?? '',
    teamName: user.teamName ?? '',
    representative: user.representative ?? '',
    whatsapp: user.whatsapp ?? '',
    bio: user.bio ?? '',
  })
  const [saving, setSaving] = useState(false)
  const [loggingOut, setLoggingOut] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  const locked = useMemo(
    () => (user.usernameNextChangeAt && new Date(user.usernameNextChangeAt).getTime() > Date.now() ? new Date(user.usernameNextChangeAt) : null),
    [user.usernameNextChangeAt],
  )
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm(f => ({ ...f, [k]: k === 'username' ? e.target.value.toLowerCase() : e.target.value }))
  const initial = (form.displayName || user.username).charAt(0).toUpperCase()

  async function save(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true); setError(''); setMessage('')
    try {
      const r = await fetch('/api/member/me', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(form) })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error || 'Profil tidak dapat diperbarui.')
      onSaved(d.user)
      setForm(f => ({ ...f, username: d.user.username }))
      setMessage('Profil berhasil disimpan. Data ini akan mengisi form pendaftaran slot otomatis.')
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setSaving(false)
    }
  }

  async function logout() {
    setLoggingOut(true)
    try { await fetch('/api/member/logout', { method: 'POST' }) }
    finally { window.location.replace('/akun?logout=1') }
  }

  return (
    <div className="space-y-5">
      {/* Kartu identitas */}
      <section className="neon-card overflow-hidden">
        <div className="h-24 bg-[linear-gradient(110deg,rgba(34,211,238,0.35),rgba(168,85,247,0.4),rgba(244,63,94,0.35))]" />
        <div className="px-6 pb-6">
          <div className="-mt-10 flex flex-wrap items-end gap-4">
            <div className="flex h-20 w-20 items-center justify-center rounded-2xl border-2 border-cyan-300/70 bg-[#07030f] text-3xl font-black text-cyan-200 shadow-[0_0_26px_rgba(34,211,238,0.55)]">
              {initial}
            </div>
            <div className="min-w-0 flex-1 pb-1">
              <h1 className="truncate text-2xl font-extrabold text-white">{form.displayName || user.username}</h1>
              <p className="truncate text-sm text-zinc-400">@{user.username} · {user.email}</p>
            </div>
            <span className={`rounded-full border px-3 py-1 text-xs font-black uppercase tracking-wider ${ROLE_STYLE[user.role]}`}>{ROLE_LABEL[user.role]}</span>
          </div>
          {user.bio && <p className="mt-4 whitespace-pre-line text-sm leading-relaxed text-zinc-300">{user.bio}</p>}
          <div className="mt-5 grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
            <Info label="Tim" value={user.teamName} />
            <Info label="Perwakilan" value={user.representative} />
            <Info label="WhatsApp" value={user.whatsapp} />
          </div>
          <p className="mt-4 text-xs text-zinc-500">Bergabung {dateFmt.format(new Date(user.createdAt))}</p>
        </div>
      </section>

      {/* Form edit */}
      <form onSubmit={save} className="neon-card space-y-5 p-6">
        <div>
          <h2 className="text-lg font-extrabold text-white">Edit Profil</h2>
          <p className="text-sm text-zinc-400">Isi sekali — tombol “Isi dari profil” di form daftar slot akan memakai data ini.</p>
        </div>

        <Field label="Username" hint={locked ? `Dikunci sampai ${dateFmt.format(locked)} (hanya bisa diganti 1x per bulan).` : 'Hanya bisa diganti 1x per bulan. 3–24 karakter: huruf kecil, angka, _'}>
          <input value={form.username} onChange={set('username')} required minLength={3} maxLength={24} pattern="[a-z0-9_]+" autoCapitalize="none" disabled={Boolean(locked)} className="neon-input" />
        </Field>
        <Field label="Nama" hint="Nama yang tampil di profilmu.">
          <input value={form.displayName} onChange={set('displayName')} maxLength={40} placeholder="Nama kamu" className="neon-input" />
        </Field>
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label="Nama Tim" hint="3–30 karakter.">
            <input value={form.teamName} onChange={set('teamName')} maxLength={30} placeholder="Contoh: RRQ Hoshi" className="neon-input" />
          </Field>
          <Field label="Nick Perwakilan" hint="Nick ID pemain perwakilan tim (2–20 karakter).">
            <input value={form.representative} onChange={set('representative')} maxLength={20} placeholder="Contoh: Budi07" className="neon-input" />
          </Field>
        </div>
        <Field label="Nomor WhatsApp Perwakilan" hint="Dipakai untuk undangan & info sesi.">
          <input type="tel" inputMode="tel" value={form.whatsapp} onChange={set('whatsapp')} maxLength={24} pattern="[+0-9() .\-]{8,24}" placeholder="081234567890" className="neon-input" />
        </Field>
        <Field label="Bio" hint={`${form.bio.length}/200`}>
          <textarea value={form.bio} onChange={set('bio')} maxLength={200} rows={3} placeholder="Ceritakan sedikit tentang tim atau dirimu" className="neon-input resize-none" />
        </Field>

        {error && <p role="alert" className="rounded-lg border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-200">{error}</p>}
        {message && <p className="rounded-lg border border-emerald-400/30 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-200">{message}</p>}
        <button disabled={saving} className="neon-btn">{saving ? 'Menyimpan…' : 'Simpan Profil'}</button>
      </form>

      <div className="flex flex-wrap gap-3">
        <Link href="/" className="neon-btn-ghost flex-1 text-center">Ke Beranda</Link>
        <button onClick={logout} disabled={loggingOut} className="neon-btn-ghost flex-1 hover:!border-rose-400/70">{loggingOut ? 'Keluar…' : 'Logout'}</button>
      </div>
      <p className="pb-4 text-center text-xs text-zinc-500">Sesi berakhir maksimal 1 jam setelah login.</p>
    </div>
  )
}

function Info({ label, value }: { label: string; value: string | null }) {
  return (
    <div className="rounded-xl border border-white/10 bg-black/30 px-3 py-2">
      <p className="text-[10px] font-bold uppercase tracking-widest text-zinc-500">{label}</p>
      <p className={`truncate font-semibold ${value ? 'text-zinc-100' : 'text-zinc-600'}`}>{value || 'Belum diisi'}</p>
    </div>
  )
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1.5">
      <span className="text-sm font-semibold text-zinc-200">{label}</span>
      {children}
      {hint && <span className="block text-[11px] text-zinc-500">{hint}</span>}
    </label>
  )
}
