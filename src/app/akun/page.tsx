'use client'

import { Suspense, useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { NeonBackdrop } from '@/components/neon-backdrop'

type Mode = 'login' | 'register' | 'verify' | 'forgot' | 'reset'

const GOOGLE_MESSAGES: Record<string, string> = {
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
  google_banned: 'Akun ini diblokir. Hubungi owner.',
  google_cancelled: 'Login Google dibatalkan.',
  google_provider: 'Google tidak menyelesaikan otorisasi. Coba lagi.',
  google_server: 'WarungFT menerima callback Google, tetapi gagal membuat sesi. Coba lagi.',
  google: 'Login Google gagal setelah pemilihan akun. Coba lagi.',
}

function safeNext() {
  const next = new URLSearchParams(window.location.search).get('next') ?? ''
  return next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/akun') ? next : '/'
}

export default function AkunPage() {
  const [mode, setMode] = useState<Mode>('login')
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [email, setEmail] = useState('')
  const [username, setUsername] = useState('')
  const [busy, setBusy] = useState(false)
  const [captchaReset, setCaptchaReset] = useState(0)
  const [checking, setChecking] = useState(true)
  const [rememberMe, setRememberMe] = useState(false)
  const [resendIn, setResendIn] = useState(0)
  const [resending, setResending] = useState(false)
  const [resetLink, setResetLink] = useState({ challengeId: '', token: '' })

  // Sudah login → langsung ke halaman profil / tujuan awal
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    if (params.get('expired') === '1') {
      setMessage('Sesi kamu telah berakhir. Silakan masuk kembali.')
      setChecking(false)
      return
    }
    const challengeId = params.get('reset') ?? ''
    const token = params.get('token') ?? ''
    if (challengeId && token) {
      window.history.replaceState(null, '', window.location.pathname)
      const timer = window.setTimeout(() => {
        setResetLink({ challengeId, token })
        setMode('reset')
        setChecking(false)
      }, 0)
      return () => window.clearTimeout(timer)
    }
    let active = true
    fetch('/api/member/me', { cache: 'no-store' })
      .then(r => r.json())
      .then(d => {
        if (!active) return
        if (d.user) window.location.replace(safeNext() === '/' ? '/profil' : safeNext())
        else setChecking(false)
      })
      .catch(() => { if (active) setChecking(false) })
    return () => { active = false }
  }, [])

  useEffect(() => {
    if (resendIn <= 0) return
    const timer = window.setTimeout(() => setResendIn(n => Math.max(0, n - 1)), 1000)
    return () => window.clearTimeout(timer)
  }, [resendIn])

  async function resendCode() {
    if (resendIn > 0 || resending) return
    setResending(true); setError(''); setMessage('')
    try {
      const r = await fetch('/api/member/resend-verification', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email }) })
      const d = await r.json()
      if (typeof d.retryAfter === 'number') setResendIn(d.retryAfter)
      if (!r.ok) throw new Error(d.error || 'Gagal mengirim ulang kode.')
      setMessage('Kode baru dikirim. Cek inbox dan folder spam.')
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setResending(false)
    }
  }

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setBusy(true)
    setError('')
    setMessage('')
    const f = new FormData(e.currentTarget)

    try {
      const route = mode === 'register' ? '/api/member/signup' : mode === 'verify' ? '/api/member/verify' : mode === 'login' ? '/api/member/login' : '/api/member/password'
      const body = mode === 'register'
        ? { username, email, password: f.get('password'), confirm: f.get('confirm'), captchaToken: f.get('captchaToken') }
        : mode === 'verify'
          ? { email, code: f.get('code') }
          : mode === 'login'
            ? { identifier: f.get('identifier'), password: f.get('password'), rememberMe, captchaToken: f.get('captchaToken') }
            : mode === 'forgot'
              ? { action: 'forgot', email: f.get('email') }
              : { action: 'reset', challengeId: resetLink.challengeId, token: resetLink.token, password: f.get('password') }

      if (mode === 'forgot' || mode === 'reset') (body as { action?: string }).action = mode

      if (mode === 'register' && body.password !== (body as { confirm?: unknown }).confirm) {
        throw new Error('Konfirmasi password tidak cocok.')
      }

      const r = await fetch(route, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error || 'Terjadi kesalahan.')

      if (mode === 'register') {
        setMode('verify')
        setMessage(d.message)
        setResendIn(typeof d.retryAfter === 'number' ? d.retryAfter : 60)
      } else if (mode === 'login') {
        setMessage('Login berhasil, mengalihkan…')
        window.location.replace(safeNext())
        return
      } else if (mode === 'verify') {
        setMode('login')
        setMessage('Email berhasil diverifikasi, silakan masuk.')
      } else if (mode === 'forgot') {
        setMessage(d.message)
      } else {
        setMode('login')
        setResetLink({ challengeId: '', token: '' })
        setMessage(d.message)
      }
    } catch (err) {
      setError((err as Error).message)
      setCaptchaReset(n => n + 1)
    } finally {
      setBusy(false)
    }
  }

  const title = mode === 'register' ? 'Buat Akun' : mode === 'verify' ? 'Verifikasi Email' : mode === 'forgot' ? 'Lupa Password' : mode === 'reset' ? 'Buat Password Baru' : 'Masuk'

  return (
    <div className="relative min-h-screen text-zinc-100">
      <NeonBackdrop />
      <main className="relative z-10 mx-auto flex min-h-screen w-full max-w-md flex-col justify-center px-5 py-10">
        <div className="mb-6 text-center">
          <p className="neon-text font-display text-3xl font-black uppercase tracking-[0.12em]">WarungFT</p>
          <p className="mt-1 text-xs uppercase tracking-[0.35em] text-amber-200/70">Warung FT · Free Fire</p>
        </div>

        <section className="neon-card p-7">
          <h1 className="text-2xl font-extrabold text-white">{title}</h1>
          <p className="mt-1 text-sm text-zinc-400">
            {mode === 'login' ? 'Masuk untuk daftar slot, atur profil, dan akses fitur sesuai role kamu.'
              : mode === 'register' ? 'Daftar gratis. Verifikasi lewat kode yang dikirim ke email.'
                : mode === 'verify' ? 'Masukkan kode 6 digit yang dikirim ke emailmu.'
                  : mode === 'forgot' ? 'Masukkan email akun. Jika terdaftar, tautan reset akan dikirim.'
                    : 'Pilih password baru minimal 6 karakter.'}
          </p>

          <Suspense fallback={null}><GoogleOAuthMessage /></Suspense>
          {error && <p role="alert" className="mt-4 rounded-lg border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-200">{error}</p>}
          {message && <p className="mt-4 rounded-lg border border-emerald-400/30 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-200">{message}</p>}

          {checking ? (
            <p className="mt-6 text-sm text-zinc-400">Memeriksa sesi…</p>
          ) : (
            <form onSubmit={submit} className="mt-6 space-y-3.5">
              {mode === 'register' && <>
                <input
                  required minLength={3} maxLength={24} pattern="[a-zA-Z0-9_]+" name="username"
                  autoCapitalize="none" autoComplete="username" placeholder="Username (huruf kecil, angka, _)"
                  value={username} onChange={e => setUsername(e.target.value.toLowerCase())} className="neon-input"
                />
                <input required type="email" name="email" autoComplete="email" placeholder="Email" value={email} onChange={e => setEmail(e.target.value)} className="neon-input" />
              </>}

              {mode === 'login' && (
                <input required name="identifier" autoCapitalize="none" autoComplete="username" placeholder="Email atau username" className="neon-input" />
              )}
              {mode === 'forgot' && <input required type="email" name="email" autoComplete="email" placeholder="Email akun" value={email} onChange={e => setEmail(e.target.value)} className="neon-input" />}

              {mode === 'verify' && <>
                <input required type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="Email" className="neon-input" />
                <input required inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" name="code" placeholder="Kode 6 digit" className="neon-input tracking-[0.4em]" />
                <button
                  type="button" onClick={resendCode} disabled={resendIn > 0 || resending || !email}
                  className="w-full text-sm font-semibold text-amber-300 hover:text-amber-200 disabled:cursor-not-allowed disabled:text-zinc-500"
                >
                  {resending ? 'Mengirim…' : resendIn > 0 ? `Kirim ulang kode (${resendIn} dtk)` : 'Kirim ulang kode'}
                </button>
                <p className="text-center text-xs text-zinc-500">Jeda 1 menit, maksimal 3 kali per jam.</p>
              </>}

              {(mode === 'login' || mode === 'register' || mode === 'reset') && <>
                <PasswordInput
                  name="password" minLength={mode === 'login' ? 1 : 6}
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  placeholder={mode === 'reset' ? 'Password baru' : 'Password'}
                />
                {mode === 'register' && (
                  <PasswordInput name="confirm" minLength={6} autoComplete="new-password" placeholder="Konfirmasi password" />
                )}
                {/* CAPTCHA selalu di bawah password */}
                {(mode === 'login' || mode === 'register') && <Captcha resetKey={captchaReset} />}
              </>}

              {mode === 'login' && <label className="flex items-center gap-2 text-sm text-zinc-300"><input type="checkbox" checked={rememberMe} onChange={e => setRememberMe(e.target.checked)} className="accent-amber-300" />Ingat saya (hingga 30 hari)</label>}

              <button disabled={busy} className="neon-btn">
                {busy ? 'Memproses…' : mode === 'register' ? 'Daftar' : mode === 'verify' ? 'Verifikasi' : mode === 'forgot' ? 'Kirim tautan reset' : mode === 'reset' ? 'Simpan password baru' : 'Masuk'}
              </button>
            </form>
          )}

          {!checking && mode === 'login' && <button onClick={() => { setMode('forgot'); setError(''); setMessage('') }} className="mt-4 w-full text-sm text-amber-300 hover:text-amber-200">Lupa password?</button>}

          {!checking && (mode === 'login' || mode === 'register') && <>
            <div className="my-5 flex items-center gap-3 text-[11px] uppercase tracking-widest text-zinc-500">
              <span className="h-px flex-1 bg-white/10" />atau<span className="h-px flex-1 bg-white/10" />
            </div>
            <a href={`/api/member/google/start${rememberMe ? '?remember=1' : ''}`} className="neon-btn-ghost block text-center">Lanjutkan dengan Google</a>
            <button
              onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setError(''); setMessage('') }}
              className="mt-5 w-full text-sm font-semibold text-amber-300 hover:text-amber-200"
            >
              {mode === 'login' ? 'Belum punya akun? Daftar' : 'Sudah punya akun? Masuk'}
            </button>
          </>}
          {!checking && (mode === 'forgot' || mode === 'reset') && <button onClick={() => { setMode('login'); setError(''); setMessage('') }} className="mt-5 w-full text-sm font-semibold text-amber-300 hover:text-amber-200">Kembali ke login</button>}
        </section>
        <a href="/" className="mt-6 text-center text-sm text-zinc-400 hover:text-amber-200">← Beranda</a>
      </main>
    </div>
  )
}

