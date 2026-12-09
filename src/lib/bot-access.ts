// ============================================================
// Pembatas akses bot: peserta (bukan admin) hanya mendapat fitur
// Daftar Slot + Bantuan. Dipasang di route webhook Telegram &
// WhatsApp sehingga aturannya berlaku sama untuk kedua provider:
//   • Perintah panitia (klasemen, match, daftar tim, status, sesi,
//     bind/hapus/simpan, dll) ditolak SEBELUM sampai ke logika bot.
//   • Tombol yang bukan bagian alur Daftar Slot (sl:…) atau
//     navigasi menu/bantuan dibuang dari balasan — termasuk tombol
//     lama yang masih tertempel di pesan sebelumnya. Tombol URL
//     (tautan web/deep-link) tetap diizinkan karena hanya membuka
//     tautan publik.
//   • Teks menu peserta menyebut "kamu bukan admin"; bantuan peserta
//     berisi tata cara Daftar Slot lengkap + kontak admin.
// PENTING: admin TIDAK PERNAH diblokir — selalu lewatkan ctx
// (berisi isAdmin) ke shouldBlockForPeserta/applyPesertaAccess.
// Pengecekan admin di dalam bot.ts & bot-slots.ts tetap berjalan
// (lapis kedua).
// ============================================================

import { parseCommand, type BotButton, type BotKeyboard, type BotProvider, type BotReply } from '@/lib/bot'

/** Username Telegram admin untuk tombol kontak (tanpa "@"); bisa diganti env BOT_SUPPORT_CONTACT */
const SUPPORT_HANDLE = (process.env.BOT_SUPPORT_CONTACT ?? 'henzz.st').replace(/^@+/, '')
const SUPPORT_MENTION = '@' + SUPPORT_HANDLE
const CONTACT_ROW: BotButton[] = [{ text: '💬 Hubungi Admin', url: `https://t.me/${SUPPORT_HANDLE}` }]

/** Bantuan versi peserta — tata cara Daftar Slot lengkap + kontak admin */
export const PESERTA_HELP_TEXT = [
  '📝 *Tata Cara Daftar Slot*',
  '',
  '1️⃣ Tekan tombol 📝 *Daftar Slot* di menu (atau ketik `/DAFTAR`) — daftar jadwal, sisa slot, harga, dan status buka/tutup akan tampil.',
  '2️⃣ Pilih jadwal yang masih ada slotnya.',
  '3️⃣ Ketik data tim dengan format:',
  '   `NamaTeam=NickPerwakilan`',
  '   contoh: `RRQ Hoshi=Budi07`',
  '4️⃣ Bot mengirim QRIS + kode daftar — bayar sesuai nominal yang tertera.',
  '5️⃣ Kirim FOTO bukti pembayaran ke chat ini.',
  '6️⃣ Slot ditahan 30 menit sejak data tim diterima. Admin memverifikasi:',
  '   ✅ *Diterima* → nama tim otomatis masuk Daftar Tim Resmi.',
  '   ❌ *Ditolak* → kamu diberi tahu beserta alasannya, slot dilepas.',
  '',
  'ℹ️ Lihat status pendaftaran: tombol 🔎 Cek Status di menu 📝 Daftar Slot.',
  '❌ Pendaftaran bisa dibatalkan selama bukti belum dikirim.',
  '📅 Di grup: pilih jadwal → tombol otomatis membuka chat pribadi bot.',
  '',
  `⚠️ Kendala pendaftaran/pembayaran? Chat admin: ${SUPPORT_MENTION}`,
].join('\n')

/** Teks menu untuk peserta — menyebut status bukan admin + kontak */
export const PESERTA_MENU_TEXT = [
  '🚫 *Kamu bukan admin.*',
  '',
  'Fitur panitia disembunyikan. Yang bisa kamu pakai:',
  '• 📝 *Daftar Slot* — daftarkan tim ke jadwal turnamen',
  '• ❓ *Bantuan* — tata cara daftar slot lengkap',
  '',
  `Kendala? Chat admin: ${SUPPORT_MENTION}`,
].join('\n')

/** Teks penolakan untuk peserta yang mencoba perintah/tombol panitia.
 *  Memberi petunjuk berbeda bila env admin belum diisi sama sekali. */
