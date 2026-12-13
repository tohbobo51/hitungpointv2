import { DraftEditor } from '@/components/bot/draft-editor'
import { getAdminSession } from '@/lib/auth'

export const dynamic = 'force-dynamic'

/**
 * Halaman "✏️ Edit di web" untuk draf bot (tombol di pesan Telegram).
 * Wajib login admin — bila belum login, tampilkan form login kecil
 * di halaman ini (cookie sama dengan panel admin).
 */
export default async function BotDraftPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const admin = await getAdminSession()
  return <DraftEditor draftId={id} loggedIn={Boolean(admin)} />
}
