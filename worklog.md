# Worklog

---
Task ID: 1
Agent: Super Z (main agent)
Task: Membangun sistem website klasemen turnamen Free Fire dengan AI Vision parsing screenshot, klasemen live publik, dan export poster rekap PNG.

Work Log:
- Inisialisasi environment fullstack (init-fullstack.sh) + restart dev server setelah transient bun install failure
- Desain Prisma schema: Match (matchNumber unique), TeamResult (rank, teamName, kills, placementPoint, killPoint, totalPoint, cascade delete), Setting (tournamentName) → db push + generate
- Install html2canvas@1.4.1
- src/lib/tournament.ts: matriks PP resmi (rank 1=12 … 10=1, 11-12=0), KP 1/kill, calculateResult() deterministik, computeStandings() dengan tiebreaker TP→K→bestRank
- API routes:
  - POST /api/parse — z-ai-web-dev-sdk createVision (model glm-4.5v), system prompt parser FF (merge 2 screenshot, dedupe, jumlah kill 4 member), ekstraksi JSON robust (buang markdown fence), normalisasi + dedupe rank
  - GET/POST /api/matches — list + upsert match dengan validasi ketat & hitung poin server-side
  - DELETE /api/matches/[matchNumber] — hapus + rekomputasi otomatis
  - GET /api/standings — agregasi akumulasi seluruh match
  - GET/PUT /api/settings — nama turnamen
- UI (single route /, tab Klasemen + Admin, tema dark esports orange, class `dark` di wrapper agar shadcn variabel tema benar):
  - Publik: header LIVE + auto-refresh polling 5s, podium 3 besar, tabel klasemen (Pos/Tim/R/K/TP) scrollable, riwayat match collapsible (details)
  - Admin: nomor match auto-suggest, upload 1-2 screenshot (preview thumbnail, validasi tipe & 8MB), tombol Proses dengan AI, tabel review editable (rank/nama/kill) dengan PP/KP/TP live, tambah/hapus baris, input manual 12 tim, Simpan (upsert + auto reset + next number), hapus match via AlertDialog, setting nama turnamen
  - Poster rekap: RecapPoster 100% inline style hex (kompatibel html2canvas), podium champion + tabel POS/TIM/R/K/TP + footer aturan poin
- Bug yang ditemukan & diperbaiki:
  1. html2canvas HANG karena parser CSS tidak mendukung oklch() dari Tailwind 4 → fix: onclone menghapus semua <style>/stylesheet dari klon dokumen (poster inline style aman) + Promise.race timeout 60s
  2. Teks nama tim terpotong bawah di PNG (overflow:hidden + font substitusi headless) → fix: truncation via JS + lineHeight eksplisit, hapus CSS ellipsis
  3. Komponen shadcn invisible (teks hitam di bg gelap) karena wrapper tanpa class `dark` → fix: tambah class `dark` pada wrapper
  4. Simbol ♛ berpotensi tofu di canvas → diganti ★
- Verifikasi Agent Browser end-to-end:
  - Halaman publik render + data tampil (podium, tabel 12 tim, riwayat)
  - API POST match 1 & 2 simulasi → akumulasi benar (ESPORTS ID 23+15=38 TP)
  - AI Vision: 2 screenshot simulasi (rank 1-10 + rank 11-12) → PASS 12/12 tim, nama & total kill (jumlah 4 member) tepat
  - UI flow admin: upload 2 file → Proses AI → review 12 tim → Simpan Match 3 → toast + list update → Hapus Match 3 via dialog konfirmasi → klasemen recompute (kembali 2 match)
  - Download PNG poster berhasil (1760x2112, 555KB) dan hasil visual bersih tanpa teks terpotong
  - Mobile 375px: podium stack, tabel fit, admin usable; footer sticky OK
  - Lint bersih, dev.log tanpa error

Stage Summary:
- Deliverable: aplikasi Next.js 16 siap pakai di / (route tunggal) dengan 2 tab
- State data: 2 match demo tersimpan (Match 1 & 2, 12 tim) — dapat dihapus via Admin
- Script uji tersimpan di /home/z/my-project/scripts/ (make_test_screenshot.py, test_parse_api.py)
- Key decisions: poin dihitung server-side deterministik (AI hanya ekstrak data), polling 5s dipilih untuk live update (lebih tahan gangguan gateway daripada websocket untuk use case dashboard), html2canvas dengan onclone stylesheet-strip
