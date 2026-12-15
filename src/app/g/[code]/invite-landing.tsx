"use client";

import { useState } from "react";

export default function InviteLanding({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);

  const valid = /^[0-9a-fA-F]{64}$/.test(code);

  // Intent Android membuka aplikasi langsung; tanpa aplikasi, browser kembali ke halaman ini.
  const openInApp =
    `intent://hitungpointv2.vercel.app/g/${code}#Intent;scheme=https;package=id.arenachat.arena_chat;` +
    `S.browser_fallback_url=${encodeURIComponent(`https://hitungpointv2.vercel.app/g/${code}`)};end`;

  const copy = async () => {
    const link = `${window.location.origin}/g/${code}`;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard ditolak browser; tautan tetap bisa disalin manual.
    }
  };

  return (
    <main className="min-h-screen bg-[#101010] text-white flex items-center justify-center p-6">
      <div className="w-full max-w-md rounded-2xl border border-[#D9A441]/40 bg-[#151515] p-8 space-y-6">
        <div className="flex flex-col items-center text-center space-y-3">
          <div className="h-16 w-16 rounded-full bg-[#D9A441]/20 flex items-center justify-center text-3xl">
            🎮
          </div>
          <h1 className="text-2xl font-bold text-[#D9A441]">Undangan Grup Chat WarungFT</h1>
          <p className="text-sm text-white/70">
            Tautan ini mengundang Anda bergabung ke grup di aplikasi Chat WarungFT — komunitas turnamen Free Fire.
          </p>
        </div>

        {valid ? (
          <div className="space-y-4">
            <div className="rounded-xl bg-black/40 border border-white/10 p-4 space-y-2">
              <p className="text-xs uppercase tracking-wide text-white/50">Kode undangan</p>
              <p className="font-mono text-xs break-all text-[#D9A441]">{code}</p>
            </div>

            <a
              href={openInApp}
              className="block w-full rounded-full bg-[#D9A441] text-black font-semibold text-center py-3"
            >
              Buka di aplikasi
            </a>
            <button
              onClick={copy}
              className="block w-full rounded-full border border-[#D9A441]/60 text-[#D9A441] font-semibold py-3"
            >
              {copied ? "Tautan tersalin ✓" : "Salin tautan"}
            </button>

            <ol className="list-decimal list-inside text-sm text-white/70 space-y-2">
              <li>Pasang aplikasi Chat WarungFT (APK) di HP Anda.</li>
              <li>Masuk dengan email Anda sekali saja.</li>
              <li>Ketuk tombol "Buka di aplikasi" di halaman ini — aplikasi terbuka dan menawarkan Anda bergabung ke grup.</li>
            </ol>

            <p className="text-xs text-white/50">
              Belum punya aplikasinya? Unduh APK dari repo GitHub <span className="font-semibold">tohbobo51/APK-WARUNGFT</span> (Actions → Build APK).
              Atau: buka aplikasi → tab Grup → ikon tautan → tempel tautan ini.
            </p>
          </div>
        ) : (
          <div className="rounded-xl bg-red-500/10 border border-red-500/40 p-4 text-sm text-red-200">
            Tautan undangan tidak valid atau sudah diatur ulang. Minta admin grup membuat tautan baru.
          </div>
        )}
      </div>
    </main>
  );
}
