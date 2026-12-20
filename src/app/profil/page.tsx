'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { NeonBackdrop } from '@/components/neon-backdrop'
import { ROLE_LABEL, type MemberUser } from '@/components/member-types'

const ROLE_STYLE: Record<MemberUser['role'], string> = {
  OWNER: 'border-amber-300/60 bg-amber-300/10 text-amber-200 shadow-[0_0_14px_rgba(252,211,77,0.45)]',
  ADMIN: 'border-rose-400/60 bg-rose-500/10 text-rose-200 shadow-[0_0_14px_rgba(251,113,133,0.4)]',
  SCORING: 'border-sky-300/60 bg-sky-400/10 text-sky-200 shadow-[0_0_14px_rgba(56,189,248,0.4)]',
  USER: 'border-white/20 bg-white/5 text-zinc-300',
}

const dateFmt = new Intl.DateTimeFormat('id-ID', { dateStyle: 'long', timeZone: 'Asia/Jakarta' })

export default function ProfilPage() {
  const [user, setUser] = useState<MemberUser | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [retryKey, setRetryKey] = useState(0)

  useEffect(() => {
    let active = true
    setLoaded(false)
    setLoadError('')
    fetch('/api/member/me', { cache: 'no-store' })
      .then(async r => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`)
        return r.json()
      })
      .then(d => {
        if (!active) return
        if (!d.user) window.location.replace('/akun?next=/profil')
        else setUser(d.user)
      })
      .catch(() => { if (active) setLoadError('Profil belum dapat dimuat. Periksa koneksi lalu coba lagi.') })
      .finally(() => { if (active) setLoaded(true) })
    return () => { active = false }
  }, [retryKey])

  return (
    <div className="relative min-h-screen text-zinc-100">
      <NeonBackdrop />
      <main className="relative z-10 mx-auto w-full max-w-3xl px-4 py-8 sm:px-6">
        <nav className="mb-6 flex items-center justify-between text-sm">
          <Link href="/" className="font-semibold text-zinc-300 hover:text-amber-200">← Beranda</Link>
          {user?.role === 'OWNER' && <Link href="/owner" className="neon-btn-ghost !py-1.5 text-xs">Panel Owner</Link>}
        </nav>
        {!loaded ? <p className="text-zinc-400">Memuat profil…</p> : loadError ? (
          <section role="alert" className="neon-card space-y-3 p-6">
            <p className="text-sm text-rose-200">{loadError}</p>
            <button onClick={() => setRetryKey(key => key + 1)} className="neon-btn-ghost">Coba lagi</button>
          </section>
        ) : user ? <ProfileView user={user} onSaved={setUser} /> : null}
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
  const [waCode, setWaCode] = useState('')
  const [waChallenge, setWaChallenge] = useState('')
  const [waBusy, setWaBusy] = useState(false)
  const [waCooldown, setWaCooldown] = useState(0)
  const [waRemaining, setWaRemaining] = useState<number | null>(null)

  // Hitung mundur jeda kirim ulang (1 menit)
  useEffect(() => {
    if (waCooldown <= 0) return
    const timer = setTimeout(() => setWaCooldown((s) => s - 1), 1000)
    return () => clearTimeout(timer)
  }, [waCooldown])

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

  async function whatsappAction(action: 'send' | 'verify') {
    setWaBusy(true); setError(''); setMessage('')
    try {
      const r = await fetch('/api/member/whatsapp', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify(action === 'send' ? { action, phone: form.whatsapp } : { action, challengeId: waChallenge, code: waCode }),
      })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error || 'Verifikasi WhatsApp gagal.')
      if (action === 'send') {
        setWaChallenge(d.challengeId); setWaCode(''); setMessage(d.message)
        setWaCooldown(Number(d.cooldownSeconds) || 60)
        setWaRemaining(typeof d.remaining === 'number' ? d.remaining : null)
      }
      else {
        const fresh = await fetch('/api/member/me', { cache: 'no-store' }).then(x => x.json())
        if (fresh.user) { onSaved(fresh.user); setForm(f => ({ ...f, whatsapp: fresh.user.whatsapp ?? f.whatsapp })) }
        setWaChallenge(''); setWaCode(''); setWaCooldown(0); setWaRemaining(null); setMessage(d.message)
      }
    } catch (e) { setError((e as Error).message) }
    finally { setWaBusy(false) }
  }

  return (
    <div className="space-y-5">
      {/* Kartu identitas */}
      <section className="neon-card overflow-hidden">
        <div className="h-24 bg-[linear-gradient(110deg,rgba(240,199,94,0.38),rgba(249,115,22,0.3),rgba(225,29,72,0.28))]" />
        <div className="px-6 pb-6">
          <div className="-mt-10 flex flex-wrap items-end gap-4">
            <div className="flex h-20 w-20 items-center justify-center rounded-2xl border-2 border-amber-300/70 bg-[#06070b] text-3xl font-black text-amber-200 shadow-[0_0_26px_rgba(240,199,94,0.5)]">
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
        <Field label="Nomor WhatsApp Perwakilan" hint={user.whatsappVerifiedAt ? 'Nomor terverifikasi dan dikunci untuk menjaga undangan sesi tetap tepat.' : 'Dipakai untuk undangan & info sesi. Verifikasi dengan kode WhatsApp sebelum mendaftar slot.'}>
          <input type="tel" inputMode="tel" value={form.whatsapp} onChange={set('whatsapp')} maxLength={24} pattern="[+0-9() .\-]{8,24}" placeholder="081234567890" disabled={Boolean(user.whatsappVerifiedAt)} className="neon-input disabled:opacity-60" />
        </Field>
        {!user.whatsappVerifiedAt && <div className="space-y-2 rounded-xl border border-amber-300/20 bg-black/20 p-3">
          {!waChallenge ? <button type="button" disabled={waBusy || !form.whatsapp.trim()} onClick={() => whatsappAction('send')} className="neon-btn-ghost w-full">{waBusy ? 'Mengirim kode…' : 'Kirim kode verifikasi WhatsApp'}</button> : <>
            <p className="text-xs text-zinc-400">Masukkan kode 6 digit yang dikirim ke nomor tersebut. Kode berlaku 10 menit.</p>
            <input value={waCode} onChange={e => setWaCode(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" pattern="[0-9]{6}" placeholder="Kode 6 digit" className="neon-input tracking-[0.4em]" />
            <button type="button" disabled={waBusy || waCode.length !== 6} onClick={() => whatsappAction('verify')} className="neon-btn-ghost w-full">{waBusy ? 'Memverifikasi…' : 'Verifikasi nomor WhatsApp'}</button>
            <button type="button" disabled={waBusy || waCooldown > 0 || waRemaining === 0} onClick={() => whatsappAction('send')} className="neon-btn-ghost w-full">
              {waBusy ? 'Mengirim kode…' : waRemaining === 0 ? 'Batas 3x per jam tercapai' : waCooldown > 0 ? `Kirim ulang kode (${waCooldown} dtk)` : 'Kirim ulang kode'}
            </button>
            <p className="text-center text-[11px] text-zinc-500">Jeda 1 menit tiap kirim ulang, maksimal 3 kali kirim per jam{waRemaining !== null ? ` · sisa ${waRemaining}x` : ''}.</p>
          </>}
        </div>}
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
      <p className="pb-4 text-center text-xs text-zinc-500">Sesi biasa berakhir setelah 12 jam; pilih “Ingat saya” saat login untuk sesi hingga 30 hari.</p>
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
