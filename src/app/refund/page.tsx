import type { Metadata } from 'next'
import { LegalPageShell } from '@/components/tournament/legal-page-shell'

export const metadata: Metadata = {
  title: 'Kebijakan Refund — Hitung Point',
  description: 'Ketentuan permintaan pengembalian dana untuk pendaftaran slot turnamen Hitung Point.',
}

export default function RefundPage() {
  return (
    <LegalPageShell
      title="Kebijakan Refund"
      description="Ketentuan pengembalian dana untuk biaya pendaftaran slot turnamen yang ditampilkan di Hitung Point."
      currentPath="/refund"
    >
      <div className="space-y-7 text-sm leading-relaxed text-zinc-300">
        <section>
          <h2 className="mb-2 font-display text-lg font-bold text-zinc-100">Kapan refund dapat diajukan?</h2>
          <p>Peserta dapat menghubungi panitia untuk meminta pemeriksaan refund jika terjadi salah satu kondisi berikut:</p>
          <ul className="mt-3 list-disc space-y-2 pl-5 marker:text-amber-200">
            <li>Jadwal atau turnamen dibatalkan oleh panitia dan pendaftaran tidak dipindahkan ke jadwal pengganti.</li>
            <li>Pembayaran tercatat ganda untuk satu pendaftaran.</li>
            <li>Pembayaran berhasil, tetapi pendaftaran tidak dapat dikonfirmasi atau slot tidak diberikan karena kesalahan sistem atau administrasi.</li>
            <li>Peserta membayar dengan nominal yang keliru dan meminta peninjauan sebelum pendaftaran diputuskan.</li>
          </ul>
        </section>

        <section>
          <h2 className="mb-2 font-display text-lg font-bold text-zinc-100">Permintaan yang tidak otomatis mendapat refund</h2>
          <p>
            Perubahan rencana atau ketidakhadiran peserta tidak otomatis membatalkan biaya pendaftaran yang sudah dibayar.
            Panitia akan menilai permintaan berdasarkan status pendaftaran, waktu pengajuan, dan aturan turnamen terkait.
            Pembayaran yang dikirim ke rekening atau QRIS yang tidak ditampilkan pada situs juga tidak dapat dipastikan oleh panitia.
          </p>
        </section>

        <section>
          <h2 className="mb-2 font-display text-lg font-bold text-zinc-100">Cara mengajukan refund</h2>
          <p>Kirim permintaan ke <a href="mailto:ftwarung@gmail.com" className="font-bold text-amber-200 hover:underline">ftwarung@gmail.com</a> atau WhatsApp panitia yang tercantum di footer. Sertakan:</p>
          <ol className="mt-3 list-decimal space-y-2 pl-5 marker:text-amber-200">
            <li>Kode pendaftaran dan nama tim.</li>
            <li>Jadwal atau seri turnamen yang dipilih.</li>
            <li>Nominal, tanggal, dan metode pembayaran.</li>
            <li>Screenshot bukti pembayaran serta alasan permintaan.</li>
          </ol>
          <p className="mt-3">Jangan mengirim PIN, kata sandi, kode OTP, atau data rahasia akun ke panitia.</p>
        </section>

        <section>
          <h2 className="mb-2 font-display text-lg font-bold text-zinc-100">Pemeriksaan dan pengembalian dana</h2>
          <p>
            Panitia memeriksa kode pendaftaran, bukti pembayaran, status slot, dan informasi jadwal. Panitia akan menghubungi peserta
            melalui kontak yang diberikan jika membutuhkan keterangan tambahan. Jika refund disetujui, pengembalian dilakukan melalui
            metode yang disepakati setelah data penerima diverifikasi. Waktu pengiriman dapat berbeda menurut metode pembayaran dan proses bank.
          </p>
        </section>

        <section>
          <h2 className="mb-2 font-display text-lg font-bold text-zinc-100">Jadwal yang dibatalkan panitia</h2>
          <p>
            Jika panitia membatalkan jadwal, peserta dapat menghubungi panitia untuk memilih pengembalian dana atau pemindahan pendaftaran
            apabila jadwal pengganti tersedia. Panitia akan menyampaikan pilihan dan langkah berikutnya melalui kanal kontak resmi.
          </p>
        </section>
      </div>
    </LegalPageShell>
  )
}
