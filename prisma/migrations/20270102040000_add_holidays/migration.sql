-- Company holiday calendar.
ALTER TYPE "AttendanceStatus" ADD VALUE IF NOT EXISTS 'HOLIDAY';

CREATE TABLE "holidays" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "description" VARCHAR(500),
    "created_by_user_id" UUID NOT NULL,
    "updated_by_user_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "holidays_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "holidays_name_check" CHECK (char_length(btrim("name")) >= 2)
);

CREATE UNIQUE INDEX "holidays_company_id_date_key" ON "holidays"("company_id", "date");
CREATE UNIQUE INDEX "holidays_company_id_id_key" ON "holidays"("company_id", "id");
CREATE INDEX "holidays_created_by_user_id_idx" ON "holidays"("created_by_user_id");
CREATE INDEX "holidays_updated_by_user_id_idx" ON "holidays"("updated_by_user_id");

ALTER TABLE "holidays"
  ADD CONSTRAINT "holidays_company_id_fkey"
  FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "holidays_company_created_by_fkey"
  FOREIGN KEY ("company_id", "created_by_user_id") REFERENCES "users"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "holidays_company_updated_by_fkey"
  FOREIGN KEY ("company_id", "updated_by_user_id") REFERENCES "users"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "attendance_days" ADD COLUMN "holiday_id" UUID;
CREATE INDEX "attendance_days_holiday_id_idx" ON "attendance_days"("holiday_id");
ALTER TABLE "attendance_days"
  ADD CONSTRAINT "attendance_days_company_holiday_fkey"
  FOREIGN KEY ("company_id", "holiday_id") REFERENCES "holidays"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "leave_requests"
  ADD COLUMN "charged_dates" DATE[] NOT NULL DEFAULT '{}',
  ADD COLUMN "cancellation_reason" VARCHAR(500);

-- Rebuild the charged dates of existing requests. A multi-day request keeps an
-- empty list when today's shifts no longer explain its stored day count.
SELECT set_config('app.bypass_rls', 'on', true);

UPDATE "leave_requests"
SET "charged_dates" = ARRAY["from_date"]
WHERE "from_date" = "to_date";

UPDATE "leave_requests" AS request
SET "charged_dates" = rebuilt.dates
FROM (
  SELECT r."id", array_agg(d.day::date ORDER BY d.day) AS dates
  FROM "leave_requests" r
  CROSS JOIN LATERAL generate_series(r."from_date"::timestamp, r."to_date"::timestamp, interval '1 day') AS d(day)
  JOIN "employee_shift_assignments" a
    ON a."employee_id" = r."employee_id"
   AND a."effective_from" <= d.day::date
   AND (a."effective_to" IS NULL OR a."effective_to" >= d.day::date)
  JOIN "shifts" s ON s."id" = a."shift_id"
  WHERE r."from_date" < r."to_date"
    AND r."day_part" = 'FULL'
    AND NOT (EXTRACT(DOW FROM d.day)::int = ANY (s."weekly_off_days"))
  GROUP BY r."id"
) AS rebuilt
WHERE request."id" = rebuilt."id"
  AND cardinality(rebuilt.dates) = request."days";

SELECT set_config('app.bypass_rls', 'off', true);

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "holidays" TO team_centro_app;

ALTER TABLE "holidays" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "holidays" FORCE ROW LEVEL SECURITY;
CREATE POLICY holidays_isolation ON "holidays"
  USING (app_rls_bypass() OR company_id = app_current_company_id())
  WITH CHECK (app_rls_bypass() OR company_id = app_current_company_id());
