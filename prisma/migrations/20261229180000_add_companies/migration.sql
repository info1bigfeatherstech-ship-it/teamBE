-- CreateTable
CREATE TABLE "companies" (
    "id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "code" VARCHAR(50) NOT NULL,
    "timezone" VARCHAR(64) NOT NULL DEFAULT 'Asia/Kolkata',
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "companies_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "companies_code_key" ON "companies"("code");
CREATE INDEX "companies_is_active_idx" ON "companies"("is_active");

INSERT INTO "companies" ("id", "name", "code", "timezone", "is_active", "created_at", "updated_at")
VALUES (gen_random_uuid(), 'Team Centro', 'TEAMCENTRO', 'Asia/Kolkata', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);

ALTER TABLE "users" ADD COLUMN "company_id" UUID;
ALTER TABLE "departments" ADD COLUMN "company_id" UUID;
ALTER TABLE "designations" ADD COLUMN "company_id" UUID;
ALTER TABLE "employees" ADD COLUMN "company_id" UUID;
ALTER TABLE "shifts" ADD COLUMN "company_id" UUID;
ALTER TABLE "employee_shift_assignments" ADD COLUMN "company_id" UUID;
ALTER TABLE "punches" ADD COLUMN "company_id" UUID;
ALTER TABLE "punch_corrections" ADD COLUMN "company_id" UUID;
ALTER TABLE "attendance_days" ADD COLUMN "company_id" UUID;
ALTER TABLE "leave_types" ADD COLUMN "company_id" UUID;
ALTER TABLE "leave_balances" ADD COLUMN "company_id" UUID;
ALTER TABLE "leave_requests" ADD COLUMN "company_id" UUID;
ALTER TABLE "attendance_months" ADD COLUMN "company_id" UUID;

UPDATE "users" SET "company_id" = (SELECT "id" FROM "companies" WHERE "code" = 'TEAMCENTRO');
UPDATE "departments" SET "company_id" = (SELECT "id" FROM "companies" WHERE "code" = 'TEAMCENTRO');
UPDATE "designations" SET "company_id" = (SELECT "id" FROM "companies" WHERE "code" = 'TEAMCENTRO');
UPDATE "employees" SET "company_id" = (SELECT "id" FROM "companies" WHERE "code" = 'TEAMCENTRO');
UPDATE "shifts" SET "company_id" = (SELECT "id" FROM "companies" WHERE "code" = 'TEAMCENTRO');
UPDATE "employee_shift_assignments" SET "company_id" = (SELECT "id" FROM "companies" WHERE "code" = 'TEAMCENTRO');
UPDATE "punches" SET "company_id" = (SELECT "id" FROM "companies" WHERE "code" = 'TEAMCENTRO');
UPDATE "punch_corrections" SET "company_id" = (SELECT "id" FROM "companies" WHERE "code" = 'TEAMCENTRO');
UPDATE "attendance_days" SET "company_id" = (SELECT "id" FROM "companies" WHERE "code" = 'TEAMCENTRO');
UPDATE "leave_types" SET "company_id" = (SELECT "id" FROM "companies" WHERE "code" = 'TEAMCENTRO');
UPDATE "leave_balances" SET "company_id" = (SELECT "id" FROM "companies" WHERE "code" = 'TEAMCENTRO');
UPDATE "leave_requests" SET "company_id" = (SELECT "id" FROM "companies" WHERE "code" = 'TEAMCENTRO');
UPDATE "attendance_months" SET "company_id" = (SELECT "id" FROM "companies" WHERE "code" = 'TEAMCENTRO');

ALTER TABLE "departments" ALTER COLUMN "company_id" SET NOT NULL;
ALTER TABLE "designations" ALTER COLUMN "company_id" SET NOT NULL;
ALTER TABLE "employees" ALTER COLUMN "company_id" SET NOT NULL;
ALTER TABLE "shifts" ALTER COLUMN "company_id" SET NOT NULL;
ALTER TABLE "employee_shift_assignments" ALTER COLUMN "company_id" SET NOT NULL;
ALTER TABLE "punches" ALTER COLUMN "company_id" SET NOT NULL;
ALTER TABLE "punch_corrections" ALTER COLUMN "company_id" SET NOT NULL;
ALTER TABLE "attendance_days" ALTER COLUMN "company_id" SET NOT NULL;
ALTER TABLE "leave_types" ALTER COLUMN "company_id" SET NOT NULL;
ALTER TABLE "leave_balances" ALTER COLUMN "company_id" SET NOT NULL;
ALTER TABLE "leave_requests" ALTER COLUMN "company_id" SET NOT NULL;
ALTER TABLE "attendance_months" ALTER COLUMN "company_id" SET NOT NULL;

DROP INDEX IF EXISTS "users_email_key";
DROP INDEX IF EXISTS "departments_code_key";
DROP INDEX IF EXISTS "departments_name_lower_key";
DROP INDEX IF EXISTS "designations_code_key";
DROP INDEX IF EXISTS "designations_name_lower_key";
DROP INDEX IF EXISTS "employees_employee_code_key";
DROP INDEX IF EXISTS "employees_email_key";
DROP INDEX IF EXISTS "shifts_code_key";
DROP INDEX IF EXISTS "shifts_name_lower_key";
DROP INDEX IF EXISTS "leave_types_code_key";
DROP INDEX IF EXISTS "leave_types_name_lower_key";
DROP INDEX IF EXISTS "attendance_months_month_key";
DROP INDEX IF EXISTS "punches_raw_event_id_key";

CREATE UNIQUE INDEX "users_company_email_key" ON "users"("company_id", "email") WHERE "company_id" IS NOT NULL;
CREATE UNIQUE INDEX "users_platform_email_key" ON "users"("email") WHERE "company_id" IS NULL;
CREATE INDEX "users_company_id_idx" ON "users"("company_id");

CREATE UNIQUE INDEX "departments_company_id_code_key" ON "departments"("company_id", "code");
CREATE UNIQUE INDEX "departments_company_name_lower_key" ON "departments"("company_id", LOWER("name"));
CREATE INDEX "departments_company_id_idx" ON "departments"("company_id");

CREATE UNIQUE INDEX "designations_company_id_code_key" ON "designations"("company_id", "code");
CREATE UNIQUE INDEX "designations_company_name_lower_key" ON "designations"("company_id", LOWER("name"));
CREATE INDEX "designations_company_id_idx" ON "designations"("company_id");

CREATE UNIQUE INDEX "employees_company_id_employee_code_key" ON "employees"("company_id", "employee_code");
CREATE UNIQUE INDEX "employees_company_id_email_key" ON "employees"("company_id", "email");
CREATE INDEX "employees_company_id_idx" ON "employees"("company_id");

CREATE UNIQUE INDEX "shifts_company_id_code_key" ON "shifts"("company_id", "code");
CREATE UNIQUE INDEX "shifts_company_name_lower_key" ON "shifts"("company_id", LOWER("name"));
CREATE INDEX "shifts_company_id_idx" ON "shifts"("company_id");

CREATE INDEX "employee_shift_assignments_company_id_idx" ON "employee_shift_assignments"("company_id");
CREATE INDEX "punches_company_id_idx" ON "punches"("company_id");
CREATE UNIQUE INDEX "punches_company_raw_event_id_key" ON "punches"("company_id", "raw_event_id") WHERE "raw_event_id" IS NOT NULL;
CREATE INDEX "punch_corrections_company_id_idx" ON "punch_corrections"("company_id");
CREATE INDEX "attendance_days_company_id_idx" ON "attendance_days"("company_id");

CREATE UNIQUE INDEX "leave_types_company_id_code_key" ON "leave_types"("company_id", "code");
CREATE UNIQUE INDEX "leave_types_company_name_lower_key" ON "leave_types"("company_id", LOWER("name"));
CREATE INDEX "leave_types_company_id_idx" ON "leave_types"("company_id");
CREATE INDEX "leave_balances_company_id_idx" ON "leave_balances"("company_id");
CREATE INDEX "leave_requests_company_id_idx" ON "leave_requests"("company_id");

CREATE UNIQUE INDEX "attendance_months_company_id_month_key" ON "attendance_months"("company_id", "month");
CREATE INDEX "attendance_months_company_id_idx" ON "attendance_months"("company_id");

ALTER TABLE "users" ADD CONSTRAINT "users_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "departments" ADD CONSTRAINT "departments_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "designations" ADD CONSTRAINT "designations_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "employees" ADD CONSTRAINT "employees_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "employee_shift_assignments" ADD CONSTRAINT "employee_shift_assignments_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "punches" ADD CONSTRAINT "punches_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "punch_corrections" ADD CONSTRAINT "punch_corrections_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "attendance_days" ADD CONSTRAINT "attendance_days_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "leave_types" ADD CONSTRAINT "leave_types_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "leave_balances" ADD CONSTRAINT "leave_balances_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "attendance_months" ADD CONSTRAINT "attendance_months_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
