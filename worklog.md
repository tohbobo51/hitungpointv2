- /api/parse: menerima rosterTeams + aliases; prompt AI diberi aturan nama pemain → nama tim; validasi server-side memakai matchRosterEntry.
- Admin panel: kartu Daftar Tim Resmi mendukung format NamaTim=Perwakilan, badge jumlah tim+pemain, tombol "Bangun dari Screenshot (AI)" (langsung mengisi & menyimpan daftar). Alias tetap untuk nama tim singkat.
- Scorer page & backup JSON ikut membawa nama pemain.
- Uji: 26/26 test pencocokan roster lulus (scripts/test_roster.ts), DDL divalidasi 2x berjalan dengan PGlite (idempoten, text[] & enum bekerja), tsc & eslint bersih, next build sukses.

Stage Summary:
- Bug produksi: kolom/tabel yang hilang diperbaiki otomatis saat deploy; error Gemini 503 kadir retry + pesan benar.
- Daftar tim resmi: bisa diketik "NamaTeam=Perwakilan" atau dibangun dari screenshot; AI papan skor otomatis mengubah nama player menjadi nama tim.

---
Task ID: 7
Agent: Super Z (main agent)
Task: Batch 7 fitur — bot WhatsApp/Telegram, statistik pemain & MVP, soft delete + restore match, deteksi screenshot duplikat (hash), notifikasi real-time SSE, grafik tren poin, koreksi nama otomatis dari riwayat.

Work Log:
- Skema: Match.deletedAt/deletedBy (soft delete), TeamResult.playerKills (JSONB kill per pemain), TeamAlias.source ('manual'|'otomatis'), tabel baru ScreenshotHash, BotBinding, BotPairing, BotPending → semua masuk SCHEMA_SQL idempoten (validasi 2x berjalan via PGlite) + Drizzle + Prisma.
- src/lib/match-service.ts: logika simpan match diekstrak dari /api/matches agar dipakai web & bot. Fitur: resolusi alias/roster/nama pemain, penolakan hasil identik antar match (signature rank+tim+kill, 409 konfirmasi), belajar alias otomatis (source 'otomatis', batas 150/seri), restore saat match terhapus disimpan ulang, softDeleteMatch/restoreMatch + log RESTORE.
- src/lib/parse-service.ts: inti parsing Gemini dipisah dari route (dipakai web & bot). Prompt baru mengekstrak kill per pemain (players[]) → total kill tim dihitung ulang server dari jumlah pemain. /api/parse: terima tournamentId+matchNumber, hash SHA-256 tiap gambar → deteksi + catat ScreenshotHash (respons duplicates[]), belajar alias otomatis (matchedBy player / skor >=0.95), respons learned.
- Bot: src/lib/bot.ts + webhook /api/bot/telegram & /api/bot/whatsapp (Cloud API, GET verifikasi hub.challenge) + /api/bot/pairing (kode 6 digit, 15 menit). Alur: BIND kode → kirim 1-2 screenshot → AI parse → saveMatch otomatis (nomor otomatis/caption `SIMPAN N`) → balasan ringkasan kill/TP + peringatan tim asing. Env: TELEGRAM_BOT_TOKEN (+TELEGRAM_WEBHOOK_SECRET), WHATSAPP_TOKEN+WHATSAPP_PHONE_NUMBER_ID+WHATSAPP_VERIFY_TOKEN. Proses async via after().
- Real-time: /api/stream (SSE, polling signature murah tiap 4s, lifetime 45s auto-reconnect) → halaman publik kini refetch hanya saat ada perubahan; fallback polling 15s; badge "Real-time" saat live.
- Statistik: tab publik baru "Statistik & MVP" (stats-panel.tsx) — MVP pemain (top 3 + tabel), MVP tiap match, konsistensi tim (σ posisi), head-to-head W-L-T + selisih TP; data kill per pemain dari TeamResult.playerKills; edit match dari web mempertahankan playerKills lama.
- Grafik: tab publik "Grafik Tren Poin" (trend-chart.tsx, recharts) — poin kumulatif per tim per match, toggle 8 besar/semua.
- Admin panel: kartu Bot WhatsApp/Telegram (kode pairing + countdown + salin), kartu Match Terhapus (daftar + Pulihkan), toast peringatan screenshot duplikat & alias dipelajari; /api/tournaments & /api/standings kini mengecualikan match terhapus.
- Uji: tsc & eslint bersih, DDL idempoten tervalidasi PGlite (kolom JSONB bekerja), next build sukses, 26/26 test roster lulus.

