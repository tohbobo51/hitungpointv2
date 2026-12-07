// ============================================================
// Pembatas akses bot: peserta (bukan admin) hanya mendapat fitur
// Daftar Slot. Dipasang di route webhook Telegram & WhatsApp
// sehingga aturannya berlaku sama untuk kedua provider:
//   • Perintah panitia (klasemen, match, daftar tim, status, sesi,
//     bind/hapus/simpan, dll) ditolak SEBELUM sampai ke logika bot.
//   • Tombol yang bukan bagian alur Daftar Slot (sl:…) atau
//     navigasi menu/bantuan dibuang dari balasan — termasuk tombol
//     lama yang masih tertempel di pesan sebelumnya. Tombol URL
//     (tautan web/deep-link) tetap diizinkan karena hanya membuka
//     tautan publik.
//   • Teks bantuan/menu untuk peserta memakai versi singkat.
// Admin tidak terpengaruh sama sekali; pengecekan admin di dalam
// bot.ts & bot-slots.ts tetap berjalan (lapis kedua).
// ============================================================

import { parseCommand, type BotButton, type BotKeyboard, type BotReply } from '@/lib/bot'

/** Teks penolakan untuk peserta yang mencoba perintah panitia */
export const PESERTA_ADMIN_ONLY_TEXT = [
  '⛔ Perintah ini hanya untuk *admin*.',
  '• Di grup: kamu harus admin grup, ATAU ID Telegram-mu ada di env `TELEGRAM_ADMIN_IDS`.',
  '• Di chat pribadi: ID-mu harus ada di env `TELEGRAM_ADMIN_IDS` (isi lewat Vercel).',
  '• Ketik /id untuk melihat ID Telegram kamu.',
].join('\n')

/** Bantuan versi peserta — hanya fitur Daftar Slot; fitur panitia tidak diungkap */
export const PESERTA_HELP_TEXT = [
  '🤖 *Daftar Slot Turnamen*',
  '',
  '1. Tekan tombol 📝 *Daftar Slot* (atau ketik `/DAFTAR`).',
  '2. Pilih jadwal yang masih ada slotnya.',
  '3. Ketik `NamaTeam=NickPerwakilan` (contoh: `RRQ Hoshi=Budi07`).',
  '4. Bayar lewat QRIS yang dikirim bot, lalu kirim FOTO bukti transfer ke chat ini.',
  '5. Tunggu admin memverifikasi — kamu diberi tahu otomatis di chat ini.',
  '',
  '• Slot ditahan 30 menit sejak pendaftaran.',
  '• Tekan 🔎 Cek Status di menu 📝 Daftar Slot untuk melihat status pendaftaranmu.',
  '• Pendaftaran bisa dibatalkan selama bukti belum dikirim.',
  '',
  'Ketik `/id` untuk melihat ID Telegram kamu.',
].join('\n')

const PESERTA_MENU_TEXT = [
  '🏆 *Selamat datang!*',
  '',
  'Tekan tombol 📝 *Daftar Slot* di bawah untuk mendaftarkan timmu ke jadwal turnamen.',
].join('\n')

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

/** true = perintah teks yang tidak boleh dijalankan peserta */
export function pesertaCommandBlocked(text: string): boolean {
  const cmd = parseCommand(text)
  return cmd !== null && PESERTA_BLOCKED_COMMANDS.has(cmd.name)
}

/** true = tombol (callback) yang tidak boleh ditekan peserta */
export function pesertaCallbackBlocked(data: string): boolean {
  const d = String(data ?? '')
  return !(d.startsWith('sl:') || d === 'm:menu' || d === 'm:bantuan')
}

function buttonKept(b: BotButton): boolean {
  // URL = tautan publik (deep-link daftar slot, Bagikan ke WhatsApp) — aman
  if (typeof b.url === 'string') return true
  if (typeof b.callback === 'string') return !pesertaCallbackBlocked(b.callback)
  return false // webApp tanpa url/callback → hanya alur panitia
}

function filterKeyboard(keyboard: BotKeyboard | undefined): BotKeyboard | undefined {
  if (!keyboard) return undefined
  const rows = keyboard.map((row) => row.filter(buttonKept)).filter((row) => row.length > 0)
  return rows.length > 0 ? rows : undefined
}

/** Ganti teks bantuan/menu versi panitia dengan versi peserta */
function filterText(text: string): string {
  if (text.startsWith('🤖 *Cara pakai bot skor:*')) return PESERTA_HELP_TEXT
  if (text.startsWith('🏆 *Menu utama*')) return PESERTA_MENU_TEXT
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
