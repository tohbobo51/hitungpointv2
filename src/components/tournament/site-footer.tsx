import Link from 'next/link'
import { Instagram, Mail, MessageCircle, Phone } from 'lucide-react'

// Kontak panitia — ganti di sini bila nomor/akun berubah
const PHONE_DISPLAY = '0857-2748-0993'
const PHONE_TEL = '+6285727480993'
const WA_URL = 'https://wa.me/6285727480993'
const IG_URL = 'https://instagram.com/henzz.st'
const IG_HANDLE = '@henzz.st'
const CONTACT_EMAIL = 'ftwarung@gmail.com'

function waLink(text: string): string {
  return `${WA_URL}?text=${encodeURIComponent(text)}`
}

interface FooterLink {
  label: string
  href: string
  external?: boolean
}

const NAV_LINKS: FooterLink[] = [
  { label: 'Daftar Slot', href: '/daftar' },
  { label: 'Daftar Sesi', href: '/' },
  { label: 'Riwayat Sesi', href: '/riwayat' },
]

const HELP_LINKS: FooterLink[] = [
  { label: 'Cara daftar slot', href: waLink('Halo admin, mau tanya cara daftar slot turnamen.'), external: true },
  { label: 'Cek pembayaran', href: waLink('Halo admin, mau konfirmasi pembayaran slot.'), external: true },
  { label: 'Jadwal & harga slot', href: waLink('Halo admin, minta info jadwal dan harga slot terbaru.'), external: true },
  { label: 'FAQ', href: 'https://tokoanda.com/faq', external: true },
  { label: 'Kebijakan refund', href: 'https://tokoanda.com/refund', external: true },
  { label: 'Syarat & ketentuan', href: 'https://tokoanda.com/syarat-ketentuan', external: true },
]

const CONTACT_LINKS: FooterLink[] = [
  { label: PHONE_DISPLAY, href: `tel:${PHONE_TEL}`, external: true },
  { label: 'WhatsApp', href: WA_URL, external: true },
  { label: `Instagram ${IG_HANDLE}`, href: IG_URL, external: true },
]

function LinkColumn({ title, links }: { title: string; links: FooterLink[] }) {
  return (
    <div>
      <p className="mb-3 text-[11px] font-black uppercase tracking-[0.3em] text-amber-200/80">{title}</p>
      <ul className="space-y-2.5">
        {links.map((link) => (
          <li key={link.label}>
            {link.external ? (
              <a
                href={link.href}
                target="_blank"
                rel="noopener noreferrer"
                className="text-sm text-zinc-300 transition-colors hover:text-amber-200"
              >
                {link.label}
              </a>
            ) : (
              <Link href={link.href} className="text-sm text-zinc-300 transition-colors hover:text-amber-200">
                {link.label}
              </Link>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}

/**
 * Footer bawah halaman: brand, navigasi, bantuan, kontak panitia, dan
 * pengingat pembayaran. Ditampilkan di halaman utama dan halaman /daftar.
 */
export function SiteFooter() {
  return (
    <footer className="relative z-10 mt-auto border-t border-white/10 bg-[#120e1c]/95 backdrop-blur-md">
      <div className="mx-auto w-full max-w-6xl px-4 py-10 sm:px-6">
        <div className="grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-3">
            <p className="text-gold font-display text-lg font-black uppercase tracking-wider">
              Booyah Royale
            </p>
            <p className="text-sm leading-relaxed text-zinc-400">
              Sistem klasemen &amp; pendaftaran slot turnamen Free Fire.
              Daftar lewat website, bayar via QRIS, langsung masuk daftar tim resmi.
            </p>
          </div>
          <LinkColumn title="Navigasi" links={NAV_LINKS} />
          <LinkColumn title="Bantuan" links={HELP_LINKS} />
          <div>
            <p className="mb-3 text-[11px] font-black uppercase tracking-[0.3em] text-amber-200/80">Kontak Panitia</p>
            <ul className="space-y-2.5 text-sm text-zinc-300">
              <li>
                <a href={`tel:${PHONE_TEL}`} className="flex items-center gap-2 transition-colors hover:text-amber-200">
                  <Phone className="h-4 w-4 shrink-0 text-amber-200/70" /> {PHONE_DISPLAY}
                </a>
              </li>
              <li>
                <a href={WA_URL} target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 transition-colors hover:text-amber-200">
                  <MessageCircle className="h-4 w-4 shrink-0 text-amber-200/70" /> WhatsApp {PHONE_DISPLAY}
                </a>
              </li>
              <li>
                <a href={IG_URL} target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 transition-colors hover:text-amber-200">
                  <Instagram className="h-4 w-4 shrink-0 text-amber-200/70" /> {IG_HANDLE}
                </a>
              </li>
              <li>
                <a href={`mailto:${CONTACT_EMAIL}`} className="flex items-center gap-2 transition-colors hover:text-amber-200">
                  <Mail className="h-4 w-4 shrink-0 text-amber-200/70" /> {CONTACT_EMAIL}
                </a>
              </li>
            </ul>
          </div>
        </div>

        <div className="mt-9 space-y-2 border-t border-white/10 pt-5">
          <p className="text-xs leading-relaxed text-zinc-500">
            Lakukan pembayaran HANYA ke QRIS yang tampil di halaman ini dengan nominal
            yang tertera. Panitia tidak pernah meminta transfer ke rekening pribadi —
            bila ada yang mengaku admin dan meminta transfer lain, laporkan lewat WhatsApp di atas.
          </p>
          <p className="text-xs leading-relaxed text-zinc-500">
            Slot yang sudah dibayar diverifikasi manual oleh panitia. Klasemen dihitung
            otomatis dari screenshot hasil match via AI Vision.
          </p>
          <p className="flex items-center gap-1.5 pt-1 text-[10px] font-bold uppercase tracking-[0.3em] text-amber-200/60">
            Booyah Royale Scoring
          </p>
        </div>
      </div>
    </footer>
  )
}