Stage Summary:
- Panitia bisa input skor dari chat (bot), match ganda terdeteksi sebelum tersimpan, salah hapus bisa dipulihkan, klasemen live tanpa refresh, tren poin & MVP tampil publik.
- Env opsional untuk bot: TELEGRAM_BOT_TOKEN / WHATSAPP_TOKEN+WHATSAPP_PHONE_NUMBER_ID (tanpa itu fitur bot menampilkan panduan, fitur lain tetap jalan).

Task ID: 8
Agent: Super Z (main agent)
Task: AI lebih teliti (kunci ke daftar tim resmi), hapus fitur alias team, kolom Nama Tim review lebih lebar di HP, perintah bot baru (/daftarteamresmi dll).

Work Log:
- src/lib/roster.ts: fitur alias dihapus total (RosterAlias, parseAliasLines, parameter aliases). Tambahan matchRosterRow(): mencocokkan SATU baris papan skor lewat label baris ATAU daftar nama pemain yang terbaca AI (kecocokan lewat pemain jauh lebih pasti daripada teks label). Containment rule diperketat dari 3 ke 4 karakter agar placeholder "TIM ?" tidak sembarangan dicocokkan ke tim "TIM xxx" mana pun.
- src/lib/parse-service.ts: prompt diperketat — setiap baris WAJIB dipetakan ke salah satu tim daftar resmi (lewat nama tim ATAU pemainnya), dilarang mengarang nama baru, ejaan simbol/typo harus mengikuti ejaan resmi ("SPIDERMAN`" → "SPIDERMAN"), baris yang tak teridentifikasi ditulis "TIM ?", satu tim hanya boleh sekali, jumlah baris maksimal sebanyak tim di daftar. Validasi server memakai matchRosterRow; dua baris yang terpetakan ke tim resmi yang sama: baris rank terkecil dipertahankan, sisanya ditandai ulang unknown agar diperiksa admin. Daftar resmi diberitahu jumlah timnya di prompt (maks N baris).
- src/lib/match-service.ts: PENGAMAN DAFTAR RESMI — bila seri punya daftar tim resmi, menyimpan match dengan tim di luar daftar kini DITOLAK (422) dengan pesan daftar tim bermasalah; inilah pengaman utama agar klasemen tidak bisa berisi lebih dari 12 tim karena salah baca AI. Belajar alias otomatis dihapus.
- Alias dihapus dari seluruh alur: /api/parse (learnAliases), /api/tournaments/[id]/aliases (file dihapus), backup JSON (version 2, tanpa alias), bot, admin panel (kartu Alias Nama Tim + state + toast "dipelajari"), drizzle (tabel TeamAlias), Prisma (model TeamAlias), SCHEMA_SQL kini DROP TABLE IF EXISTS "TeamAlias" (tervalidasi idempoten 2x via PGlite; tabel lama otomatis dibuang saat deploy).
- UI review (scorer/page.tsx + admin-panel.tsx): input nama tim/kill/rank lebih besar di HP (h-10, text-base agar tidak zoom di iOS), kolom PP/KP yang hanya turunan disembunyikan di layar <sm, lebar kolom Rank/Kill/TP dipangkas — kolom Nama Tim jadi jauh lebih lega, tetap nyaman di desktop.
- Bot (src/lib/bot.ts): perintah baru DAFTARTEAMRESMI (daftar tim resmi + pemain), KLASAMEN (klasemen sementara dari match tersimpan), MATCH (daftar match tersimpan + isi), HAPUS <nomor> (soft delete, bisa dipulihkan admin di website), BANTUAN/HELP/START; HELP_TEXT diperbarui; formatSummary kini memakai placementPoint matriks resmi yang sama dengan website.
- Uji: tsc & eslint bersih, next build sukses, test roster 31/31 lulus (termasuk kasus nyata: "henz emgees`", "acaaa†", "NEXUS★STAR〰", label "TIM ?" + pemain), SCHEMA_SQL idempoten (PGlite 2x, TeamAlias tidak ada setelah migrasi).

