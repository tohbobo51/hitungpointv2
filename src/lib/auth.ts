// ============================================================
// Akses Admin berbasis ROLE akun anggota.
// Akun dengan role OWNER atau ADMIN otomatis punya akses admin;
// tidak ada lagi login admin terpisah.
// ============================================================

import { isStaffRole, memberSession } from '@/lib/public-account'

/** Sesi admin = sesi anggota yang berrole OWNER atau ADMIN */
export async function getAdminSession(): Promise<{ email: string; role: string } | null> {
  const user = await memberSession()
  if (!user || !isStaffRole(user.role)) return null
  return { email: user.email, role: user.role }
}
