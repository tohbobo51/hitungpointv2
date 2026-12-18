'use client'

import { Suspense, useEffect, useState } from 'react'
import { useSearchParams } from 'next/navigation'

type MemberUser = { id: string; username: string; email: string; role?: string; expiresAt: string }

export default function AkunPage() {
  const [mode, setMode] = useState<'login' | 'register' | 'verify'>('login')
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [email, setEmail] = useState('')
  const [username, setUsername] = useState('')
  const [busy, setBusy] = useState(false)
  const [sessionUser, setSessionUser] = useState<MemberUser | null>(null)
  const [sessionChecked, setSessionChecked] = useState(false)

  useEffect(() => {
    let active = true
    fetch('/api/member/me', { cache: 'no-store' })
      .then(response => response.json())
      .then(data => { if (active) setSessionUser(data.user ?? null) })
      .catch(() => { if (active) setSessionUser(null) })
      .finally(() => { if (active) setSessionChecked(true) })
    return () => { active = false }
  }, [])

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setBusy(true)
    setError('')
    setMessage('')
    const f = new FormData(e.currentTarget)

    try {
      const route = mode === 'register'
        ? '/api/member/signup'
        : mode === 'verify'
          ? '/api/member/verify'
          : '/api/member/login'
      const body = mode === 'register'
        ? { username, email, password: f.get('password'), confirm: f.get('confirm'), captchaToken: f.get('captchaToken') }
        : mode === 'verify'
          ? { email, code: f.get('code') }
          : { identifier: f.get('identifier'), password: f.get('password'), captchaToken: f.get('captchaToken') }

      if (mode === 'register' && body.password !== body.confirm) {
        throw new Error('Konfirmasi password tidak cocok.')
      }

      const r = await fetch(route, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error || 'Terjadi kesalahan.')

      if (mode === 'register') {
        setMode('verify')
        setMessage(d.message)
      } else if (mode === 'login') {
        setMessage('Login berhasil.')
        location.reload()
      } else {
        setMode('login')
        setMessage('Email berhasil diverifikasi, silakan masuk.')
      }
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  if (!sessionChecked) {
    return <main className="mx-auto min-h-screen max-w-md px-5 py-16 text-zinc-100"><p className="text-zinc-300">Memeriksa sesi akun…</p></main>
  }
  if (sessionUser) return <MemberProfile user={sessionUser} />

  return (
    <main className="mx-auto min-h-screen max-w-md px-5 py-16 text-zinc-100">
      <a href="/" className="text-amber-300">← Beranda</a>
      <section className="mt-8 rounded-2xl border border-white/10 bg-zinc-900 p-7">
        <h1 className="text-2xl font-bold">
          {mode === 'register' ? 'Buat akun' : mode === 'verify' ? 'Verifikasi email' : 'Masuk akun'}
        </h1>
        <p className="mt-2 text-sm text-zinc-400">Akun anggota terpisah dari akun admin.</p>
        <Suspense fallback={null}><GoogleOAuthMessage /></Suspense>
        {error && <p role="alert" className="mt-4 text-red-300">{error}</p>}
        {message && <p className="mt-4 text-green-300">{message}</p>}

        <form onSubmit={submit} className="mt-6 space-y-4">
          {mode === 'register' && <>
            <input
              required minLength={3} maxLength={24} pattern="[a-zA-Z0-9_]+" name="username"
              autoCapitalize="none" autoComplete="username" placeholder="Username (huruf kecil otomatis)"
              value={username} onChange={e => setUsername(e.target.value.toLowerCase())}
              className="w-full rounded-lg bg-black p-3"
            />
            <input
              required type="email" name="email" autoComplete="email" placeholder="Email"
              value={email} onChange={e => setEmail(e.target.value)} className="w-full rounded-lg bg-black p-3"
            />
          </>}
          {mode === 'login' && <input
            required name="identifier" autoCapitalize="none" autoComplete="username"
            placeholder="Email atau username" className="w-full rounded-lg bg-black p-3"
          />}
          {mode === 'login' && <Captcha />}
          {mode === 'verify' && <>
            <input
              required type="email" value={email} onChange={e => setEmail(e.target.value)}
              placeholder="Email" className="w-full rounded-lg bg-black p-3"
            />
            <input
              required inputMode="numeric" pattern="[0-9]{6}" name="code"
              placeholder="Kode 6 digit" className="w-full rounded-lg bg-black p-3"
            />
          </>}
          {mode !== 'verify' && <>
            <input
              required type="password" name="password" minLength={mode === 'register' ? 10 : 1}
              autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
              placeholder="Password" className="w-full rounded-lg bg-black p-3"
            />
            {mode === 'register' && <>
              <input
                required type="password" name="confirm" minLength={10} autoComplete="new-password"
                placeholder="Konfirmasi password" className="w-full rounded-lg bg-black p-3"
              />
              <Captcha />
            </>}
          </>}
          <button disabled={busy} className="w-full rounded-lg bg-amber-400 p-3 font-bold text-black">
            {busy ? 'Memproses…' : mode === 'register' ? 'Daftar' : mode === 'verify' ? 'Verifikasi' : 'Masuk'}
          </button>
        </form>

        {mode !== 'verify' && <>
          <a href="/api/member/google/start" className="mt-4 block rounded-lg border border-white/20 p-3 text-center">
            Lanjutkan dengan Google
          </a>
          <button
            onClick={() => setMode(mode === 'login' ? 'register' : 'login')}
            className="mt-5 w-full text-sm text-amber-300"
          >
            {mode === 'login' ? 'Belum punya akun? Daftar' : 'Sudah punya akun? Masuk'}
          </button>
        </>}
      </section>
    </main>
  )
}

function GoogleOAuthMessage() {
  const code = useSearchParams().get('error')
  if (!code) return null
  const messages: Record<string, string> = {
    google_state: 'Sesi login Google tidak valid atau sudah kedaluwarsa. Mulai lagi dari halaman ini.',
    google_missing_code: 'Google tidak mengirim kode login kembali. Mulai lagi dari browser yang sama.',
    google_missing_state: 'Google tidak mengirim data state login kembali. Mulai lagi dari browser yang sama.',
    google_state_cookie: 'Browser tidak mengirim cookie sesi OAuth kembali dari Google. Coba lagi di browser yang sama, bukan jendela berbeda.',
    google_verifier_cookie: 'Cookie PKCE tidak kembali dari browser. Mulai lagi dari halaman akun di browser yang sama.',
    google_state_mismatch: 'Sesi OAuth berubah atau tertimpa percobaan lain. Tutup tab WarungFT lain, lalu coba sekali lagi.',
    google_config: 'Konfigurasi login Google di server belum lengkap.',
    google_exchange: 'Google menolak penyelesaian login. Coba lagi; jika berulang, kirim pesan ini kepada admin.',
    google_profile: 'Google tidak memberikan profil dengan email terverifikasi.',
    google_account: 'Akun Google bertentangan dengan akun anggota yang sudah ada. Hubungi admin.',
    google_cancelled: 'Login Google dibatalkan.',
    google_provider: 'Google tidak menyelesaikan otorisasi. Coba lagi.',
    google_server: 'WarungFT menerima callback Google, tetapi gagal membuat sesi. Coba lagi.',
    google: 'Login Google gagal setelah pemilihan akun. Coba lagi.',
  }
  return <p role="alert" className="mt-4 text-red-300">{messages[code] ?? `Login Google gagal (${code}). Coba lagi.`}</p>
}

function MemberProfile({ user }: { user: MemberUser }) {
  const [username, setUsername] = useState(user.username)
  const [saving, setSaving] = useState(false)
  const [loggingOut, setLoggingOut] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  useEffect(() => {
    const remaining = new Date(user.expiresAt).getTime() - Date.now()
    const timer = window.setTimeout(() => window.location.replace('/akun?expired=1'), Math.max(remaining, 0))
    return () => window.clearTimeout(timer)
  }, [user.expiresAt])

  async function saveProfile(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setSaving(true)
    setError('')
    setMessage('')
    try {
      const response = await fetch('/api/member/me', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: username.toLowerCase() }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Profil tidak dapat diperbarui.')
      setUsername(data.user.username)
      setMessage('Profil berhasil diperbarui.')
    } catch (e) {
      setError((e as Error).message)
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
    <main className="mx-auto min-h-screen max-w-md px-5 py-16 text-zinc-100">
      <a href="/" className="text-amber-300">← Beranda</a>
      <section className="mt-8 rounded-2xl border border-white/10 bg-zinc-900 p-7">
        <h1 className="text-2xl font-bold">Profil Anggota</h1>
        <p className="mt-2 text-sm text-zinc-400">Sesi berakhir dalam maksimal 1 jam setelah login.</p>
        <p className="mt-5 text-sm text-zinc-300">Email: <strong>{user.email}</strong></p>
        <form onSubmit={saveProfile} className="mt-5 space-y-3">
          <label htmlFor="profile-username" className="block text-sm text-zinc-300">Username</label>
          <input
            id="profile-username" required minLength={3} maxLength={24} pattern="[a-z0-9_]+"
            autoCapitalize="none" value={username} onChange={e => setUsername(e.target.value.toLowerCase())}
            className="w-full rounded-lg bg-black p-3"
          />
          {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
          {message && <p className="text-sm text-green-300">{message}</p>}
          <button disabled={saving} className="w-full rounded-lg bg-amber-400 p-3 font-bold text-black">
            {saving ? 'Menyimpan…' : 'Simpan profil'}
          </button>
        </form>
        <button
          onClick={logout} disabled={loggingOut}
          className="mt-4 w-full rounded-lg border border-white/20 p-3 font-semibold text-zinc-200"
        >
          {loggingOut ? 'Keluar…' : 'Logout'}
        </button>
      </section>
    </main>
  )
}

function Captcha() {
  const key = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY
  const [token, setToken] = useState('')

  useEffect(() => {
    if (!key) return
    const script = document.createElement('script')
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
    script.async = true
    script.defer = true
    script.onload = () => {
      const w = window as any
      if (w.turnstile && document.getElementById('turnstile-widget')) {
        w.turnstile.render('#turnstile-widget', {
          sitekey: key,
          callback: (t: string) => setToken(t),
          'expired-callback': () => setToken(''),
        })
      }
    }
    document.head.appendChild(script)
    return () => { script.remove() }
  }, [key])

  return <>
    {key ? <div id="turnstile-widget" /> : <p className="text-xs text-zinc-400">CAPTCHA dinonaktifkan pada konfigurasi ini.</p>}
    <input type="hidden" name="captchaToken" value={token} />
  </>
}