Stage Summary:
- Salah baca AI tidak lagi bisa menambah tim baru di seri berdaftar resmi: AI dipaksa memetakan ke 12 tim resmi, dan kalau tetap ada nama asing, penyimpanan ditolak dengan pesan yang jelas (bot atau web).
- Klasemen tidak akan lagi memunculkan tim ganda seperti SPIDERMAN vs SPIDERMAN` atau henz emgees dua kali.
- Panel admin lebih ramping (alias dihapus), input review jauh lebih nyaman di HP, dan panitia bisa cek daftar resmi/klasemen/riwayat langsung dari chat bot.

Task ID: 9
Agent: Super Z (main agent)
Task: AI makin teliti (strip simbol sulit + kenali tim lewat komposisi rekan setim + auto-seed roster), perintah bot ADDDAFTARTEAM (manual + gambar/AI), poster rekap edisi baru (champion FF-style, kotak PP/K/TP, detail M1-Mn, Total TP/TK, legenda baru).

Work Log:
- src/lib/roster.ts: sanitizeTeamLabel() — buang emoji & simbol sulit dari nama hasil bacaan AI ("acaaa'🗿"→"acaaa", "SPIDERMAN`"→"SPIDERMAN", "NEXUS★STAR〰"→"NEXUS STAR"); dipakai di parse-service (nama tim + nama pemain), match-service (nama + pemain saat simpan), dan matchRosterEntry (semua pencocokan). matchRosterByComposition() baru — kenali tim dari KOMPOSISI rekan setim: >=1 kecocokan kuat (nama persis/mengandung >=4 huruf) atau >=2 kemiripan (>=0.85) → baris milik tim itu; inilah yang membuat "acaaa☂" (match 1) dan "acaaa†" (match 2) dikenali SATU tim karena rekan setimnya sama. matchRosterRow kini: label → pemain satu-satu → komposisi.
- src/lib/parse-service.ts: rawName & players disanitasi; dedupe antar-baris lewat irisan rekan setim (>= 2 pemain sama = baris kedua ditandai unknown, bukan tim baru). parseRosterFromImages() diekstrak agar dipakai admin panel DAN bot; prompt daftar tim juga melarang emoji/simbol sulit.
- src/lib/match-service.ts: saat simpan, nama yang belum cocok dicoba lewat komposisi rekan setim lalu kemiripan longgar 0.85 (varian simbol). PESAN ERROR DUPLIKAT diperjelas (sebut rank & nama kedua baris). AUTO-SEED: bila seri belum punya Daftar Tim sama sekali, tim + rekan setim di match pertama otomatis jadi daftar awal → match berikutnya langsung dikenali (ejaan/komposisi) dan tim di luar daftar ditolak (422) supaya klasemen tidak bisa >12 tim lagi.
- src/lib/bot.ts: perintah ADDDAFTARTEAM (juga ADDTEAM/TAMBAHDAFTARTEAM) — teks multi-baris `NamaTeam=Pemain1, Pemain2` dengan spasi bebas ("NamaTeam = Contoh"), 2 kata tanpa "=" ("NamaTeam Contoh" → tim+pemain), dan nama saja; upsert (tim lama diperbarui, tidak dihapus). Kirim GAMBAR daftar tim ber-caption ADDDAFTARTEAM → dibaca AI otomatis (parseRosterFromImages). DAFTARTEAMRESMI & BANTUAN diperbarui; bila daftar kosong, bot mengarahkan isi daftar dulu supaya pembacaan AI terkunci ke tim resmi.
- Poster (components/tournament/poster.tsx + page.tsx + scorer/page.tsx): kotak champion diberi ornamen FF-style (👑 + 🔥 CHAMPION 🔥 + pita BOOYAH!); angka podium kini kotak berlabel PP/K/TP (12/21/33); tabel klasemen: kolom R dihapus, diganti chip DETAIL PER MATCH M1..Mn berisi PP/K/TP per tim (chip membungkus rapi bila match >4); kolom TP (Total Akumulasi Poin M1–Mn) + TK (Total Kill); keterangan bawah tabel dan legenda diganti: PP : Point Placement · K : Kill · TP : Total Point · TK : Total Kill.
- Uji: test roster 48/48 lulus (termasuk sanitasi simbol & komposisi rekan setim dari kasus nyata user), tsc & eslint bersih, next build sukses.

