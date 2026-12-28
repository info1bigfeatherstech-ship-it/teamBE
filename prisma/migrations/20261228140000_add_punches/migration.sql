-- CreateEnum
CREATE TYPE "PunchMethod" AS ENUM ('FINGERPRINT', 'FACE', 'MANUAL');

-- CreateEnum
CREATE TYPE "PunchSource" AS ENUM ('TERMINAL', 'MANUAL', 'SIMULATOR');

-- CreateTable
CREATE TABLE "punches" (
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "employee_code" VARCHAR(30) NOT NULL,
    "punched_at" TIMESTAMPTZ(3) NOT NULL,
    "office_date" DATE NOT NULL,
    "shift_date" DATE NOT NULL,
    "shift_id" UUID NOT NULL,
    "method" "PunchMethod" NOT NULL,
    "source" "PunchSource" NOT NULL,
    "device_id" VARCHAR(80),
    "site_id" VARCHAR(80),
    "vendor" VARCHAR(40),
    "raw_event_id" VARCHAR(80),
    "recorded_by_user_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "punches_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "punches_employee_id_punched_at_source_key" ON "punches"("employee_id", "punched_at", "source");

-- CreateIndex
CREATE UNIQUE INDEX "punches_raw_event_id_key" ON "punches"("raw_event_id") WHERE "raw_event_id" IS NOT NULL;

-- CreateIndex
CREATE INDEX "punches_employee_id_punched_at_idx" ON "punches"("employee_id", "punched_at");

-- CreateIndex
CREATE INDEX "punches_office_date_idx" ON "punches"("office_date");

-- CreateIndex
CREATE INDEX "punches_shift_date_idx" ON "punches"("shift_date");

-- CreateIndex
CREATE INDEX "punches_shift_id_idx" ON "punches"("shift_id");

-- CreateIndex
CREATE INDEX "punches_source_idx" ON "punches"("source");

-- AddForeignKey
ALTER TABLE "punches" ADD CONSTRAINT "punches_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "punches" ADD CONSTRAINT "punches_shift_id_fkey" FOREIGN KEY ("shift_id") REFERENCES "shifts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "punches" ADD CONSTRAINT "punches_recorded_by_user_id_fkey" FOREIGN KEY ("recorded_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
