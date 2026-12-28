ALTER TABLE "attendance_days"
  ADD COLUMN "last_punch_at" TIMESTAMPTZ(3),
  ADD COLUMN "shift_ends_at" TIMESTAMPTZ(3),
  ADD COLUMN "is_finalized" BOOLEAN NOT NULL DEFAULT false;

UPDATE "attendance_days" a
SET "shift_ends_at" = (
  (a."date" + s."end_time"::time + CASE WHEN s."crosses_midnight" THEN INTERVAL '1 day' ELSE INTERVAL '0' END)
  AT TIME ZONE 'Asia/Kolkata'
)
FROM "shifts" s
WHERE s."id" = a."shift_id";

UPDATE "attendance_days" a
SET "last_punch_at" = (
  SELECT MAX(p."punched_at") FROM "punches" p
  WHERE p."employee_id" = a."employee_id" AND p."shift_date" = a."date"
);

UPDATE "attendance_days"
SET "is_finalized" = "calculated_at" >= "shift_ends_at";

UPDATE "attendance_days"
SET "check_out_at" = NULL
WHERE "is_finalized" = false;

ALTER TABLE "attendance_days" ALTER COLUMN "shift_ends_at" SET NOT NULL;

-- CreateIndex
CREATE INDEX "attendance_days_is_finalized_shift_ends_at_idx" ON "attendance_days"("is_finalized", "shift_ends_at");

ALTER TABLE "attendance_days"
  ADD CONSTRAINT "attendance_days_finalized_checkout_chk"
  CHECK ("is_finalized" OR "check_out_at" IS NULL);