Stage Summary:
- Salah baca AI tidak lagi menambah tim baru: nama disanitasi dari simbol, tim dikenali dari rekan setimnya, dan (setelah daftar ada — otomatis dari match pertama atau isi ADDDAFTARTEAM) tim di luar daftar ditolak.
- Panitia bisa mengelola Daftar Tim Resmi langsung dari chat (teks manual dengan spasi bebas, atau gambar dibaca AI).
- Poster rekap jauh lebih informatif: per-match PP/K/TP per tim, total akumulasi TP & TK, dan kotak champion bergaya Free Fire.

Task ID: 10
Agent: Super Z (main agent)
Task: Poster kedua (template gambar FF "Fast Tournament") — file poster.tsx + template dari user dijadikan Poster 2, keterangan disamakan dengan Poster 1 (PP/K/TP, TP/TK, legenda).

Work Log:
- Template user (1536x2752) di-resize ke 1438x2576 -> public/poster-template.jpg.
- Komponen baru src/components/tournament/poster-template.tsx (export RecapPosterTemplate): menggambar semua teks di <canvas> di atas template gambar (Anton + Roboto Condensed via next/font, aman untuk html2canvas).
- KALIBRASI ULANG koordinat ke grid template asli (mock render PIL diverifikasi visual): kolom match dipusatkan tepat di kolom grid (597/767/942), TOTAL AKUMULASI membentang kolom 4-5 (x 1215), header strip y 1272, nama turnamen di pita emas kosong y 314 (sebelumnya menimpa judul template), legenda di kotak bawah y 2437/2479, podium PP/K/TP di atas dua kotak statistik.
- KETERANGAN DISAMAKAN DENGAN POSTER 1 (permintaan user): header per match "PP / K / TP" (bukan "R / K / TP"), isi sel per match = placementPoint / kills / totalPoint; kolom total "TP / TK" = totalPoints / kills (tanpa R/KP); podium juara menampilkan label "PP / K / TP" + nilai pp/k/tp; sub-judul "Total Akumulasi TP (M1-Mn) dan TK (Total Kill)"; legenda dua baris: "PP : Point Placement  K : Kill" dan "TP : Total Point  TK : Total Kill".
- UI: dialog pratinjau di halaman publik kini punya pilihan "Poster 1 - Klasemen" / "Poster 2 - Template FF" (unduh sesuai tab aktif, nama file ...-klasemen/-template); halaman scorer mendapat tombol kedua "Download Poster FF" (rekap klasemen tetap tersedia); kedua poster dirender tersembunyi untuk ekspor.
- Uji: tsc & eslint bersih, next build sukses (font Google termuat saat build), kalibrasi diverifikasi lewat mock render.

Task ID: 11
Agent: Super Z (main agent)
Task: Posisi Poster 2 diambil dari file teruji user + fitur "Bagikan ke WhatsApp".

Work Log:
- POSISI POSTER 2 = file teruji user (poster-template.tsx.txt) persis: kolom match x 623/836/1053 (maxW 192/190/202), total x 1281 (maxW 208), textBaseline 'middle' (bukan perhitungan baseline alphabetic), header kolom pendek "M1/M2/M3", sub-judul di-uppercase. Sebelumnya saya menggeser kolom ke 597/767/942 hasil kalibrasi mock — kembali ke angka teruji user karena itu yang sudah divalidasi langsung di atas template.
- Data live tetap dipetakan ke posisi teruji itu: header per match tetap "PP / K / TP", sel = placementPoint/kills/totalPoint, total "TP / TK", podium PP/K/TP, legenda PP/K/TP/TK.
- FITUR BARU "Bagikan ke WhatsApp": komponen src/components/tournament/whatsapp-share.tsx — sekali tekan membuka dialog berisi teks siap kirim: nama turnamen, juara 1-3 (medali + nama tim + total poin + TK), jumlah match, dan link sesi (?sesi=<id>, deep-link yang sudah didukung halaman klasemen). Teks bisa diedit di textarea, tombol "Salin Teks" (clipboard) dan "Kirim ke WhatsApp" (wa.me/?text=...).
- Tombol ditambahkan di banner "Rekap Klasemen Siap" halaman publik dan halaman scorer (di samping tombol download).
- Lint: set-state-in-effect dihindari dengan pola resmi React reset-state-saat-props-berubah (draft direset setiap dialog dibuka).
- Uji: tsc & eslint bersih, next build sukses.

