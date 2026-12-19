/** Latar neon emas animasi — satu keluarga dengan beranda (gambar yang sama + grid & orb cahaya). */
export function NeonBackdrop() {
  return (
    <div className="neon-bg" aria-hidden>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/bg-page.jpg" alt="" className="neon-photo" />
      <div className="neon-veil" />
      <div className="neon-orb" style={{ width: 340, height: 340, left: '-6%', top: '6%', background: '#f0c75e' }} />
      <div className="neon-orb" style={{ width: 300, height: 300, right: '-5%', top: '30%', background: '#f97316', animationDelay: '-4s' }} />
      <div className="neon-orb" style={{ width: 320, height: 320, left: '30%', bottom: '-12%', background: '#e11d48', animationDelay: '-8s' }} />
      <div className="neon-grid" />
      <div className="neon-scan" />
    </div>
  )
}
