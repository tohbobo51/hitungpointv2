// ============================================================
// Tambah/perbarui Daftar Tim Resmi satu seri di dalam transaksi.
// Dipakai perintah bot ADDDAFTARTEAM dan keputusan "Terima" pada
// pendaftaran slot (supaya tim masuk daftar secara atomik bersama
// status pendaftaran).
// ============================================================

import { eq } from 'drizzle-orm'
import type { RosterTeam } from '@/lib/roster'
import {
  ensureIdentity,
  lockEditableSession,
  newId,
  normalizeTeam,
  teams,
  type SessionTx,
} from '@/lib/session-db'

export interface UpsertRosterOptions {
  /**
   * true = nama & pemain lama tetap, pemain baru ditambahkan
   * (dipakai saat pendaftaran slot diterima). Default: pemain
   * diganti bila input membawa pemain (perilaku ADDDAFTARTEAM).
   */
  mergePlayers?: boolean
}

/**
 * Tambah/perbarui tim di Daftar Tim Resmi. Harus dipanggil di dalam
 * transaksi. Melempar SessionError bila seri SELESAI / tidak ada,
 * sehingga pemanggil bisa membatalkan seluruh transaksi.
 */
export async function upsertRosterTx(
  tx: SessionTx,
  tournamentId: string,
  input: RosterTeam[],
  options: UpsertRosterOptions = {}
): Promise<void> {
  await lockEditableSession(tx, tournamentId)
  const previous = await tx.select().from(teams).where(eq(teams.tournamentId, tournamentId))
  const byName = new Map(previous.map((t) => [normalizeTeam(t.name), t]))
  for (const team of input) {
    const key = normalizeTeam(team.name)
    const existing = byName.get(key)
    if (existing) {
      const incoming = team.players ?? []
      const kept = existing.players ?? []
      const players = options.mergePlayers
        ? Array.from(new Set([...kept, ...incoming])).slice(0, 8)
        : incoming.length > 0
          ? incoming
          : kept
      await tx
        .update(teams)
        .set(options.mergePlayers ? { players } : { name: team.name, players })
        .where(eq(teams.id, existing.id))
    } else {
      const timId = await ensureIdentity(tx, team.name)
      await tx.insert(teams).values({
        id: newId(),
        tournamentId,
        name: team.name,
        players: team.players ?? [],
        timId,
      })
    }
  }
}
