export type MemberUser = {
  id: string
  username: string
  email: string
  role: 'OWNER' | 'ADMIN' | 'SCORING' | 'USER'
  displayName: string | null
  teamName: string | null
  representative: string | null
  whatsapp: string | null
  whatsappVerifiedAt: string | null
  bio: string | null
  usernameNextChangeAt: string | null
  createdAt: string
  expiresAt: string
}

export const ROLE_LABEL: Record<MemberUser['role'], string> = {
  OWNER: 'Owner',
  ADMIN: 'Admin',
  SCORING: 'Scoring',
  USER: 'Anggota',
}
