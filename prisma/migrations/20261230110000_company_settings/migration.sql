-- CreateEnum
CREATE TYPE "PayrollDayBasis" AS ENUM ('CALENDAR', 'WORKING');

-- CreateTable
CREATE TABLE "company_settings" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "attendance_full_day_percent" INTEGER NOT NULL DEFAULT 75,
    "attendance_half_day_percent" INTEGER NOT NULL DEFAULT 40,
    "leave_half_day_enabled" BOOLEAN NOT NULL DEFAULT true,
    "payroll_day_basis" "PayrollDayBasis" NOT NULL DEFAULT 'CALENDAR',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "company_settings_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "company_settings_full_day_percent_check"
      CHECK ("attendance_full_day_percent" > 0 AND "attendance_full_day_percent" <= 100),
    CONSTRAINT "company_settings_half_day_percent_check"
      CHECK ("attendance_half_day_percent" > 0 AND "attendance_half_day_percent" < "attendance_full_day_percent")
);

CREATE UNIQUE INDEX "company_settings_company_id_key" ON "company_settings"("company_id");
CREATE UNIQUE INDEX "company_settings_company_id_id_key" ON "company_settings"("company_id", "id");

ALTER TABLE "company_settings"
  ADD CONSTRAINT "company_settings_company_id_fkey"
  FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Existing companies keep the current product defaults.
INSERT INTO "company_settings" (
  "id",
  "company_id",
  "attendance_full_day_percent",
  "attendance_half_day_percent",
  "leave_half_day_enabled",
  "payroll_day_basis",
  "created_at",
  "updated_at"
)
SELECT
  gen_random_uuid(),
  c."id",
  75,
  40,
  true,
  'CALENDAR',
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
FROM "companies" c
WHERE NOT EXISTS (
  SELECT 1 FROM "company_settings" s WHERE s."company_id" = c."id"
);

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "company_settings" TO team_centro_app;

-- Company admins may update their own timezone through settings. Application code
-- still limits which company columns they can change.
DROP POLICY IF EXISTS companies_isolation ON "companies";
CREATE POLICY companies_isolation ON "companies"
  USING (app_rls_bypass() OR app_is_platform_admin() OR id = app_current_company_id())
  WITH CHECK (app_rls_bypass() OR app_is_platform_admin() OR id = app_current_company_id());

ALTER TABLE "company_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "company_settings" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS company_settings_isolation ON "company_settings";
CREATE POLICY company_settings_isolation ON "company_settings"
  USING (app_rls_bypass() OR company_id = app_current_company_id())
  WITH CHECK (app_rls_bypass() OR company_id = app_current_company_id());
