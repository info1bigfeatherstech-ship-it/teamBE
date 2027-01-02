-- Self check-in, attendance correction requests, notifications, and forgot password.
ALTER TYPE "PunchMethod" ADD VALUE IF NOT EXISTS 'SELF';
ALTER TYPE "PunchSource" ADD VALUE IF NOT EXISTS 'WEB';
ALTER TYPE "PunchSource" ADD VALUE IF NOT EXISTS 'MOBILE';

ALTER TABLE "company_settings"
  ADD COLUMN "attendance_self_check_in_enabled" BOOLEAN NOT NULL DEFAULT false;

CREATE TYPE "CorrectionRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');

CREATE TABLE "correction_requests" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "shift_date" DATE NOT NULL,
    "check_in_at" TIMESTAMPTZ(3),
    "check_out_at" TIMESTAMPTZ(3),
    "reason" VARCHAR(500) NOT NULL,
    "status" "CorrectionRequestStatus" NOT NULL DEFAULT 'PENDING',
    "decision_note" VARCHAR(500),
    "decided_by_user_id" UUID,
    "decided_at" TIMESTAMPTZ(3),
    "cancelled_at" TIMESTAMPTZ(3),
    "correction_ids" UUID[] NOT NULL DEFAULT '{}',
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "correction_requests_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "correction_requests_time_check" CHECK (
      ("check_in_at" IS NOT NULL OR "check_out_at" IS NOT NULL)
      AND ("check_in_at" IS NULL OR "check_out_at" IS NULL OR "check_out_at" > "check_in_at")
    ),
    CONSTRAINT "correction_requests_company_id_fkey"
      FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "correction_requests_company_employee_fkey"
      FOREIGN KEY ("company_id", "employee_id") REFERENCES "employees"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "correction_requests_company_created_by_fkey"
      FOREIGN KEY ("company_id", "created_by_user_id") REFERENCES "users"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "correction_requests_company_decided_by_fkey"
      FOREIGN KEY ("company_id", "decided_by_user_id") REFERENCES "users"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "correction_requests_company_id_id_key" ON "correction_requests"("company_id", "id");
CREATE INDEX "correction_requests_company_id_status_shift_date_idx" ON "correction_requests"("company_id", "status", "shift_date");
CREATE INDEX "correction_requests_employee_id_created_at_idx" ON "correction_requests"("employee_id", "created_at");
CREATE UNIQUE INDEX "correction_requests_one_pending_key" ON "correction_requests"("employee_id", "shift_date") WHERE "status" = 'PENDING';

CREATE TABLE "notifications" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "type" VARCHAR(60) NOT NULL,
    "title" VARCHAR(160) NOT NULL,
    "body" VARCHAR(500) NOT NULL,
    "entity_type" VARCHAR(40),
    "entity_id" UUID,
    "read_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "notifications_company_id_fkey"
      FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "notifications_company_user_fkey"
      FOREIGN KEY ("company_id", "user_id") REFERENCES "users"("company_id", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "notifications_user_id_created_at_idx" ON "notifications"("user_id", "created_at");
CREATE INDEX "notifications_user_id_read_at_idx" ON "notifications"("user_id", "read_at");
CREATE INDEX "notifications_company_id_idx" ON "notifications"("company_id");
CREATE INDEX "notifications_created_at_idx" ON "notifications"("created_at");

CREATE TABLE "password_reset_tokens" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "token_hash" VARCHAR(64) NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "used_at" TIMESTAMPTZ(3),
    "created_by_ip" VARCHAR(64),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "password_reset_tokens_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "password_reset_tokens_user_id_fkey"
      FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "password_reset_tokens_token_hash_key" ON "password_reset_tokens"("token_hash");
CREATE INDEX "password_reset_tokens_user_id_created_at_idx" ON "password_reset_tokens"("user_id", "created_at");
CREATE INDEX "password_reset_tokens_expires_at_idx" ON "password_reset_tokens"("expires_at");

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "correction_requests", "notifications", "password_reset_tokens" TO team_centro_app;

ALTER TABLE "correction_requests" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "correction_requests" FORCE ROW LEVEL SECURITY;
CREATE POLICY correction_requests_isolation ON "correction_requests"
  USING (app_rls_bypass() OR company_id = app_current_company_id())
  WITH CHECK (app_rls_bypass() OR company_id = app_current_company_id());

ALTER TABLE "notifications" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "notifications" FORCE ROW LEVEL SECURITY;
CREATE POLICY notifications_isolation ON "notifications"
  USING (app_rls_bypass() OR company_id = app_current_company_id())
  WITH CHECK (app_rls_bypass() OR company_id = app_current_company_id());

-- Reset tokens are handled only by trusted auth code.
ALTER TABLE "password_reset_tokens" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "password_reset_tokens" FORCE ROW LEVEL SECURITY;
CREATE POLICY password_reset_tokens_trusted ON "password_reset_tokens"
  USING (app_rls_bypass())
  WITH CHECK (app_rls_bypass());
