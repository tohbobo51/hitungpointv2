import type { Metadata } from 'next'
import Link from 'next/link'
import { LegalPageShell } from '@/components/tournament/legal-page-shell'

export const metadata: Metadata = {
  title: 'FAQ — Hitung Point',
  description: 'Jawaban tentang pendaftaran slot, pembayaran, bukti transfer, dan status turnamen di Hitung Point.',
}

const FAQS = [
  {
    question: 'Bagaimana cara mendaftar turnamen?',
    answer: (
      <>
        Buka halaman <Link href="/daftar" className="font-bold text-amber-200 hover:underline">Daftar Slot</Link>,
        pilih jadwal yang masih buka, lalu isi nama tim dan nick perwakilan. Setelah pendaftaran dibuat,
        ikuti instruksi pembayaran yang tampil.
      </>
    ),
  },
  {
    question: 'Bagaimana cara membayar biaya slot?',
    answer: 'Bayar sesuai nominal dan metode yang ditampilkan untuk pendaftaranmu. Panitia dapat menampilkan QRIS; jika QRIS belum tersedia, ikuti instruksi transfer yang diberikan. Jangan membayar ke rekening atau QRIS dari sumber lain.',
  },
  {
    question: 'Kapan slot saya dikunci?',
    answer: 'Setelah pendaftaran dibuat, slot ditahan sementara. Lama penahanan dan hitung mundurnya tampil di halaman. Kirim bukti pembayaran sebelum waktu habis agar pendaftaran dapat diperiksa.',
  },
  {
    question: 'Bagaimana mengirim bukti pembayaran?',
    answer: 'Gunakan tombol “Kirim Foto Bukti Transfer” pada pendaftaranmu. Unggah screenshot pembayaran yang terbaca, termasuk nominal dan waktu transaksi. Setelah terkirim, status berubah menjadi menunggu pengecekan panitia.',
  },
  {
    question: 'Kapan tim saya masuk ke daftar resmi?',
    answer: 'Panitia memeriksa bukti pembayaran secara manual. Jika pembayaran dan data pendaftaran disetujui, status menjadi “Diterima” dan tim dimasukkan ke daftar tim resmi seri tersebut.',
  },
  {
    question: 'Bagaimana cara mengecek status pendaftaran?',
    answer: 'Gunakan tombol “Cek Status” dan masukkan kode pendaftaran. Di halaman Daftar Slot, pendaftaran yang dibuat dari browser yang sama juga muncul pada bagian “Daftar Saya”. Simpan kode pendaftaranmu.',
  },
  {
    question: 'Apa yang terjadi jika waktu pembayaran habis?',
    answer: 'Slot dapat dilepas dan status pendaftaran menjadi kedaluwarsa. Jika kamu sudah membayar, kirim bukti melalui pendaftaran tersebut sesegera mungkin atau hubungi panitia dengan kode pendaftaran. Penerimaan slot bergantung pada sisa kuota dan pemeriksaan panitia.',
  },
  {
    question: 'Bisakah saya membatalkan pendaftaran?',
    answer: 'Pendaftaran yang belum mengirim bukti dapat dibatalkan dari bagian “Daftar Saya”. Setelah bukti dikirim, hubungi panitia untuk meminta bantuan karena pendaftaran sedang dalam pemeriksaan.',
  },
  {
    question: 'Mengapa nama tim saya tidak bisa digunakan?',
    answer: 'Satu nama tim hanya dapat terdaftar satu kali pada jadwal yang sama. Periksa ejaan nama tim atau hubungi panitia jika nama tersebut digunakan oleh timmu.',
  },
  {
    question: 'Bagaimana menghubungi panitia?',
    answer: (
      <>
        Email <a href="mailto:ftwarung@gmail.com" className="font-bold text-amber-200 hover:underline">ftwarung@gmail.com</a>
        {' '}atau hubungi panitia melalui WhatsApp yang tercantum pada footer situs. Sertakan kode pendaftaran agar lebih mudah diperiksa.
      </>
    ),
  },
]

export default function FaqPage() {
  return (
    <LegalPageShell
      title="FAQ"
      description="Jawaban singkat tentang pendaftaran slot, pembayaran, dan status turnamen Free Fire di Hitung Point."
      currentPath="/faq"
    >
      <div className="divide-y divide-white/10">
        {FAQS.map((item) => (
          <details key={item.question} className="group py-4 first:pt-0 last:pb-0">
            <summary className="cursor-pointer list-none pr-6 font-bold text-zinc-100 marker:hidden focus-visible:outline-2 focus-visible:outline-amber-200">
              <span className="flex items-center justify-between gap-4">
                {item.question}
                <span aria-hidden className="text-lg text-amber-200 transition-transform group-open:rotate-45">+</span>
              </span>
            </summary>
            <p className="mt-3 text-sm leading-relaxed text-zinc-400">{item.answer}</p>
          </details>
        ))}
      </div>
    </LegalPageShell>
  )
}