export function pesertaAdminOnlyText(provider: BotProvider): string {
  const lines = ['⛔ Perintah ini hanya untuk *admin*.']
  if (provider === 'telegram') {
    const ids = (process.env.TELEGRAM_ADMIN_IDS ?? '').trim()
    lines.push(
      ids
        ? '• ID kamu belum tercantum di env `TELEGRAM_ADMIN_IDS` — minta admin menambahkannya di Vercel (Settings → Environment Variables) lalu Redeploy.'
        : '• Env `TELEGRAM_ADMIN_IDS` masih KOSONG — isi dengan ID Telegram admin (ketik /id untuk melihat ID) di Vercel, lalu Redeploy.',
      '• Di grup: admin grup otomatis dianggap admin.',
      '• Ketik /id untuk melihat ID Telegram kamu.',
      `• Butuh bantuan? Chat admin: ${SUPPORT_MENTION}`
    )
  } else {
    const nums = (process.env.WHATSAPP_ADMIN_NUMBERS ?? '').trim()
    lines.push(
      nums
        ? '• Nomor kamu belum tercantum di env `WHATSAPP_ADMIN_NUMBERS` — minta admin menambahkannya di Vercel lalu Redeploy.'
        : '• Env `WHATSAPP_ADMIN_NUMBERS` masih KOSONG — isi nomor admin di Vercel lalu Redeploy.',
      `• Butuh bantuan? Chat admin: ${SUPPORT_MENTION}`
    )
  }
  return lines.join('\n')
}

/** Perintah yang disembunyikan dari peserta (semua kecuali slot, menu/bantuan, /id) */
const PESERTA_BLOCKED_COMMANDS = new Set([
  // mengubah data
  'BIND',
  'PAIR',
  'UNBIND',
  'HAPUS',
  'DELETE',
  'SIMPAN',
  'SAVE',
  'BATAL',
  'ADDDAFTARTEAM',
  'ADDTEAM',
  'TAMBAHDAFTARTEAM',
  // tampilan panitia
  'STATUS',
  'SESI',
  'SERI',
  'SESSION',
  'SESSIONS',
  'KLASAMEN',
  'KLASEMEN',
  'SKOR',
  'STANDINGS',
  'PUNTING',
  'MATCH',
  'MATCHES',
  'RIWAYAT',
  'DAFTARTEAMRESMI',
  'DAFTARTIM',
  'TEAMRESMI',
  'ROSTER',
])

/** true = perintah teks / tombol yang TIDAK BOLEH dijalankan peserta.
 *  WAJIB kirim ctx (isAdmin) — admin tidak pernah diblokir oleh pintu ini.
 *  kind 'callback' = callback_data tombol (mis. "m:klasemen", "sl:daftar"). */
export function shouldBlockForPeserta(ctx: { isAdmin: boolean }, kind: 'text' | 'callback', data: string): boolean {
  if (ctx.isAdmin) return false
  if (kind === 'callback') {
    const d = String(data ?? '')
    return !(d.startsWith('sl:') || d === 'm:menu' || d === 'm:bantuan')
  }
  const cmd = parseCommand(data)
  return cmd !== null && PESERTA_BLOCKED_COMMANDS.has(cmd.name)
}

function buttonKept(b: BotButton): boolean {
  // URL = tautan publik (deep-link daftar slot, Bagikan ke WhatsApp) — aman
  if (typeof b.url === 'string') return true
  if (typeof b.callback === 'string') return !shouldBlockForPeserta({ isAdmin: false }, 'callback', b.callback)
  return false // webApp tanpa url/callback → hanya alur panitia
}

function filterKeyboard(keyboard: BotKeyboard | undefined): BotKeyboard | undefined {
  if (!keyboard) return undefined
  const rows = keyboard.map((row) => row.filter(buttonKept)).filter((row) => row.length > 0)
  if (rows.length === 0) return undefined
  return [...rows, CONTACT_ROW] // peserta selalu punya jalur kontak admin
}

/** Ganti teks bantuan/menu versi panitia dengan versi peserta */
function filterText(text: string): string {
  if (text.startsWith('🤖 *Cara pakai bot skor:*')) return PESERTA_HELP_TEXT
  if (text.startsWith('🏆 *Menu utama*')) return PESERTA_MENU_TEXT
  // "Belum terhubung ke seri" tidak relevan untuk peserta — tampilkan menu peserta
  if (text.startsWith('❌ Chat ini belum terhubung')) return PESERTA_MENU_TEXT
  return text
}

/** Terapkan pembatas ke satu balasan bot (balasan admin diteruskan apa adanya) */
export function applyPesertaAccess(ctx: { isAdmin: boolean }, reply: BotReply): BotReply {
  if (ctx.isAdmin) return reply
  return {
    ...reply,
    text: filterText(reply.text),
    keyboard: filterKeyboard(reply.keyboard),
    after: reply.after?.map((extra) => applyPesertaAccess(ctx, extra)),
  }
}
