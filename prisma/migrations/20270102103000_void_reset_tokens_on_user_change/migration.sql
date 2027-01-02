-- Void outstanding reset links whenever the account's email, password, or active state changes,
-- whichever code path made the change.
CREATE OR REPLACE FUNCTION void_password_reset_tokens() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  previous_bypass text := current_setting('app.bypass_rls', true);
BEGIN
  PERFORM set_config('app.bypass_rls', 'on', true);
  UPDATE "password_reset_tokens"
     SET "used_at" = CURRENT_TIMESTAMP
   WHERE "user_id" = NEW."id" AND "used_at" IS NULL;
  PERFORM set_config('app.bypass_rls', COALESCE(previous_bypass, 'off'), true);
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION void_password_reset_tokens() FROM PUBLIC;

CREATE TRIGGER users_void_password_reset_tokens
AFTER UPDATE OF "email", "password_hash", "is_active" ON "users"
FOR EACH ROW
WHEN (
  OLD."email" IS DISTINCT FROM NEW."email"
  OR OLD."password_hash" IS DISTINCT FROM NEW."password_hash"
  OR (OLD."is_active" AND NOT NEW."is_active")
)
EXECUTE FUNCTION void_password_reset_tokens();