function PasswordInput({ name, placeholder, autoComplete, minLength }: { name: string; placeholder: string; autoComplete: string; minLength: number }) {
  const [show, setShow] = useState(false)
  return (
    <div className="relative">
      <input
        required type={show ? 'text' : 'password'} name={name} minLength={minLength} maxLength={128}
        autoComplete={autoComplete} placeholder={placeholder} className="neon-input !pr-12"
      />
      <button
        type="button" onClick={() => setShow(v => !v)}
        aria-label={show ? 'Sembunyikan sandi' : 'Lihat sandi'} aria-pressed={show}
        className="absolute inset-y-0 right-0 flex w-11 items-center justify-center text-zinc-400 hover:text-amber-200"
      >
        {show ? (
          <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M17.94 17.94A10.94 10.94 0 0 1 12 20C5 20 1 12 1 12a18.5 18.5 0 0 1 5.06-5.94M9.9 4.24A9.1 9.1 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19M14.12 14.12a3 3 0 1 1-4.24-4.24M1 1l22 22" /></svg>
        ) : (
          <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" /></svg>
        )}
      </button>
    </div>
  )
}

function GoogleOAuthMessage() {
  const code = useSearchParams().get('error')
  if (!code) return null
  return <p role="alert" className="mt-4 rounded-lg border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-200">{GOOGLE_MESSAGES[code] ?? `Login Google gagal (${code}). Coba lagi.`}</p>
}

