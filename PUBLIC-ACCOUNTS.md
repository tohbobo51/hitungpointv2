# Akun publik anggota

Akun publik memakai skema PostgreSQL `public_member`, token sesi acak tersimpan sebagai SHA-256, cookie HttpOnly `ff_member_session`, serta role anggota. Autentikasi admin tetap terpisah melalui cookie/admin session `ff_admin_session` dan `getAdminSession`; login anggota tidak memberi akses admin. Terapkan migration secara berurutan: `migrations/20261218_public_member_accounts.sql`, `migrations/20261219_member_profile_roles.sql`, lalu `migrations/20261219_member_auth_extensions.sql`. Migrasi bersifat aditif dan idempoten. Bootstrap runtime juga memastikan skema, tetapi deployment produksi sebaiknya menjalankan migrasi eksplisit.

## Login dan sesi

Email/password tetap mensyaratkan email terverifikasi. Login Google menggunakan OAuth authorization-code dengan PKCE dan `state`; callback memeriksa cookie PKCE/state dan `email_verified=true`, tanpa mengubah mekanisme autentikasi admin. Sesi biasa berlaku 12 jam. Checkbox **Ingat saya** berlaku 30 hari untuk login email/password maupun Google. Cookie tetap HttpOnly, token database hanya hash, dan sesi dicabut setelah reset password. Durasi mengikuti `SESSION_SECONDS` dan `REMEMBERED_SESSION_SECONDS` di server.

## Verifikasi WhatsApp dan pendaftaran

Nomor WA perwakilan harus diverifikasi di profil sebelum pendaftaran slot. OTP dikirim lewat relay bot WhatsApp Baileys (Cloudflare Tunnel) — website memeriksa bot online lebih dulu dan tidak membuat kode bila bot offline. TTL 10 menit, maksimal 5 percobaan, jeda resend 60 detik dan maksimal 5 kiriman per jam per akun/nomor. Nomor WA yang berhasil diverifikasi unik per akun dan dikunci; server mengabaikan header visitor ID dan memakai sesi anggota untuk kepemilikan riwayat, pembayaran, bukti, serta pembatalan. Riwayat web lama yang nomor pendaftarannya cocok dengan nomor yang diverifikasi dikaitkan ke akun tersebut.

Env website (Vercel) untuk relay OTP: `BOTWA_RELAY_URL` (hostname HTTPS Cloudflare Tunnel bot, mis. `https://bot.contoh.com`) dan `BOTWA_OTP_TOKEN` (rahasia acak ≥ 32 karakter, sama persis dengan di bot, berbeda dari `BOTWA_WEBHOOK_TOKEN`). Opsional pengamanan tambahan: `BOTWA_CF_ACCESS_ID` dan `BOTWA_CF_ACCESS_SECRET` (Cloudflare Access service token). Sisi bot dan langkah tunnel ada di `docs/otp-relay.md` pada repo `botwa`. Setiap request ke bot memakai token Bearer + tanda tangan HMAC dengan timestamp dan nonce; bot membatasi kiriman per nomor, per IP, dan global serta mengunci IP setelah banyak autentikasi gagal. `WHATSAPP_TOKEN`/`WHATSAPP_PHONE_NUMBER_ID` tidak lagi dipakai untuk OTP (hanya untuk chatbot lama).

## Reset password dan konfigurasi

Tautan lupa password dikirim melalui Resend ke alamat email terverifikasi yang memiliki password. Respons endpoint dibuat seragam agar tidak mengungkap apakah email terdaftar. Token reset hanya disimpan dalam bentuk hash, berumur 30 menit, sekali pakai, dibatasi percobaannya, dan mencabut semua sesi akun setelah password baru disimpan. Siapkan `RESEND_API_KEY`, `AUTH_EMAIL_FROM`, serta `PUBLIC_APP_URL=https://warungft.my.id` supaya tautan reset memakai domain tetap. Kredensial provider tidak tersimpan dalam source code.

Variabel lain: `DATABASE_URL`; `NEXT_PUBLIC_TURNSTILE_SITE_KEY` dan `TURNSTILE_SECRET_KEY` (keduanya diperlukan di production untuk CAPTCHA signup/login); `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, dan `GOOGLE_REDIRECT_URI=https://warungft.my.id/api/member/google/callback`. Google/Resend/relay bot WhatsApp dan database perlu dikonfigurasi di Vercel/Supabase sebelum fitur terkait aktif. Setelah migration dan env disetel, lakukan smoke test signup, verifikasi email, login biasa/Remember me, Google PKCE/state, OTP WA dan reset email. Belum ada kredensial provider yang diuji atau perubahan env deployment yang diterapkan oleh commit ini.