Task ID: 12
Agent: Super Z (main agent)
Task: Tahap 1 (bot Telegram) — hak akses admin, konfirmasi sebelum simpan (draf + tombol), menu utama, aturan tombol yang aman, tombol "Bagikan ke WhatsApp", webhook terkendali.

Work Log:
- KEAMANAN: semua perintah/tombol pengubah data (BIND, UNBIND, HAPUS, SIMPAN, BATAL, ADDDAFTARTEAM, kirim screenshot hasil match, tombol Simpan/Batal/Ganti nomor/Hapus) wajib ADMIN. Admin = ID di env TELEGRAM_ADMIN_IDS, admin grup terhubung (getChatMember di-cache 60 detik), atau admin anonim (sender_chat = chat / GroupAnonymousBot). Dicek ULANG saat tombol ditekan. Perintah /id menampilkan ID Telegram pengirim + ID chat.
- PERINTAH: /klasemen & /klasamen diterima; /perintah@NamaBot dengan argumen (/bind@NamaBot KODE) dikenali (parseCommand di src/lib/bot.ts); edited_message diabaikan di route (tidak menjalankan ulang perintah).
- FORMAT: Telegram memakai parse_mode HTML — teks di-escape (escapeHtml) dulu lalu *tebal*→<b> dan `kode`→<code> (src/lib/telegram.ts textToTelegramHtml); nama tim/pemain tak bisa jadi HTML. WhatsApp tetap teks polos tanpa tag HTML.
- WEBHOOK: TELEGRAM_WEBHOOK_SECRET WAJIB (route 503/401 tanpa itu). Tombol "Pasang Webhook Telegram" di panel admin (khusus admin) → POST /api/bot/telegram/webhook → setWebhook dengan secret_token + allowed_updates ["message","callback_query"] + setMyCommands (menu perintah).
- KONFIRMASI SEBELUM SIMPAN: screenshot tidak lagi langsung masuk klasemen. Hasil bacaan AI disimpan sebagai draf di tabel BARU "BotDraft" (tambah-saja; 12 kolom; indeks provider/chat/status + tournament/status) lalu bot menampilkan ringkasan + tombol [✅ Simpan] [❌ Batal] [🔢 Ganti nomor] [✏️ Edit di web]. Draf kedaluwarsa 15 menit (dicek saat dibaca/ditekan; status KEDALUWARSA). Ganti nomor: picker per halaman 12 nomor, nomor terisi ditandai ⚠️ + peringatan timpa yang harus dikonfirmasi. SIMPAN ketik: tolak nomor terisi (arahkan ke tombol), nomor bebas langsung simpan.
- Edit di web: halaman /bot/draft/[id] (wajib login admin, ada form login kecil) + API GET/POST /api/bot/draft/[id] (klaim atomik AKTIF→TERSIMPAN; gagal simpan membuka draf lagi). Tombol web_app hanya untuk chat pribadi; di grup pakai tombol url.
- ATURAN TOMBOL: callback_query selalu dijawab answerCallbackQuery (sekali per id); callback_data pendek (<64 byte, hanya ID draf/aksi); dobel tekan dicegah dengan klaim atomik UPDATE ... WHERE status='AKTIF' RETURNING; tombol dari pesan/chat lain ditolak (pencocokan messageId + chatId); setelah diproses pesan diedit dan tombolnya dihapus/diganti.
- MENU UTAMA (/start /menu /bantuan): [🏆 Klasemen] [📄 Match] [📋 Daftar Tim] [ℹ️ Status] [🗑️ Hapus Match] [❓ Bantuan]; Hapus Match dua langkah dengan konfirmasi [Ya, hapus] [Batal]; perintah ketik tetap berfungsi.
- SHARE: pembuat teks WhatsApp dipindah ke src/lib/share-text.ts (dipakai web whatsapp-share.tsx DAN bot). Tombol [📤 Bagikan ke WhatsApp] muncul di bawah klasemen dan setelah match disimpan → URL pendek /api/share?t=<id> yang redirect ke wa.me/?text=... (juara 1-3, total poin, link sesi ?sesi=<id>).
- Uji: tsc & eslint bersih, next build sukses. Simulasi penuh (PGlite sebagai Postgres via wire + Telegram/Gemini mock): 85/85 PASS — alur 2 gambar→draf→Simpan, tolak bukan admin (teks & tombol & foto), tekan dua kali ditolak, klaim atomik (rebutan), draf kedaluwarsa, ganti nomor + peringatan timpa, hapus match dua langkah, /klasamen@NamaBot, /id, ADDDAFTARTEAM admin-only, callback ≤64 byte, edited_message & webhook secret (statik route).
- Keamanan repo: kredensial admin lama dihapus dari worklog (Task 1 & 4) tanpa menyalin isinya; ADMIN_PASSWORD wajib diganti karena riwayat git masih menyimpannya.

