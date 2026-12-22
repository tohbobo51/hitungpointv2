// ============================================================
// DAFTAR SLOT ONLINE — lapisan Telegram.
// Alur peserta (tanpa hak admin, tanpa kode BIND):
//   menu 📝 Daftar Slot → pilih jadwal → ketik NamaTeam=NickPerwakilan
//   → QRIS + kode daftar → kirim foto bukti → admin Terima/Tolak.
// Dari grup, tombol jadwal adalah tautan yang membuka chat pribadi
// bot (t.me/<bot>?start=daftar_<idJadwal>) — data tim, QRIS, dan bukti
// pembayaran tidak pernah muncul di grup.
// Alur admin: bukti masuk → foto + data dikirim ke chat pribadi setiap
// ID di TELEGRAM_ADMIN_IDS → [✅ Terima] [❌ Tolak] (pilih alasan).
// Hanya keputusan pertama yang dihitung; pesan bukti di semua chat
// admin ikut diperbarui.
// Logika data ada di slot-service.ts (dipakai ulang bot WhatsApp nanti).
// ============================================================

import type { BotButton, BotContext, BotKeyboard, BotReply } from '@/lib/bot'
import { SessionError } from '@/lib/session-db'
import {
  REJECT_REASONS,
  addAdminNotice,
  attachProof,
  cancelRegistration,
  clearSlotFlow,
  decideRegistration,
  expireStaleRegistrations,
  findProofTargets,
  formatRupiah,
  formatWibTime,
  getRegistrationRecord,
  getSchedule,
  getSlotConfig,
  getSlotFlow,
  LATE_PROOF_WINDOW_MS,
  listMyRegistrations,
  listPendingVerifications,
  listSchedules,
  parseTeamInput,
  registerSlot,
  scheduleWhen,
  setQrisFileId,
  setSlotFlow,
  statusLabel,
  TEAM_INPUT_EXAMPLE,
  TEAM_INPUT_PLACEHOLDER,
  type ExpiredSlot,
  type RegisterSlotResult,
  type SlotRegistrationRecord,
  type SlotRegStatus,
  type SlotScheduleView,
} from '@/lib/slot-service'
import {
  editTelegramCaption,
  getBotUsername,
  getTelegramAdminIds,
  sendTelegramMessage,
  sendTelegramPhoto,
  textToTelegramHtml,
} from '@/lib/telegram'

/** Tombol callback_data maksimal 64 byte; teks tombol maksimal 64 karakter */
const BUTTON_TEXT_MAX = 64
/** Jumlah jadwal yang ditampilkan sekaligus */
const MAX_LIST = 8
const PRIVATE_ONLY =
  'Daftar slot dilakukan di chat pribadi bot. Di grup: tekan tombol jadwal di menu 📝 Daftar Slot.'
const TELEGRAM_ONLY = 'Fitur daftar slot saat ini baru tersedia lewat bot Telegram.'
const CANCEL_WORDS = new Set(['BATAL', 'BATALKAN', 'CANCEL'])
const SLOT_COMMANDS = new Set(['DAFTAR', 'SLOT', 'SLOTS', 'DAFTARSLOT', 'DAFTARSLOTONLINE'])

function row(...buttons: BotButton[]): BotButton[] {
  return buttons
}

function slotListButton(): BotButton {
  return { text: '📝 Daftar Slot', callback: 'sl:daftar' }
}

function menuButton(): BotButton {
  return { text: '« Menu', callback: 'm:menu' }
}

function statusButton(): BotButton {
  return { text: '🔎 Cek Status', callback: 'sl:status' }
}

function alert(toast: string, showAlert = true): BotReply {
  return { text: '', toast, showAlert, skipEdit: true }
}

/** Potong teks tombol sesuai batas Telegram (tambah … bila terpotong) */
function clip(text: string, max = BUTTON_TEXT_MAX): string {
  const chars = Array.from(text)
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : chars.join('')
}

function feeText(schedule: { fee: number }): string {
  return schedule.fee > 0 ? `Rp${formatRupiah(schedule.fee)}` : 'Gratis'
}

function isActive(status: SlotRegStatus): boolean {
  return status === 'MENUNGGU_BUKTI' || status === 'MENUNGGU_VERIFIKASI' || status === 'DITERIMA'
}

/** Bukti masih bisa dikirim: belum kirim bukti, atau baru kedaluwarsa (di bawah 24 jam) */
function canAcceptProof(record: SlotRegistrationRecord): boolean {
  if (record.status === 'MENUNGGU_BUKTI') return true
  return record.status === 'KEDALUWARSA' && Date.now() - record.updatedAt.getTime() <= LATE_PROOF_WINDOW_MS
}

