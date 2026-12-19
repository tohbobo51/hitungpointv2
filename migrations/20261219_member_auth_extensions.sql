-- Ekstensi aditif akun anggota: sesi Remember me, OTP WhatsApp, dan reset password.
-- Jalankan setelah 20261218_public_member_accounts.sql dan 20261219_member_profile_roles.sql.
-- Aman dijalankan ulang; bootstrap aplikasi juga memastikan struktur ini.
BEGIN;
CREATE SCHEMA IF NOT EXISTS public_member;
ALTER TABLE public_member.users
  ADD COLUMN IF NOT EXISTS whatsapp_verified_at timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS member_verified_whatsapp_unique
  ON public_member.users(whatsapp)
  WHERE whatsapp_verified_at IS NOT NULL AND whatsapp IS NOT NULL;
CREATE TABLE IF NOT EXISTS public_member.auth_challenges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES public_member.users(id) ON DELETE CASCADE,
  kind text NOT NULL,
  subject text NOT NULL,
  secret_hash char(64) NOT NULL,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz
);
CREATE INDEX IF NOT EXISTS member_auth_challenge_lookup
  ON public_member.auth_challenges(kind,subject,created_at DESC);
CREATE INDEX IF NOT EXISTS member_auth_challenge_user
  ON public_member.auth_challenges(user_id,kind,created_at DESC);
COMMIT;
