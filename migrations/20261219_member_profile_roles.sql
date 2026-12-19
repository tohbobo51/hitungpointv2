-- Profil anggota, role (OWNER/ADMIN/SCORING/USER), ban, dan batas ganti username 1x/bulan.
-- Aman dijalankan berulang; aplikasi juga menjalankannya otomatis saat start.
ALTER TABLE public_member.users
  ADD COLUMN IF NOT EXISTS display_name varchar(40),
  ADD COLUMN IF NOT EXISTS team_name varchar(30),
  ADD COLUMN IF NOT EXISTS representative varchar(20),
  ADD COLUMN IF NOT EXISTS whatsapp varchar(24),
  ADD COLUMN IF NOT EXISTS bio varchar(200),
  ADD COLUMN IF NOT EXISTS username_changed_at timestamptz,
  ADD COLUMN IF NOT EXISTS banned_at timestamptz,
  ADD COLUMN IF NOT EXISTS ban_reason varchar(200);
ALTER TABLE public_member.users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE public_member.users DROP CONSTRAINT IF EXISTS users_role_valid;
ALTER TABLE public_member.users ADD CONSTRAINT users_role_valid CHECK (role IN ('OWNER','ADMIN','SCORING','USER'));
UPDATE public_member.users SET role='OWNER' WHERE email='tohbobo51@gmail.com';
