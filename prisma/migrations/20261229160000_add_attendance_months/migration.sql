-- CreateEnum
CREATE TYPE "AttendanceMonthStatus" AS ENUM ('OPEN', 'CLOSED');

-- CreateTable
CREATE TABLE "attendance_months" (
    "id" UUID NOT NULL,
    "month" VARCHAR(7) NOT NULL,
    "status" "AttendanceMonthStatus" NOT NULL DEFAULT 'OPEN',
    "close_note" VARCHAR(500),
    "closed_at" TIMESTAMPTZ(3),
    "closed_by_user_id" UUID,
    "reopen_reason" VARCHAR(500),
    "reopened_at" TIMESTAMPTZ(3),
    "reopened_by_user_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "attendance_months_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "attendance_months_month_key" ON "attendance_months"("month");
CREATE INDEX "attendance_months_status_idx" ON "attendance_months"("status");

ALTER TABLE "attendance_months"
  ADD CONSTRAINT "attendance_months_month_chk"
  CHECK ("month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$');

ALTER TABLE "attendance_months"
  ADD CONSTRAINT "attendance_months_closed_by_user_id_fkey"
  FOREIGN KEY ("closed_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "attendance_months"
  ADD CONSTRAINT "attendance_months_reopened_by_user_id_fkey"
  FOREIGN KEY ("reopened_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