Task ID: 13
Agent: Super Z (main agent)
Task: Bind banyak sesi (seri) di satu chat bot + pemilih seri aktif lewat tombol.

Work Log:
- DATABASE (tambah-saja): tabel BARU "BotChatSession" (8 kolom: id, provider, chatId, tournamentId, active, addedBy, removedAt, createdAt) — satu baris = satu seri yang pernah terhubung ke satu chat; melepas seri hanya mengisi removedAt (baris tidak dihapus). Tepat satu seri aktif per chat dijaga dua lapis: kunci antrean per chat (pg_advisory_xact_lock) di setiap transaksi + indeks unik parsial BotChatSession_active_key (WHERE active = true). Tabel LAMA BotBinding tidak diubah/dihapus; isinya disalin satu kali ke tabel baru saat chat itu pertama dipakai setelah rilis (src/lib/bot-sessions.ts).
- Skema ada di 4 tempat: prisma/schema.prisma, src/lib/session-db.ts, src/lib/schema-bootstrap.ts (CREATE ... IF NOT EXISTS, dijalankan saat server start), migrations/20251205_bind_banyak_sesi.sql (untuk dijalankan manual di Neon bila perlu + query pengecekan).
- LOGIKA (src/lib/bot-sessions.ts): listChatSessions (seri terhubung, terbaru di atas; memperbaiki sendiri bila seri aktif tidak tepat satu, mis. seri aktif dihapus dari website), getActiveSession, addChatSession, setActiveSession, removeChatSession (melepas seri aktif → seri lain terbaru otomatis aktif), removeAllChatSessions, activateNthSession (untuk perintah ketik /SESI n).
- SEMUA perintah/tombol bot kini memakai SERI AKTIF: klasemen, daftar match, daftar tim, screenshot→draf, Simpan/Batal, Hapus Match, ADDDAFTARTEAM. SIMPAN/BATAL ketik hanya menyentuh draf seri aktif (draf seri lain tetap bisa disimpan lewat tombolnya). Buffer screenshot yang menunggu dibuang setiap kali seri aktif berganti/ditambah/dilepas supaya tidak tercampur antar-seri.
- PEMILIH SERI (tombol): baris pertama menu = tombol "🗂️ Seri aktif: <nama>" (callback s:pick) → daftar semua seri (ikon status 🟢 berlangsung / 🔵 akan datang / 🏁 selesai, tanda ✅ pada seri aktif, jumlah match), 8 seri per halaman. Admin juga mendapat [➕ Tambah seri] [🗑️ Lepas seri]. Tambah seri: tombol [✏️ Kirim kode pairing] mengirim pesan baru dengan ForceReply (placeholder "KODE PAIRING"); route mengenali balasan ke pesan itu sebagai perintah BIND (hanya balasan ke pesan dari bot). Lepas seri: pilih seri → konfirmasi [Ya, lepas] [Batal]; ada juga "Lepas SEMUA seri" (konfirmasi). Hak admin dicek ulang setiap tombol ditekan; nama seri dipotong dan callback_data dibatasi 64 byte.
- PERINTAH KETIK: /sesi (daftar seri; di WhatsApp tanpa tombol = daftar bernomor), /SESI n (pakai seri ke-n, khusus admin), /UNBIND (Telegram: buka daftar lepas; WhatsApp: putus semua seperti sebelumnya), /UNBIND n, /UNBIND SEMUA. Kode pairing menerima huruf kecil, spasi/tanda baca, dan bentuk "/BIND KODE". /status menampilkan seri aktif + semua seri yang terhubung.
- ROUTE: POST /api/bot/pairing menolak ID seri yang tidak ada (404) supaya chat tidak bisa terhubung ke "seri hantu". Daftar perintah bot Telegram ditambah /sesi dan /bind. Teks kartu Bot di panel admin web diperbarui.
- Uji: tsc & eslint bersih, next build sukses. Simulasi (PGlite sebagai Postgres via wire + Telegram/Gemini mock): 168/168 PASS untuk fitur ini + 85/85 PASS regresi Tahap 1 — chat lama tetap terhubung, BIND 3 seri, kode salah/kedaluwarsa/dipakai ulang, perintah mengikuti seri aktif, buffer tidak tercampur, pemilih seri (ikon, halaman, nama panjang, batas 64 byte), ForceReply, hak akses anggota biasa, lepas satu/semua seri, draf seri yang dilepas dibatalkan, race BIND bersamaan + kode sama dipakai bersamaan, indeks unik menolak 2 seri aktif, perbaikan otomatis, seri yang dihapus dari website, skema di 4 tempat + migrasi idempoten.
- Belum diuji: pengiriman ke Telegram asli (tampilan ForceReply & tombol di aplikasi), Vercel/Neon asli, dan race di banyak backend Postgres sungguhan (PGlite menjalankan transaksi satu per satu).

