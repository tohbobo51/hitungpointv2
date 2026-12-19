/** Latar neon animasi (grid synthwave + orb cahaya) untuk halaman akun, profil, dan owner. */
export function NeonBackdrop() {
  return (
    <div className="neon-bg" aria-hidden>
      <div className="neon-orb" style={{ width: 360, height: 360, left: '-6%', top: '8%', background: '#a855f7' }} />
      <div className="neon-orb" style={{ width: 300, height: 300, right: '-4%', top: '2%', background: '#22d3ee', animationDelay: '-4s' }} />
      <div className="neon-orb" style={{ width: 340, height: 340, left: '35%', bottom: '-12%', background: '#f43f5e', animationDelay: '-8s' }} />
      <div className="neon-grid" />
      <div className="neon-scan" />
    </div>
  )
}
