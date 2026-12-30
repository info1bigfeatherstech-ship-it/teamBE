-- New attendance and leave values. Existing rows keep their current meaning.
ALTER TYPE "AttendanceStatus" ADD VALUE IF NOT EXISTS 'SHORT_DAY';
ALTER TYPE "LeaveDayPart" ADD VALUE IF NOT EXISTS 'SHORT';
ALTER TYPE "LeaveDayPart" ADD VALUE IF NOT EXISTS 'HOURLY';

CREATE TYPE "AttendanceBreakRule" AS ENUM ('HALF_SHIFT', 'ALWAYS', 'NEVER');
CREATE TYPE "AttendanceSinglePunchStatus" AS ENUM ('MISSING_PUNCH', 'ABSENT', 'HALF_DAY');

ALTER TABLE "company_settings"
  ADD COLUMN "attendance_short_day_enabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "attendance_short_day_percent" INTEGER NOT NULL DEFAULT 25,
  ADD COLUMN "attendance_short_day_credit" DECIMAL(3,2) NOT NULL DEFAULT 0.75,
  ADD COLUMN "attendance_break_rule" "AttendanceBreakRule" NOT NULL DEFAULT 'HALF_SHIFT',
  ADD COLUMN "attendance_repeat_punch_minutes" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "attendance_single_punch_status" "AttendanceSinglePunchStatus" NOT NULL DEFAULT 'MISSING_PUNCH',
  ADD COLUMN "leave_short_enabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "leave_hourly_enabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "leave_half_day_charge" DECIMAL(3,2) NOT NULL DEFAULT 0.50,
  ADD COLUMN "leave_short_charge" DECIMAL(3,2) NOT NULL DEFAULT 0.25,
  ADD COLUMN "leave_hourly_max_hours" DECIMAL(4,2) NOT NULL DEFAULT 4.00;

ALTER TABLE "company_settings"
  ADD CONSTRAINT "company_settings_short_day_percent_check"
    CHECK ("attendance_short_day_percent" > 0 AND "attendance_short_day_percent" < "attendance_half_day_percent"),
  ADD CONSTRAINT "company_settings_short_day_credit_check"
    CHECK ("attendance_short_day_credit" > 0 AND "attendance_short_day_credit" <= 1),
  ADD CONSTRAINT "company_settings_repeat_punch_minutes_check"
    CHECK ("attendance_repeat_punch_minutes" >= 0 AND "attendance_repeat_punch_minutes" <= 15),
  ADD CONSTRAINT "company_settings_leave_half_day_charge_check"
    CHECK ("leave_half_day_charge" > 0 AND "leave_half_day_charge" <= 1),
  ADD CONSTRAINT "company_settings_leave_short_charge_check"
    CHECK ("leave_short_charge" > 0 AND "leave_short_charge" <= 1),
  ADD CONSTRAINT "company_settings_leave_hourly_max_hours_check"
    CHECK ("leave_hourly_max_hours" > 0 AND "leave_hourly_max_hours" <= 12);

ALTER TABLE "leave_types"
  ADD COLUMN "allow_short_leave" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "allow_hourly_leave" BOOLEAN NOT NULL DEFAULT false;

UPDATE "leave_types" SET "allow_short_leave" = true WHERE "code" = 'CL';

ALTER TABLE "leave_balances"
  ALTER COLUMN "allocated" TYPE DECIMAL(6,2),
  ALTER COLUMN "used" TYPE DECIMAL(6,2),
  ALTER COLUMN "pending" TYPE DECIMAL(6,2);

ALTER TABLE "leave_requests"
  ALTER COLUMN "days" TYPE DECIMAL(5,2),
  ADD COLUMN "hours" DECIMAL(4,2);
