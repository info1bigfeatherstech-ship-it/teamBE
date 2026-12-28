-- CreateEnum
CREATE TYPE "AttendanceStatus" AS ENUM ('PRESENT', 'HALF_DAY', 'ABSENT', 'WEEKLY_OFF', 'MISSING_PUNCH', 'IN_PROGRESS');

-- CreateTable
CREATE TABLE "attendance_days" (
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "shift_id" UUID NOT NULL,
    "status" "AttendanceStatus" NOT NULL,
    "is_weekly_off" BOOLEAN NOT NULL DEFAULT false,
    "check_in_at" TIMESTAMPTZ(3),
    "check_out_at" TIMESTAMPTZ(3),
    "punch_count" INTEGER NOT NULL DEFAULT 0,
    "scheduled_minutes" INTEGER NOT NULL DEFAULT 0,
    "worked_minutes" INTEGER NOT NULL DEFAULT 0,
    "late_minutes" INTEGER NOT NULL DEFAULT 0,
    "early_leave_minutes" INTEGER NOT NULL DEFAULT 0,
    "calculated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "attendance_days_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "attendance_days_employee_id_date_key" ON "attendance_days"("employee_id", "date");

-- CreateIndex
CREATE INDEX "attendance_days_date_idx" ON "attendance_days"("date");

-- CreateIndex
CREATE INDEX "attendance_days_status_date_idx" ON "attendance_days"("status", "date");

-- CreateIndex
CREATE INDEX "attendance_days_shift_id_idx" ON "attendance_days"("shift_id");

-- CreateIndex
CREATE INDEX "punches_employee_id_shift_date_idx" ON "punches"("employee_id", "shift_date");

-- AddForeignKey
ALTER TABLE "attendance_days" ADD CONSTRAINT "attendance_days_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_days" ADD CONSTRAINT "attendance_days_shift_id_fkey" FOREIGN KEY ("shift_id") REFERENCES "shifts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "attendance_days"
  ADD CONSTRAINT "attendance_days_non_negative_chk"
  CHECK (
    "punch_count" >= 0
    AND "scheduled_minutes" >= 0
    AND "worked_minutes" >= 0
    AND "late_minutes" >= 0
    AND "early_leave_minutes" >= 0
  );

ALTER TABLE "attendance_days"
  ADD CONSTRAINT "attendance_days_checkout_chk"
  CHECK ("check_out_at" IS NULL OR ("check_in_at" IS NOT NULL AND "check_out_at" > "check_in_at"));
