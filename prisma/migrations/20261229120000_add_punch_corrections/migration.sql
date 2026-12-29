-- AlterTable
ALTER TABLE "punches" ADD COLUMN "is_ignored" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE INDEX "punches_employee_id_shift_date_is_ignored_idx" ON "punches"("employee_id", "shift_date", "is_ignored");

-- CreateEnum
CREATE TYPE "PunchCorrectionType" AS ENUM ('ADD', 'IGNORE', 'RESTORE');

-- CreateTable
CREATE TABLE "punch_corrections" (
    "id" UUID NOT NULL,
    "type" "PunchCorrectionType" NOT NULL,
    "employee_id" UUID NOT NULL,
    "punch_id" UUID NOT NULL,
    "shift_date" DATE NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "previous_status" "AttendanceStatus",
    "new_status" "AttendanceStatus",
    "previous_punch_count" INTEGER NOT NULL DEFAULT 0,
    "new_punch_count" INTEGER NOT NULL DEFAULT 0,
    "previous_worked_minutes" INTEGER NOT NULL DEFAULT 0,
    "new_worked_minutes" INTEGER NOT NULL DEFAULT 0,
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "punch_corrections_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "punch_corrections_employee_id_created_at_idx" ON "punch_corrections"("employee_id", "created_at");

-- CreateIndex
CREATE INDEX "punch_corrections_punch_id_created_at_idx" ON "punch_corrections"("punch_id", "created_at");

-- CreateIndex
CREATE INDEX "punch_corrections_shift_date_idx" ON "punch_corrections"("shift_date");

-- CreateIndex
CREATE INDEX "punch_corrections_type_created_at_idx" ON "punch_corrections"("type", "created_at");

-- AddForeignKey
ALTER TABLE "punch_corrections" ADD CONSTRAINT "punch_corrections_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "punch_corrections" ADD CONSTRAINT "punch_corrections_punch_id_fkey" FOREIGN KEY ("punch_id") REFERENCES "punches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "punch_corrections" ADD CONSTRAINT "punch_corrections_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
