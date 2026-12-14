import type { Metadata } from 'next'
import { LegalPageShell } from '@/components/tournament/legal-page-shell'

export const metadata: Metadata = {
  title: 'Syarat & Ketentuan — Hitung Point',
  description: 'Syarat penggunaan situs Hitung Point dan pendaftaran slot turnamen Free Fire.',
}

export default function TermsPage() {
  return (
    <LegalPageShell
      title="Syarat & Ketentuan"
      description="Ketentuan penggunaan situs Hitung Point, layanan klasemen, dan pendaftaran slot turnamen."
      currentPath="/syarat-ketentuan"
    >
      <div className="space-y-7 text-sm leading-relaxed text-zinc-300">
        <section>
          <h2 className="mb-2 font-display text-lg font-bold text-zinc-100">1. Penggunaan situs</h2>
          <p>
            Hitung Point menyediakan informasi turnamen Free Fire, klasemen, arsip hasil, dan pendaftaran slot jika jadwal tersedia.
            Dengan menggunakan situs atau mendaftar, peserta menyetujui ketentuan ini serta aturan khusus yang diumumkan panitia untuk setiap seri.
          </p>
        </section>

        <section>
          <h2 className="mb-2 font-display text-lg font-bold text-zinc-100">2. Pendaftaran slot</h2>
          <p>
            Peserta wajib mengisi nama tim dan nick perwakilan dengan benar. Satu nama tim hanya dapat dipakai satu kali pada jadwal yang sama.
            Pendaftaran berhasil dibuat belum berarti pembayaran atau keikutsertaan telah disetujui.
          </p>
          <p className="mt-3">
            Slot ditahan selama waktu yang ditampilkan saat mendaftar. Jika bukti pembayaran tidak dikirim dalam masa penahanan,
            slot dapat dilepas. Batas pendaftaran dan ketersediaan slot mengikuti informasi pada halaman jadwal.
          </p>
        </section>

        <section>
          <h2 className="mb-2 font-display text-lg font-bold text-zinc-100">3. Pembayaran dan verifikasi</h2>
          <p>
            Peserta harus membayar sesuai nominal serta metode yang ditampilkan untuk pendaftarannya, lalu mengirim bukti pembayaran melalui situs.
            Panitia memeriksa bukti secara manual. Status “Diterima” menandakan pendaftaran disetujui dan tim dimasukkan ke daftar resmi seri.
          </p>
          <p className="mt-3">
            Pastikan tujuan pembayaran sesuai instruksi resmi di situs. Panitia tidak bertanggung jawab atas pembayaran yang dikirim ke rekening,
            QRIS, atau pihak lain yang tidak ditampilkan dalam alur pendaftaran Hitung Point. Ketentuan pengembalian dana dijelaskan pada halaman{' '}
            <a href="/refund" className="font-bold text-amber-200 hover:underline">Kebijakan Refund</a>.
          </p>
        </section>

        <section>
          <h2 className="mb-2 font-display text-lg font-bold text-zinc-100">4. Data dan bukti pembayaran</h2>
          <p>
            Peserta bertanggung jawab memastikan nama tim, nick perwakilan, dan informasi pendaftaran akurat. Data pendaftaran digunakan untuk
            mengelola slot, memverifikasi pembayaran, menyusun roster, menampilkan klasemen, dan menghubungi peserta terkait turnamen.
            Bukti pembayaran digunakan untuk pemeriksaan panitia. Jangan mengirim PIN, kata sandi, atau kode OTP.
          </p>
        </section>

        <section>
          <h2 className="mb-2 font-display text-lg font-bold text-zinc-100">5. Aturan turnamen dan hasil</h2>
          <p>
            Peserta wajib mengikuti peraturan, jadwal, dan instruksi panitia pada turnamen yang diikuti. Panitia dapat memperbarui jadwal,
            kuota, atau informasi pertandingan jika diperlukan, dan akan menyampaikan perubahan melalui kanal yang tersedia.
          </p>
          <p className="mt-3">
            Sistem dapat membantu membaca screenshot dan menghitung poin. Hasil yang dipublikasikan mengikuti data pertandingan dan keputusan
            panitia. Jika menemukan kesalahan atau ingin mengajukan keberatan, hubungi panitia dengan menyertakan bukti dan informasi pertandingan.
          </p>
        </section>

        <section>
          <h2 className="mb-2 font-display text-lg font-bold text-zinc-100">6. Penggunaan yang dilarang</h2>
          <p>
            Pengguna tidak boleh mengirim bukti palsu, memakai identitas tim lain tanpa izin, memanipulasi hasil, mengganggu layanan,
            atau menggunakan situs untuk tindakan yang melanggar hukum. Panitia dapat menolak atau membatalkan pendaftaran yang melanggar aturan
            setelah melakukan pemeriksaan.
          </p>
        </section>

        <section>
          <h2 className="mb-2 font-display text-lg font-bold text-zinc-100">7. Ketersediaan layanan dan perubahan ketentuan</h2>
          <p>
            Fitur situs dapat berubah atau tidak tersedia sementara karena pemeliharaan, gangguan jaringan, atau kendala teknis.
            Ketentuan ini dapat diperbarui seiring perubahan layanan. Versi terbaru akan dipublikasikan pada halaman ini.
          </p>
        </section>

        <section>
          <h2 className="mb-2 font-display text-lg font-bold text-zinc-100">8. Kontak panitia</h2>
          <p>
            Untuk pertanyaan tentang pendaftaran atau ketentuan ini, email <a href="mailto:ftwarung@gmail.com" className="font-bold text-amber-200 hover:underline">ftwarung@gmail.com</a>
            {' '}atau gunakan kontak WhatsApp yang tercantum di footer situs. Sertakan kode pendaftaran jika pertanyaan berkaitan dengan slot.
          </p>
        </section>
      </div>
    </LegalPageShell>
  )
}
