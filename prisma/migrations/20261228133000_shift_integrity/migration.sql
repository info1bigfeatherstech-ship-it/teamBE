-- Keep weekly offs present on every shift row.
UPDATE "shifts" SET "weekly_off_days" = '{}' WHERE "weekly_off_days" IS NULL;
ALTER TABLE "shifts" ALTER COLUMN "weekly_off_days" SET DEFAULT '{}';
ALTER TABLE "shifts" ALTER COLUMN "weekly_off_days" SET NOT NULL;

ALTER TABLE "shifts"
  ADD CONSTRAINT "shifts_time_format_chk"
  CHECK (
    "start_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    AND "end_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
  );

ALTER TABLE "shifts"
  ADD CONSTRAINT "shifts_time_distinct_chk"
  CHECK ("start_time" <> "end_time");

ALTER TABLE "shifts"
  ADD CONSTRAINT "shifts_grace_minutes_chk"
  CHECK ("grace_minutes" >= 0 AND "grace_minutes" <= 180);

ALTER TABLE "shifts"
  ADD CONSTRAINT "shifts_break_minutes_chk"
  CHECK ("break_minutes" >= 0 AND "break_minutes" <= 180);

ALTER TABLE "employee_shift_assignments"
  ADD CONSTRAINT "employee_shift_assignments_range_chk"
  CHECK ("effective_to" IS NULL OR "effective_to" >= "effective_from");

CREATE EXTENSION IF NOT EXISTS btree_gist;

ALTER TABLE "employee_shift_assignments"
  ADD CONSTRAINT "employee_shift_assignments_no_overlap"
  EXCLUDE USING gist (
    "employee_id" WITH =,
    daterange("effective_from", "effective_to", '[]') WITH &&
  );