function firstWordOf(text: string): string {
  const body = text.trim().replace(/^\//, '')
  const word = body.split(/\s/)[0] ?? ''
  const at = word.indexOf('@')
  return (at === -1 ? word : word.slice(0, at)).toUpperCase()
}

function statusIcon(status: SlotRegStatus): string {
  switch (status) {
    case 'MENUNGGU_BUKTI':
      return '⏳'
    case 'MENUNGGU_VERIFIKASI':
      return '🕐'
    case 'DITERIMA':
      return '✅'
    case 'DITOLAK':
      return '❌'
    case 'KEDALUWARSA':
      return '⌛'
    default:
      return '🚫'
  }
}

/** Satu baris status untuk peserta (tanpa data bukti pembayaran) */
function statusLine(r: SlotRegistrationRecord): string {
  const held = r.status === 'MENUNGGU_BUKTI' && r.heldUntil ? `, tahan sampai ${formatWibTime(r.heldUntil)} WIB` : ''
  const quota = r.overQuota ? ' (bukti di luar kuota: slot sudah penuh)' : ''
  const reason = r.status === 'DITOLAK' && r.rejectReason ? ` — alasan: ${r.rejectReason}` : ''
  return `${statusIcon(r.status)} ${r.scheduleCode} — *${r.teamName}*: ${statusLabel(r.status)}${held}${quota}${reason} (kode ${r.code})`
}

// ============================================================
// Kedaluwarsa: dihitung tiap kali data slot dibaca/ditulis
// ============================================================

async function expireAndNotify(): Promise<void> {
  await notifyExpiredSlots(await expireStaleRegistrations())
}

/** Beri tahu peserta yang waktu tahannya habis (Telegram saja; gagal kirim diabaikan) */
export async function notifyExpiredSlots(rows: ExpiredSlot[]): Promise<void> {
  for (const r of rows) {
    if (r.provider !== 'telegram') continue
    const text = [
      '⏰ Waktu transfer habis.',
      `Tim: ${r.teamName}`,
      `Jadwal: ${r.scheduleCode}, ${scheduleWhen(r)}`,
      '',
      'Slot dilepas karena bukti pembayaran tidak dikirim sebelum batas waktu.',
      'Kalau kamu SUDAH transfer: tetap kirim foto buktinya di chat ini (maksimal 24 jam) — bukti diteruskan ke admin. Kalau slot sudah terisi orang lain, keputusan tetap di admin.',
    ].join('\n')
    await sendTelegramMessage(r.chatId, textToTelegramHtml(text))
  }
}

// ============================================================
// Daftar jadwal & mulai daftar
// ============================================================

function scheduleButtonText(s: SlotScheduleView): string {
  return clip(`${s.code} — ${s.remaining > 0 ? `sisa ${s.remaining} dari ${s.maxSlots}` : 'PENUH'}`)
}

/**
 * Tombol satu jadwal. Di chat pribadi: tombol biasa (callback). Di grup:
 * tautan yang membuka chat pribadi bot dengan /start daftar_<idJadwal>,
 * sehingga data tim & bukti pembayaran tidak lewat grup.
 */
async function scheduleButton(s: SlotScheduleView, ctx: BotContext): Promise<BotButton | null> {
  const text = scheduleButtonText(s)
  if (ctx.isPrivate) return { text, callback: `sl:pil:${s.id}` }
  const username = await getBotUsername()
  if (!username) return null
  return { text, url: `https://t.me/${username}?start=daftar_${s.id}` }
}

export async function slotListReply(ctx: BotContext, toast?: string): Promise<BotReply> {
  if (ctx.provider !== 'telegram') return { text: TELEGRAM_ONLY, keyboard: [row(menuButton())], toast }
  await expireAndNotify()
  const schedules = await listSchedules({ onlyOpen: true })
  const config = await getSlotConfig()

  if (schedules.length === 0) {
    return {
      text: ['📝 *Daftar Slot*', '', 'Belum ada jadwal slot yang dibuka. Coba lagi nanti atau tanyakan ke admin.'].join('\n'),
      keyboard: [row(menuButton())],
      toast,
    }
  }

  const seriesNames = new Set(schedules.map((s) => s.tournamentName))
  const shown = schedules.slice(0, MAX_LIST)
  const lines = ['📝 *Daftar Slot* — pilih jadwalnya:', '']
  for (const s of shown) {
    lines.push(
      `• *${s.code}* — ${scheduleWhen(s)}` +
        (seriesNames.size > 1 ? ` (seri ${s.tournamentName})` : '') +
        ` — ${feeText(s)}` +
        (s.remaining > 0 ? ` — sisa ${s.remaining} dari ${s.maxSlots}` : ' — PENUH')
    )
  }
  if (schedules.length > MAX_LIST) lines.push(`(menampilkan ${MAX_LIST} dari ${schedules.length} jadwal)`)

  const buttons: BotButton[] = []
  let missingLink = false
  for (const s of shown) {
    const button = await scheduleButton(s, ctx)
    if (button) buttons.push(button)
    else missingLink = true
  }
  const keyboard: BotKeyboard = buttons.map((b) => [b])
  if (!ctx.isPrivate && missingLink) {
    lines.push('', '⚠️ Bot belum bisa membuat tombol ke chat pribadi. Buka chat pribadi bot ini (tekan nama bot → Kirim Pesan), lalu tekan 📝 Daftar Slot.')
  }
  lines.push(
    '',
    ctx.isPrivate
      ? `Cara daftar: pilih jadwal → ketik NamaTeam=NickPerwakilan → bayar lewat QRIS → kirim foto bukti. Slot belum memesan kuota sebelum pembayaran; bayar segera agar tidak kalah kuota.`
      : 'Tekan salah satu jadwal — bot membuka chat pribadi. Pendaftaran dan pembayaran dilakukan di chat pribadi, bukan di grup.'
  )
  if (ctx.isPrivate) keyboard.push(row(statusButton()))
  if (ctx.isPrivate && ctx.isAdmin) keyboard.push(row({ text: '🧾 Cek Pembayaran', callback: 'sl:cek' }))
  keyboard.push(row({ text: '🔄 Muat ulang', callback: 'sl:daftar' }, menuButton()))
  return { text: lines.join('\n'), keyboard, toast }
}

async function slotPickReply(ctx: BotContext, scheduleId: string): Promise<BotReply> {
  if (ctx.provider !== 'telegram') return { text: TELEGRAM_ONLY }
  if (!ctx.isPrivate) return alert(PRIVATE_ONLY)
  await expireAndNotify()
  const schedule = await getSchedule(scheduleId)
  const closedKeyboard: BotKeyboard = [row(slotListButton()), row(menuButton())]
  if (!schedule || schedule.status !== 'BUKA') {
    return {
      text: '❌ Jadwal ini sudah ditutup atau sudah tidak ada.\nLihat jadwal lain yang masih dibuka:',
      keyboard: closedKeyboard,
    }
  }
  const mine = (await listMyRegistrations(ctx.provider, ctx.chatId)).find(
    (r) => r.scheduleId === schedule.id && isActive(r.status)
  )
  if (mine) {
    return {
      text: [`ℹ️ Kamu sudah terdaftar di jadwal ini.`, '', statusLine(mine)].join('\n'),
      keyboard: [row(statusButton()), ...closedKeyboard],
    }
  }
  if (schedule.remaining <= 0) {
    return {
      text: `⛔ Slot jadwal *${schedule.code}* sudah PENUH (${schedule.maxSlots} dari ${schedule.maxSlots}).`,
      keyboard: closedKeyboard,
    }
  }
  const config = await getSlotConfig()
  await setSlotFlow(ctx.provider, ctx.chatId, { step: 'TIM', scheduleId: schedule.id })
  return {
    text: [
      `📝 *Daftar slot ${schedule.code}*`,
      `${scheduleWhen(schedule)} — biaya ${feeText(schedule)}`,
      '',
      'Ketik data tim dengan format:',
      `\`${TEAM_INPUT_PLACEHOLDER}\``,
      `Contoh: \`${TEAM_INPUT_EXAMPLE}\``,
      '',
      `Slot belum memesan kuota sebelum pembayaran; bayar segera agar tidak kalah kuota.`,
    ].join('\n'),
    forceReplyPlaceholder: TEAM_INPUT_PLACEHOLDER,
    skipEdit: true,
    toast: 'Ketik NamaTeam=NickPerwakilan',
    after: [
      {
        text: 'Kirim datanya sekarang. Kalau tidak jadi daftar, tekan tombol ini:',
        keyboard: [row({ text: '❌ Batal', callback: 'sl:batal' })],
      },
    ],
  }
}

async function registeredReply(record: SlotRegistrationRecord): Promise<BotReply> {
  const config = await getSlotConfig()
  const heldUntil = record.heldUntil ? formatWibTime(record.heldUntil) : '-'
  const lines = [
    '✅ *Data diterima!*',
    `Tim: ${record.teamName}`,
    `Perwakilan: ${record.representative}`,
    `Jadwal: ${record.scheduleCode}, ${scheduleWhen(record)}`,
    `Biaya: ${feeText(record)}`,
    `Kode daftar: ${record.code}`,
  ]
  if (config.merchantName) lines.push(`Merchant: ${config.merchantName}`)
  if (record.heldUntil) lines.push('', `⏳ Slot kamu ditahan sampai pukul ${heldUntil} WIB.`)
  if (config.hasQris) {
    lines.push('💳 Segera scan QRIS di atas dan transfer sesuai nominal.', '📸 Setelah itu kirim foto bukti pembayaran di chat ini.')
  } else {
    lines.push('💳 Admin belum mengunggah QRIS — hubungi admin untuk cara pembayaran, lalu kirim foto buktinya di chat ini.')
  }
  const keyboard: BotKeyboard = [
    row(statusButton()),
    row({ text: '❌ Batalkan Pendaftaran', callback: `sl:cancel:${record.id}` }),
  ]
  if (!config.hasQris) return { text: lines.join('\n'), keyboard }
  return {
    text: lines.join('\n'),
    keyboard,
    // QRIS statis milik admin (bukan payment gateway). Unggahan pertama
    // menghasilkan file_id yang dipakai ulang untuk pengiriman berikutnya.
    photo: { fileId: config.qrisFileId, dataUrl: config.qrisImage },
    onSent: async (sent) => {
      if (sent.fileId && !config.qrisFileId) await setQrisFileId(sent.fileId)
    },
  }
}

async function teamInputReply(ctx: BotContext, scheduleId: string, text: string): Promise<BotReply> {
  const parsed = parseTeamInput(text)
  if (!parsed.ok) {
    // Format salah: jelaskan dan minta ulang (alur tetap berjalan)
    return {
      text: [`⚠️ ${parsed.error}`, '', 'Ketik ulang datanya:'].join('\n'),
      forceReplyPlaceholder: TEAM_INPUT_PLACEHOLDER,
      skipEdit: true,
    }
  }
  const schedule = await getSchedule(scheduleId)
  if (!schedule || schedule.status !== 'BUKA') {
    await clearSlotFlow(ctx.provider, ctx.chatId)
    return {
      text: '❌ Jadwal ini sudah ditutup atau sudah tidak ada.\nLihat jadwal lain yang masih dibuka:',
      keyboard: [row(slotListButton()), row(menuButton())],
    }
  }
  let result: RegisterSlotResult
  try {
    result = await registerSlot({
      provider: ctx.provider,
      chatId: ctx.chatId,
      userId: ctx.senderId ?? ctx.chatId,
      userName: ctx.senderName,
      userHandle: ctx.senderHandle,
      scheduleId: schedule.id,
      teamName: parsed.value.teamName,
      representative: parsed.value.representative,
    })
  } catch (error) {
    if (error instanceof Error && error.name === 'SlotError') {
      await clearSlotFlow(ctx.provider, ctx.chatId)
      return {
        text: `⚠️ ${error.message}`,
        keyboard: [row(slotListButton()), row(statusButton()), row(menuButton())],
      }
    }
    throw error
  }
  await clearSlotFlow(ctx.provider, ctx.chatId)
  return await registeredReply(result.record)
}

// ============================================================
// Teks masuk: tautan /start, balasan ForceReply, perintah ketik
// ============================================================

/**
 * Tangani teks yang berhubungan dengan daftar slot. Mengembalikan null
 * bila teks itu bukan bagian alur slot, supaya pemroses bot biasa
 * melanjutkan (klasemen, match, dsb).
 */
export async function handleSlotText(ctx: BotContext, text: string): Promise<BotReply | null> {
  if (ctx.provider !== 'telegram') {
    return SLOT_COMMANDS.has(firstWordOf(text)) ? { text: TELEGRAM_ONLY } : null
  }
  const trimmed = text.trim()

  // 1) Tautan dari tombol grup: t.me/<bot>?start=daftar_<idJadwal>
  const deepLink = /^\/?start(?:@[A-Za-z0-9_]+)?\s+daftar_([A-Za-z0-9-]+)\s*$/i.exec(trimmed)
  if (deepLink?.[1]) return await slotPickReply(ctx, deepLink[1])

  const word = firstWordOf(trimmed)
  const isCommand = trimmed.startsWith('/') || CANCEL_WORDS.has(word)

  // Di grup tidak ada alur isian — hanya daftar jadwal (tombol tautan)
  if (!ctx.isPrivate || !ctx.senderId) {
    return SLOT_COMMANDS.has(word) ? await slotListReply(ctx) : null
  }

  const flow = await getSlotFlow(ctx.provider, ctx.chatId)

  // 2) Admin sedang menulis alasan penolakan
  if (flow?.step === 'ALASAN') {
    if (!ctx.isAdmin) {
      await clearSlotFlow(ctx.provider, ctx.chatId)
      return null
    }
    if (isCommand) {
      await clearSlotFlow(ctx.provider, ctx.chatId)
      return CANCEL_WORDS.has(word)
        ? { text: 'Penolakan dibatalkan — pendaftaran tetap menunggu pengecekan admin.' }
        : null
    }
    return await rejectWithReason(ctx, flow.registrationId ?? '', trimmed)
  }

  // 3) Peserta sedang mengisi NamaTeam=NickPerwakilan
  if (flow?.step === 'TIM') {
    if (isCommand) {
      await clearSlotFlow(ctx.provider, ctx.chatId)
      return CANCEL_WORDS.has(word)
        ? {
            text: '🚫 Pendaftaran slot dibatalkan. Ketuk 📝 Daftar Slot untuk mulai lagi.',
            keyboard: [row(slotListButton()), row(menuButton())],
          }
        : null
    }
    return await teamInputReply(ctx, flow.scheduleId ?? '', trimmed)
  }

  // 4) Perintah ketik: DAFTAR / SLOT — tanpa perlu terhubung sebagai admin
  if (SLOT_COMMANDS.has(word)) return await slotListReply(ctx)
  return null
}

// ============================================================
// Foto masuk: bukti pembayaran peserta
// ============================================================

/**
 * Foto dari chat pribadi = bukti pembayaran bila pengirim punya
 * pendaftaran yang menunggu bukti. Mengembalikan null bila bukan
 * (mis. admin mengirim screenshot papan skor) agar alur bot biasa jalan.
 */
export async function handleSlotProof(
  ctx: BotContext,
  photo: { fileId?: string | null; dataUrl?: string | null; asDocument?: boolean }
): Promise<BotReply | null> {
  if (ctx.provider !== 'telegram' || !ctx.isPrivate || !ctx.senderId) return null
  await expireAndNotify()

  let target: SlotRegistrationRecord | null = null
  const flow = await getSlotFlow(ctx.provider, ctx.chatId)
  if (flow?.step === 'BUKTI' && flow.registrationId) {
    const picked = await getRegistrationRecord(flow.registrationId)
    if (picked && picked.userId === ctx.senderId && canAcceptProof(picked)) target = picked
    else await clearSlotFlow(ctx.provider, ctx.chatId)
  }
  if (!target) {
    const targets = await findProofTargets(ctx.provider, ctx.chatId)
    if (targets.length === 0) {
      // Bukti kedua untuk pendaftaran yang buktinya sudah diterima jangan sampai
      // "jatuh" ke alur normal bot (misalnya terbaca sebagai input pertandingan).
      // Admin dibebaskan dari aturan ini agar tangkapan layar pertandingan tetap diproses.
      const waiting = (await listMyRegistrations(ctx.provider, ctx.chatId)).some(
        (r) => r.status === 'MENUNGGU_VERIFIKASI'
      )
      if (waiting && !ctx.isAdmin) {
        return {
          text: '⏳ Bukti pembayaran untuk pendaftaran ini sudah diterima dan sedang menunggu pengecekan admin. Tidak perlu mengirim bukti lagi. Kamu akan diberi tahu begitu admin selesai memeriksa.',
          keyboard: [row(statusButton()), row(menuButton())],
        }
      }
      return null
    }
    if (targets.length > 1) {
      return {
        text: '📸 Kamu punya lebih dari satu pendaftaran yang menunggu bukti. Pilih dulu pendaftaran yang sudah dibayar, lalu kirim ulang fotonya:',
        keyboard: [
          ...targets.map((t) => row({ text: clip(`${t.code} — ${t.teamName} (${t.scheduleCode})`), callback: `sl:bukti:${t.id}` })),
          row(statusButton()),
        ],
      }
    }
    target = targets[0] ?? null
  }
  if (!target) return null

  await clearSlotFlow(ctx.provider, ctx.chatId)
  let result
  try {
    result = await attachProof(
      target.id,
      { fileId: photo.fileId, dataUrl: photo.dataUrl, asDocument: photo.asDocument },
      { provider: ctx.provider, chatId: ctx.chatId, userId: ctx.senderId }
    )
  } catch (error) {
    if (error instanceof Error && error.name === 'SlotError') {
      return { text: `⚠️ ${error.message}`, keyboard: [row(statusButton()), row(menuButton())] }
    }
    throw error
  }

  const delivery = await notifyAdminsOfProof(result.record)
  const lines = ['🕐 *Bukti diterima*, menunggu pengecekan admin.']
  if (result.late) {
    lines.push(
      result.overQuota
        ? '⚠️ Slot untuk jadwal ini sudah terisi penuh orang lain. Bukti kamu tetap diteruskan ke admin.'
        : 'Slot kamu dipegang kembali.'
    )
  }
  if (delivery.sent === 0 && delivery.failed > 0) {
    lines.push(
      '⚠️ Bot belum bisa mengirim bukti ke admin (admin belum membuka chat bot). Bukti tetap tersimpan dan bisa dicek admin lewat website.'
    )
  }
  return { text: lines.join('\n'), keyboard: [row(statusButton()), row(menuButton())] }
}

// ============================================================
// Pesan bukti ke admin + putusan
// ============================================================

function adminActor(ctx: BotContext): string {
  const name = ctx.senderName?.trim()
  if (name) return ctx.senderHandle ? `${name} (@${ctx.senderHandle})` : name
  return ctx.senderHandle ? `@${ctx.senderHandle}` : (ctx.senderId ?? 'admin')
}

function requireAdmin(ctx: BotContext): BotReply | null {
  if (!ctx.isPrivate) return alert('Cek pembayaran dilakukan di chat pribadi bot (tempat bukti dikirim).')
  if (!ctx.isAdmin) return alert('Khusus admin — ID Telegram kamu harus ada di TELEGRAM_ADMIN_IDS.')
  return null
}

function adminNoticeKeyboard(r: SlotRegistrationRecord): BotKeyboard {
  return [
    row({ text: '✅ Terima', callback: `sl:ok:${r.id}` }),
    row({ text: '❌ Tolak', callback: `sl:no:${r.id}` }),
  ]
}

/** Caption pesan bukti untuk admin. Setelah putusan, baris putusan ditambahkan. */
function adminNoticeText(r: SlotRegistrationRecord): string {
  const who = [r.userName ?? '', r.userHandle ? `@${r.userHandle}` : '', `ID ${r.userId}`].filter(Boolean).join(' · ')
  const slotInfo = r.overQuota
    ? '⚠️ di luar kuota (slot sudah penuh saat bukti masuk)'
    : `slot ke-${r.slotNumber} dari ${r.maxSlots}`
  const lines = [
    '🧾 *Bukti pembayaran slot*',
    `Tim: ${r.teamName}`,
    `Perwakilan: ${r.representative}`,
    `Jadwal: ${r.scheduleCode}, ${scheduleWhen(r)}`,
    `Seri: ${r.tournamentName}`,
    `Biaya: ${feeText(r)}`,
    `Kode daftar: ${r.code}`,
    `Status: ${slotInfo}`,
    `Pendaftar: ${who}`,
    '',
    '⚠️ Cek mutasi rekening/QRIS dulu, bukti foto bisa dipalsukan.',
  ]
  if (r.status === 'DITERIMA') lines.push(`✅ DITERIMA oleh ${r.decidedBy ?? 'admin'}`)
  else if (r.status === 'DITOLAK') {
    lines.push(`❌ DITOLAK — ${r.rejectReason ?? '-'} (oleh ${r.decidedBy ?? 'admin'})`)
  } else if (r.status === 'DIBATALKAN') lines.push(`🚫 DIBATALKAN oleh ${r.decidedBy ?? 'admin'}`)
  return lines.join('\n')
}

/** Balasan berupa foto bukti + tombol Terima/Tolak (dipakai tombol "lihat bukti") */
function proofNoticeReply(r: SlotRegistrationRecord, adminChatId: string): BotReply {
  return {
    text: adminNoticeText(r),
    keyboard: adminNoticeKeyboard(r),
    photo: r.proofFileId
      ? { fileId: r.proofFileId, asDocument: r.proofAsDocument }
      : { dataUrl: r.proofImage },
    skipEdit: true,
    onSent: async (sent) => {
      await addAdminNotice(r.id, { chatId: adminChatId, messageId: sent.messageId })
    },
  }
}

/** Kirim bukti ke satu chat admin. false = admin belum membuka chat bot / gagal kirim. */
async function sendProofNotice(record: SlotRegistrationRecord, chatId: string): Promise<boolean> {
  if (!record.hasProof) return false
  const photo = record.proofFileId
    ? { fileId: record.proofFileId, asDocument: record.proofAsDocument }
    : { dataUrl: record.proofImage }
  const sent = await sendTelegramPhoto(chatId, photo, textToTelegramHtml(adminNoticeText(record)), adminNoticeKeyboard(record))
  if (!sent) return false
  await addAdminNotice(record.id, { chatId: String(chatId), messageId: sent.messageId })
  return true
}

/** Kirim bukti ke chat pribadi setiap admin (TELEGRAM_ADMIN_IDS). */
export async function notifyAdminsOfProof(record: SlotRegistrationRecord): Promise<{ sent: number; failed: number }> {
  let sent = 0
  let failed = 0
  for (const chatId of getTelegramAdminIds()) {
    if (await sendProofNotice(record, chatId)) sent += 1
    else failed += 1
  }
  return { sent, failed }
}

/**
 * Setelah putusan: perbarui caption di SEMUA pesan bukti admin (hanya
 * keputusan pertama yang terlihat), lalu beri tahu pesertanya.
 * Dipakai tombol Telegram dan panel web. Mengembalikan apakah pesan ke
 * peserta benar-benar terkirim — kegagalan kirim tidak boleh membatalkan
 * putusan yang sudah tersimpan, tapi admin perlu tahu.
 */
export async function notifySlotDecision(record: SlotRegistrationRecord): Promise<{ participantNotified: boolean }> {
  if (record.provider !== 'telegram') return { participantNotified: false }
  const when = `${record.scheduleCode}, ${scheduleWhen(record)}`
  let text: string
  if (record.status === 'DITERIMA') {
    text = [
      '🎉 Pembayaran diterima!',
      `Tim: ${record.teamName}`,
      `Jadwal: ${when}`,
      '',
      `Status: DITERIMA — tim kamu masuk Daftar Tim Resmi seri ${record.tournamentName}.`,
    ].join('\n')
  } else if (record.status === 'DITOLAK') {
    text = [
      '❌ Pembayaran ditolak.',
      `Tim: ${record.teamName}`,
      `Jadwal: ${when}`,
      `Alasan: ${record.rejectReason ?? '-'}`,
      '',
      'Slot dibuka kembali. Bila uang sudah kamu transfer, segera hubungi admin. Daftar ulang lewat tombol 📝 Daftar Slot.',
    ].join('\n')
  } else {
    text = [
      '🚫 Pendaftaran dibatalkan admin.',
      `Tim: ${record.teamName}`,
      `Jadwal: ${when}`,
      ...(record.rejectReason ? [`Keterangan: ${record.rejectReason}`] : []),
      '',
      'Bila ini keliru, hubungi admin. Daftar ulang lewat tombol 📝 Daftar Slot.',
    ].join('\n')
  }
  try {
    const caption = textToTelegramHtml(adminNoticeText(record))
    for (const notice of record.adminNotices) {
      await editTelegramCaption(notice.chatId, notice.messageId, caption, null)
    }
  } catch (error) {
    console.error('Memperbarui pesan bukti admin gagal:', error)
  }
  try {
    const sent = await sendTelegramMessage(record.chatId, textToTelegramHtml(text))
    return { participantNotified: Boolean(sent && typeof sent === 'object' ? (sent as { messageId?: unknown }).messageId : sent) }
  } catch (error) {
    console.error('Memberi tahu peserta slot gagal:', error)
    return { participantNotified: false }
  }
}

async function decideReply(
  ctx: BotContext,
  id: string,
  decision: 'TERIMA' | 'TOLAK',
  reason: string | undefined,
  via: 'notice' | 'picker'
): Promise<BotReply> {
  try {
    const { record } = await decideRegistration(id, decision, adminActor(ctx), reason)
    const { participantNotified } = await notifySlotDecision(record)
    const informed = participantNotified
      ? 'Peserta sudah diberi tahu.'
      : '⚠️ Peserta belum bisa dihubungi bot (mungkin belum menekan /start pada bot). Hubungi peserta secara manual.'
    const confirmation =
      decision === 'TERIMA'
        ? [
            `✅ Diterima: ${record.teamName} (kode ${record.code}).`,
            `Tim masuk Daftar Tim Resmi seri ${record.tournamentName}.`,
            informed,
          ].join('\n')
        : [
            `❌ Ditolak: ${record.teamName} (kode ${record.code}).`,
            `Alasan: ${record.rejectReason ?? '-'}`,
            `Slot dibuka kembali. ${informed}`,
          ].join('\n')
    if (via === 'picker') return { text: confirmation, toast: decision === 'TERIMA' ? 'Diterima' : 'Ditolak' }
    // Pesan yang ditekan adalah foto bukti — caption-nya sudah diperbarui di atas,
    // jadi konfirmasi dikirim sebagai pesan baru.
    return { text: '', skipEdit: true, toast: decision === 'TERIMA' ? 'Diterima' : 'Ditolak', after: [{ text: confirmation }] }
  } catch (error) {
    if (error instanceof Error && error.name === 'SlotError') return alert(error.message)
    if (error instanceof SessionError) {
      return alert(
        `${decision === 'TERIMA' ? 'Gagal menerima' : 'Gagal menolak'}: ${error.message} Pendaftaran tetap menunggu pengecekan — coba lagi setelahnya.`
      )
    }
    throw error
  }
}

async function rejectWithReason(ctx: BotContext, id: string, reason: string): Promise<BotReply> {
  const clean = reason.replace(/\s+/g, ' ').trim().slice(0, 200)
  if (clean.length < 2) {
    return {
      text: '⚠️ Alasan terlalu pendek. Tulis alasan singkat yang bisa dipahami peserta:',
      forceReplyPlaceholder: 'ALASAN PENOLAKAN',
      skipEdit: true,
    }
  }
  return await decideReply(ctx, id, 'TOLAK', clean, 'picker')
}

async function slotStatusReply(ctx: BotContext): Promise<BotReply> {
  if (!ctx.isPrivate) return alert('Cek status pendaftaran di chat pribadi bot.')
  await expireAndNotify()
  const mine = await listMyRegistrations(ctx.provider, ctx.chatId)
  if (mine.length === 0) {
    return { text: 'ℹ️ Belum ada pendaftaran slot dari chat ini.', keyboard: [row(slotListButton()), row(menuButton())] }
  }
  const lines = ['ℹ️ *Status pendaftaran kamu*:', '']
  const keyboard: BotKeyboard = []
  for (const r of mine) {
    lines.push(statusLine(r))
    if (r.status === 'MENUNGGU_BUKTI' && keyboard.length < 4) {
      keyboard.push(row({ text: clip(`❌ Batalkan ${r.teamName}`), callback: `sl:cancel:${r.id}` }))
    } else if (r.status === 'KEDALUWARSA' && canAcceptProof(r) && keyboard.length < 4) {
      keyboard.push(row({ text: clip(`📸 Kirim bukti — ${r.teamName}`), callback: `sl:bukti:${r.id}` }))
    }
  }
  keyboard.push(row(slotListButton()), row(menuButton()))
  return { text: lines.join('\n'), keyboard }
}

// ============================================================
// Pusat tombol daftar slot (callback_data berawalan "sl:")
//  • sl:daftar                 daftar jadwal yang dibuka
//  • sl:pil:<idJadwal>         pilih jadwal → minta NamaTeam=Nick
//  • sl:batal                  batalkan isian (peserta)
//  • sl:status                 status pendaftaran di chat ini
//  • sl:bukti:<idDaftar>       pilih pendaftaran untuk bukti yang akan dikirim
//  • sl:cancel / sl:cancelok   konfirmasi / batalkan pendaftaran sendiri
//  • sl:cek                    admin: bukti yang menunggu pengecekan
//  • sl:lihat:<idDaftar>       admin: kirim ulang bukti + tombol putusan
//  • sl:ok:<idDaftar>          admin: terima
//  • sl:no:<idDaftar>          admin: pilih alasan penolakan
//  • sl:nr:<idDaftar>:<kode>   admin: tolak dengan alasan (LAINNYA = tulis sendiri)
//  • sl:nobatal / sl:bataladmin  admin: batal memilih / menulis alasan
// ============================================================

export async function handleSlotButton(ctx: BotContext, parts: string[]): Promise<BotReply> {
  const action = parts[1] ?? ''
  const id = parts[2] ?? ''
  if (action === 'daftar') return await slotListReply(ctx, 'Daftar slot')
  if (ctx.provider !== 'telegram') return alert(TELEGRAM_ONLY)

  switch (action) {
    case 'pil':
      return await slotPickReply(ctx, id)

    case 'batal': {
      if (!ctx.isPrivate) return alert(PRIVATE_ONLY)
      await clearSlotFlow(ctx.provider, ctx.chatId)
      return {
        text: '🚫 Pendaftaran slot dibatalkan. Ketuk 📝 Daftar Slot untuk mulai lagi.',
        keyboard: [row(slotListButton()), row(menuButton())],
        toast: 'Dibatalkan',
      }
    }

    case 'status':
      return await slotStatusReply(ctx)

    case 'bukti': {
      if (!ctx.isPrivate) return alert(PRIVATE_ONLY)
      const record = await getRegistrationRecord(id)
      if (!record || record.userId !== ctx.senderId || record.chatId !== ctx.chatId) {
        return alert('Pendaftaran tidak ditemukan di chat ini.')
      }
      if (!canAcceptProof(record)) return alert(`Bukti tidak bisa dikirim: pendaftaran ini sudah berstatus ${statusLabel(record.status)}.`)
      await setSlotFlow(ctx.provider, ctx.chatId, { step: 'BUKTI', registrationId: id })
      return {
        text: [
          '📸 Kirim sekarang foto bukti pembayaran untuk:',
          `Tim: ${record.teamName}`,
          `Jadwal: ${record.scheduleCode}, ${scheduleWhen(record)}`,
          `Kode daftar: ${record.code}`,
        ].join('\n'),
        keyboard: [row(statusButton())],
        toast: 'Kirim foto buktinya',
      }
    }

    case 'cancel': {
      if (!ctx.isPrivate) return alert(PRIVATE_ONLY)
      const record = await getRegistrationRecord(id)
      if (!record || record.userId !== ctx.senderId) return alert('Pendaftaran tidak ditemukan.')
      if (record.status !== 'MENUNGGU_BUKTI') return alert(`Tidak bisa dibatalkan: pendaftaran ini sudah berstatus ${statusLabel(record.status)}.`)
      return {
        text: [
          '❌ Batalkan pendaftaran ini?',
          `Tim: ${record.teamName}`,
          `Jadwal: ${record.scheduleCode}, ${scheduleWhen(record)}`,
          'Slot langsung dibuka untuk peserta lain.',
        ].join('\n'),
        keyboard: [
          row({ text: '✅ Ya, batalkan', callback: `sl:cancelok:${id}` }),
          row({ text: 'Tidak jadi', callback: 'sl:status' }),
        ],
      }
    }

    case 'cancelok': {
      if (!ctx.isPrivate) return alert(PRIVATE_ONLY)
      try {
        await cancelRegistration(id, {
          kind: 'owner',
          provider: ctx.provider,
          chatId: ctx.chatId,
          userId: ctx.senderId ?? ctx.chatId,
        })
      } catch (error) {
        if (error instanceof Error && error.name === 'SlotError') return alert(error.message)
        throw error
      }
      await clearSlotFlow(ctx.provider, ctx.chatId)
      return {
        text: '🚫 Pendaftaran dibatalkan. Slot dibuka kembali untuk peserta lain.\nKetuk 📝 Daftar Slot bila mau daftar lagi.',
        keyboard: [row(slotListButton()), row(menuButton())],
        toast: 'Pendaftaran dibatalkan',
      }
    }

    // ---------- admin ----------
    case 'cek': {
      const denied = requireAdmin(ctx)
      if (denied) return denied
      await expireAndNotify()
      const pending = await listPendingVerifications(MAX_LIST)
      if (pending.length === 0) {
        return { text: '🧾 Tidak ada bukti pembayaran yang menunggu pengecekan.', keyboard: [row(menuButton())] }
      }
      const lines = ['🧾 *Bukti yang menunggu pengecekan* (terlama dulu):', '']
      const keyboard: BotKeyboard = []
      for (const r of pending) {
        const sentAt = formatWibTime(r.proofSentAt ?? r.createdAt)
        lines.push(
          `${r.overQuota ? '⚠️' : '•'} ${r.code} — ${r.teamName} (${r.scheduleCode}, seri ${r.tournamentName}) — bukti dikirim ${sentAt} WIB${r.overQuota ? ' — di luar kuota' : ''}`
        )
        keyboard.push(row({ text: clip(`🧾 ${r.code} — ${r.teamName}`), callback: `sl:lihat:${r.id}` }))
      }
      keyboard.push(row(menuButton()))
      return { text: lines.join('\n'), keyboard }
    }

    case 'lihat': {
      const denied = requireAdmin(ctx)
      if (denied) return denied
      const record = await getRegistrationRecord(id)
      if (!record || record.status !== 'MENUNGGU_VERIFIKASI') {
        return alert(record ? `Sudah diputuskan: ${statusLabel(record.status)}.` : 'Pendaftaran tidak ditemukan.')
      }
      return { text: '', skipEdit: true, toast: `Bukti ${record.code} dikirim`, after: [proofNoticeReply(record, ctx.chatId)] }
    }

    case 'ok': {
      const denied = requireAdmin(ctx)
      if (denied) return denied
      return await decideReply(ctx, id, 'TERIMA', undefined, 'notice')
    }

    case 'no': {
      const denied = requireAdmin(ctx)
      if (denied) return denied
      const record = await getRegistrationRecord(id)
      if (!record || record.status !== 'MENUNGGU_VERIFIKASI') {
        return alert(record ? `Sudah diputuskan: ${statusLabel(record.status)}.` : 'Pendaftaran tidak ditemukan.')
      }
      const keyboard: BotKeyboard = REJECT_REASONS.map((r) => row({ text: r.label, callback: `sl:nr:${id}:${r.code}` }))
      keyboard.push(row({ text: '« Kembali', callback: 'sl:nobatal' }))
      return {
        text: `Pilih alasan penolakan untuk kode ${record.code} (tim ${record.teamName}):`,
        keyboard,
        sendNew: true,
      }
    }

    case 'nr': {
      const denied = requireAdmin(ctx)
      if (denied) return denied
      const reasonCode = parts[3] ?? ''
      const reason = REJECT_REASONS.find((r) => r.code === reasonCode)
      if (!reason) return alert('Alasan tidak dikenal.')
      if (reason.code === 'LAINNYA') {
        // Admin menulis alasannya sendiri (balasan ForceReply)
        const record = await getRegistrationRecord(id)
        await setSlotFlow(ctx.provider, ctx.chatId, { step: 'ALASAN', registrationId: id })
        return {
          text: [
            `✍️ Tulis alasan penolakan untuk kode ${record?.code ?? id} (tim ${record?.teamName ?? '-'}).`,
            'Maksimal 200 karakter. Alasan ini diteruskan ke peserta.',
          ].join('\n'),
          forceReplyPlaceholder: 'ALASAN PENOLAKAN',
          skipEdit: true,
          toast: 'Tulis alasan penolakan',
          after: [
            {
              text: 'Atau tekan tombol ini untuk membatalkan:',
              keyboard: [row({ text: '❌ Batal', callback: 'sl:bataladmin' })],
            },
          ],
        }
      }
      return await decideReply(ctx, id, 'TOLAK', reason.label, 'picker')
    }

    case 'nobatal':
      return requireAdmin(ctx) ?? { text: 'Penolakan dibatalkan — pendaftaran tetap menunggu pengecekan admin.', keyboard: [] }

    case 'bataladmin': {
      const denied = requireAdmin(ctx)
      if (denied) return denied
      await clearSlotFlow(ctx.provider, ctx.chatId)
      return { text: 'Penolakan dibatalkan — pendaftaran tetap menunggu pengecekan admin.', keyboard: [] }
    }

    default:
      return alert('Tombol tidak dikenal.')
  }
}