type TurnstileApi = { render: (el: HTMLElement, o: Record<string, unknown>) => string; reset: (id?: string) => void }

function Captcha({ resetKey }: { resetKey: number }) {
  const key = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY
  const [token, setToken] = useState('')
  const holder = useRef<HTMLDivElement>(null)
  const widgetId = useRef<string>('')

  useEffect(() => {
    if (!key) return
    let cancelled = false
    const mount = () => {
      const api = (window as unknown as { turnstile?: TurnstileApi }).turnstile
      if (cancelled || !api || !holder.current || widgetId.current) return
      widgetId.current = api.render(holder.current, {
        sitekey: key, theme: 'dark',
        callback: (t: string) => setToken(t),
        'expired-callback': () => setToken(''),
      })
    }
    if ((window as unknown as { turnstile?: unknown }).turnstile) mount()
    else {
      let script = document.getElementById('cf-turnstile-script') as HTMLScriptElement | null
      if (!script) {
        script = document.createElement('script')
        script.id = 'cf-turnstile-script'
        script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
        script.async = true
        document.head.appendChild(script)
      }
      script.addEventListener('load', mount)
    }
    return () => { cancelled = true; widgetId.current = '' }
  }, [key])

  useEffect(() => {
    const api = (window as unknown as { turnstile?: TurnstileApi }).turnstile
    if (resetKey > 0 && api && widgetId.current) { api.reset(widgetId.current); setToken('') }
  }, [resetKey])

  return <>
    {key
      ? <div ref={holder} className="flex min-h-[65px] justify-center" />
      : <p className="text-xs text-zinc-500">CAPTCHA dinonaktifkan pada konfigurasi ini.</p>}
    <input type="hidden" name="captchaToken" value={token} readOnly />
  </>
}