## Task ID: 14 — Daftar Slot Online (Tahap 2) + bind banyak sesi (Tahap 1b)

Tanggal: 2026-12-05
Branch: tahap2-daftar-slot (di atas tahap1b-bind-banyak-sesi). Belum di-merge.

- Tabel baru: "SlotConfig", "SlotSchedule", "SlotRegistration", "SlotFlow" (prisma, drizzle, schema-bootstrap, migrations/20251205_daftar_slot.sql).
- Bot Telegram: tombol 📝 Daftar Slot, pilihan jadwal, ForceReply "NamaTeam=Nick", tahan slot 30 menit, QRIS statis, bukti pembayaran, Terima/Tolak dari chat pribadi admin, Cek Status, Batalkan Pendaftaran.
- Web admin: panel "Daftar Slot Online" (jadwal, QRIS, pendaftar, Terima/Tolak) di src/components/tournament/slot-admin.tsx + /api/admin/slots/*.
- Database hanya bertambah; tidak ada db:push / db:reset.

## Task ID: 15 — Push ke GitHub + deploy produksi (Tahap 1, 1b, 2)

Tanggal: 2026-12-06

- Push ke GitHub dilakukan via GitHub API (plugin GitHub, akun tohbobo51) per batch file. Isi file identik dengan commit lokal 87f8358 (Tahap 1) / 58d1832 (Tahap 1b) / 61b7efa (Tahap 2), tetapi SHA commit di GitHub berbeda karena dibuat ulang lewat API. Riwayat asli 3 commit tetap tersimpan di download/tahap1-sampai-tahap2.bundle.
- Setelah push: PR tahap2-daftar-slot menuju v0/placement-points (branch produksi Vercel), lalu merge agar Vercel melakukan deploy produksi otomatis.
- Tabel baru (BotChatSession, SlotConfig, SlotSchedule, SlotRegistration, SlotFlow) dibuat otomatis saat server start (schema-bootstrap.ts, idempoten, hanya menambah). SQL manual di Neon tetap tersedia sebagai cadangan: download/sql_neon_main_tahap1b_tahap2.sql + download/cek_sql_neon.sql.
- Checklist pasca-deploy: 1) env TELEGRAM_ADMIN_IDS di Vercel diisi ID Telegram admin (wajib untuk tombol Terima/Tolak slot), 2) env TELEGRAM_BOT_USERNAME opsional, 3) ADMIN_PASSWORD diganti (kredensial lama pernah tersimpan di riwayat git), 4) tekan ulang "Pasang Webhook" di panel admin bot, 5) uji bot: /menu, bind dua seri, alur daftar slot sampai tombol Terima/Tolak.
