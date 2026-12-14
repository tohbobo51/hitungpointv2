import type { Metadata } from 'next'
import { Instagram, Mail, MessageCircle, Phone } from 'lucide-react'
import { LegalPageShell } from '@/components/tournament/legal-page-shell'

export const metadata: Metadata = {
  title: 'Kontak — Hitung Point',
  description: 'Hubungi panitia Hitung Point melalui email, WhatsApp, telepon, atau Instagram.',
}

const CONTACTS = [
  {
    title: 'Email',
    value: 'ftwarung@gmail.com',
    href: 'mailto:ftwarung@gmail.com',
    note: 'Untuk pertanyaan umum, pembayaran, dan permintaan refund.',
    icon: Mail,
    external: false,
  },
  {
    title: 'WhatsApp',
    value: '0857-2748-0993',
    href: 'https://wa.me/6285727480993',
    note: 'Hubungi panitia dan sertakan kode pendaftaran jika ada.',
    icon: MessageCircle,
    external: true,
  },
  {
    title: 'Telepon',
    value: '0857-2748-0993',
    href: 'tel:+6285727480993',
    note: 'Nomor kontak panitia.',
    icon: Phone,
    external: false,
  },
  {
    title: 'Instagram',
    value: '@henzz.st',
    href: 'https://instagram.com/henzz.st',
    note: 'Akun Instagram panitia.',
    icon: Instagram,
    external: true,
  },
]

export default function ContactPage() {
  return (
    <LegalPageShell
      title="Kontak Panitia"
      description="Pilih kanal resmi di bawah untuk bertanya tentang jadwal, pendaftaran slot, pembayaran, atau hasil turnamen."
      currentPath="/kontak"
      updatedAt={null}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        {CONTACTS.map(({ title, value, href, note, icon: Icon, external }) => (
          <a
            key={title}
            href={href}
            {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
            className="group rounded-xl border border-white/10 bg-black/20 p-4 transition-colors hover:border-amber-300/40 hover:bg-amber-300/[0.04]"
          >
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-amber-200/20 bg-amber-200/5 text-amber-200">
                <Icon className="h-5 w-5" aria-hidden="true" />
              </span>
              <span>
                <span className="block text-xs font-bold uppercase tracking-wider text-zinc-500">{title}</span>
                <span className="mt-1 block break-all font-bold text-zinc-100 group-hover:text-amber-200">{value}</span>
              </span>
            </div>
            <span className="mt-3 block text-xs leading-relaxed text-zinc-400">{note}</span>
          </a>
        ))}
      </div>
      <p className="mt-5 rounded-xl border border-white/10 bg-black/20 p-4 text-xs leading-relaxed text-zinc-400">
        Untuk keamanan, panitia tidak akan meminta PIN, kata sandi, atau kode OTP. Lakukan pembayaran hanya melalui instruksi resmi yang tampil saat mendaftar di situs.
      </p>
    </LegalPageShell>
  )
}
