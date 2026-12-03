// ============================================================
// Ekspor poster rekap ke PNG via html2canvas — dipakai bersama
// oleh halaman publik (/) dan halaman panitia (/scorer).
// CATATAN: Tailwind 4 memakai warna oklch() yang tidak didukung
// parser html2canvas, jadi stylesheet dibuang dari klon dokumen —
// poster 100% inline style hex sehingga aman.
// ============================================================

export async function exportPosterToPng(el: HTMLElement, filename: string): Promise<void> {
  const html2canvas = (await import('html2canvas')).default

  const capture = html2canvas(el, {
    scale: 2,
    backgroundColor: '#0a0b0f',
    useCORS: true,
    logging: false,
    onclone: (doc) => {
      doc
        .querySelectorAll('style, link[rel="stylesheet"]')
        .forEach((n) => n.remove())
    },
  })

  const timeout = new Promise<never>((_, reject) =>
    setTimeout(() => reject(new Error('timeout')), 60000)
  )
  const canvas = await Promise.race([capture, timeout])
  const url = canvas.toDataURL('image/png')
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
}
