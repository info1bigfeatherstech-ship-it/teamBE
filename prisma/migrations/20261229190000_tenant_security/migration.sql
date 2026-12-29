-- Same-company unique keys so composite foreign keys can reject cross-tenant links.
CREATE UNIQUE INDEX "users_company_id_id_key" ON "users"("company_id", "id");
CREATE UNIQUE INDEX "departments_company_id_id_key" ON "departments"("company_id", "id");
CREATE UNIQUE INDEX "designations_company_id_id_key" ON "designations"("company_id", "id");
CREATE UNIQUE INDEX "employees_company_id_id_key" ON "employees"("company_id", "id");
CREATE UNIQUE INDEX "shifts_company_id_id_key" ON "shifts"("company_id", "id");
CREATE UNIQUE INDEX "employee_shift_assignments_company_id_id_key" ON "employee_shift_assignments"("company_id", "id");
CREATE UNIQUE INDEX "punches_company_id_id_key" ON "punches"("company_id", "id");
CREATE UNIQUE INDEX "punch_corrections_company_id_id_key" ON "punch_corrections"("company_id", "id");
CREATE UNIQUE INDEX "leave_types_company_id_id_key" ON "leave_types"("company_id", "id");
CREATE UNIQUE INDEX "leave_balances_company_id_id_key" ON "leave_balances"("company_id", "id");
CREATE UNIQUE INDEX "leave_requests_company_id_id_key" ON "leave_requests"("company_id", "id");
CREATE UNIQUE INDEX "attendance_days_company_id_id_key" ON "attendance_days"("company_id", "id");
CREATE UNIQUE INDEX "attendance_months_company_id_id_key" ON "attendance_months"("company_id", "id");

ALTER TABLE "employees" ADD CONSTRAINT "employees_company_department_fkey"
  FOREIGN KEY ("company_id", "department_id") REFERENCES "departments"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "employees" ADD CONSTRAINT "employees_company_designation_fkey"
  FOREIGN KEY ("company_id", "designation_id") REFERENCES "designations"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "employees" ADD CONSTRAINT "employees_company_manager_fkey"
  FOREIGN KEY ("company_id", "reporting_manager_id") REFERENCES "employees"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "employees" ADD CONSTRAINT "employees_company_user_fkey"
  FOREIGN KEY ("company_id", "user_id") REFERENCES "users"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "employee_shift_assignments" ADD CONSTRAINT "employee_shift_assignments_company_employee_fkey"
  FOREIGN KEY ("company_id", "employee_id") REFERENCES "employees"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "employee_shift_assignments" ADD CONSTRAINT "employee_shift_assignments_company_shift_fkey"
  FOREIGN KEY ("company_id", "shift_id") REFERENCES "shifts"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "punches" ADD CONSTRAINT "punches_company_employee_fkey"
  FOREIGN KEY ("company_id", "employee_id") REFERENCES "employees"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "punches" ADD CONSTRAINT "punches_company_shift_fkey"
  FOREIGN KEY ("company_id", "shift_id") REFERENCES "shifts"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "punches" ADD CONSTRAINT "punches_company_recorded_by_fkey"
  FOREIGN KEY ("company_id", "recorded_by_user_id") REFERENCES "users"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "punch_corrections" ADD CONSTRAINT "punch_corrections_company_employee_fkey"
  FOREIGN KEY ("company_id", "employee_id") REFERENCES "employees"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "punch_corrections" ADD CONSTRAINT "punch_corrections_company_punch_fkey"
  FOREIGN KEY ("company_id", "punch_id") REFERENCES "punches"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "punch_corrections" ADD CONSTRAINT "punch_corrections_company_created_by_fkey"
  FOREIGN KEY ("company_id", "created_by_user_id") REFERENCES "users"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "leave_balances" ADD CONSTRAINT "leave_balances_company_employee_fkey"
  FOREIGN KEY ("company_id", "employee_id") REFERENCES "employees"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "leave_balances" ADD CONSTRAINT "leave_balances_company_leave_type_fkey"
  FOREIGN KEY ("company_id", "leave_type_id") REFERENCES "leave_types"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_company_employee_fkey"
  FOREIGN KEY ("company_id", "employee_id") REFERENCES "employees"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_company_leave_type_fkey"
  FOREIGN KEY ("company_id", "leave_type_id") REFERENCES "leave_types"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_company_decided_by_fkey"
  FOREIGN KEY ("company_id", "decided_by_user_id") REFERENCES "users"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_company_cancelled_by_fkey"
  FOREIGN KEY ("company_id", "cancelled_by_user_id") REFERENCES "users"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_company_created_by_fkey"
  FOREIGN KEY ("company_id", "created_by_user_id") REFERENCES "users"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "attendance_days" ADD CONSTRAINT "attendance_days_company_employee_fkey"
  FOREIGN KEY ("company_id", "employee_id") REFERENCES "employees"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "attendance_days" ADD CONSTRAINT "attendance_days_company_shift_fkey"
  FOREIGN KEY ("company_id", "shift_id") REFERENCES "shifts"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "attendance_days" ADD CONSTRAINT "attendance_days_company_leave_request_fkey"
  FOREIGN KEY ("company_id", "leave_request_id") REFERENCES "leave_requests"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "attendance_months" ADD CONSTRAINT "attendance_months_company_closed_by_fkey"
  FOREIGN KEY ("company_id", "closed_by_user_id") REFERENCES "users"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "attendance_months" ADD CONSTRAINT "attendance_months_company_reopened_by_fkey"
  FOREIGN KEY ("company_id", "reopened_by_user_id") REFERENCES "users"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'team_centro_app') THEN
    CREATE ROLE team_centro_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
  END IF;
END
$$;

GRANT team_centro_app TO CURRENT_USER;
GRANT USAGE ON SCHEMA public TO team_centro_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO team_centro_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO team_centro_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO team_centro_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO team_centro_app;

CREATE OR REPLACE FUNCTION app_rls_bypass()
RETURNS boolean
LANGUAGE sql
STABLE
AS $$
  SELECT current_setting('app.bypass_rls', true) = 'on';
$$;

CREATE OR REPLACE FUNCTION app_current_company_id()
RETURNS uuid
LANGUAGE sql
STABLE
AS $$
  SELECT NULLIF(current_setting('app.company_id', true), '')::uuid;
$$;

CREATE OR REPLACE FUNCTION app_is_platform_admin()
RETURNS boolean
LANGUAGE sql
STABLE
AS $$
  SELECT current_setting('app.platform_admin', true) = 'on';
$$;

GRANT EXECUTE ON FUNCTION app_rls_bypass() TO team_centro_app;
GRANT EXECUTE ON FUNCTION app_current_company_id() TO team_centro_app;
GRANT EXECUTE ON FUNCTION app_is_platform_admin() TO team_centro_app;

ALTER TABLE "companies" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "companies" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS companies_isolation ON "companies";
CREATE POLICY companies_isolation ON "companies"
  USING (app_rls_bypass() OR app_is_platform_admin() OR id = app_current_company_id())
  WITH CHECK (app_rls_bypass() OR app_is_platform_admin());

ALTER TABLE "users" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "users" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS users_isolation ON "users";
CREATE POLICY users_isolation ON "users"
  USING (
    app_rls_bypass()
    OR (company_id IS NOT NULL AND company_id = app_current_company_id())
    OR (app_is_platform_admin() AND company_id IS NULL)
  )
  WITH CHECK (
    app_rls_bypass()
    OR (company_id IS NOT NULL AND company_id = app_current_company_id())
    OR (app_is_platform_admin() AND company_id IS NULL)
  );

ALTER TABLE "departments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "departments" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS departments_isolation ON "departments";
CREATE POLICY departments_isolation ON "departments"
  USING (app_rls_bypass() OR company_id = app_current_company_id())
  WITH CHECK (app_rls_bypass() OR company_id = app_current_company_id());

ALTER TABLE "designations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "designations" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS designations_isolation ON "designations";
CREATE POLICY designations_isolation ON "designations"
  USING (app_rls_bypass() OR company_id = app_current_company_id())
  WITH CHECK (app_rls_bypass() OR company_id = app_current_company_id());

ALTER TABLE "employees" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "employees" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS employees_isolation ON "employees";
CREATE POLICY employees_isolation ON "employees"
  USING (app_rls_bypass() OR company_id = app_current_company_id())
  WITH CHECK (app_rls_bypass() OR company_id = app_current_company_id());

ALTER TABLE "shifts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "shifts" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS shifts_isolation ON "shifts";
CREATE POLICY shifts_isolation ON "shifts"
  USING (app_rls_bypass() OR company_id = app_current_company_id())
  WITH CHECK (app_rls_bypass() OR company_id = app_current_company_id());

ALTER TABLE "employee_shift_assignments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "employee_shift_assignments" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS employee_shift_assignments_isolation ON "employee_shift_assignments";
CREATE POLICY employee_shift_assignments_isolation ON "employee_shift_assignments"
  USING (app_rls_bypass() OR company_id = app_current_company_id())
  WITH CHECK (app_rls_bypass() OR company_id = app_current_company_id());

ALTER TABLE "punches" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "punches" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS punches_isolation ON "punches";
CREATE POLICY punches_isolation ON "punches"
  USING (app_rls_bypass() OR company_id = app_current_company_id())
  WITH CHECK (app_rls_bypass() OR company_id = app_current_company_id());

ALTER TABLE "punch_corrections" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "punch_corrections" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS punch_corrections_isolation ON "punch_corrections";
CREATE POLICY punch_corrections_isolation ON "punch_corrections"
  USING (app_rls_bypass() OR company_id = app_current_company_id())
  WITH CHECK (app_rls_bypass() OR company_id = app_current_company_id());

ALTER TABLE "attendance_days" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "attendance_days" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS attendance_days_isolation ON "attendance_days";
CREATE POLICY attendance_days_isolation ON "attendance_days"
  USING (app_rls_bypass() OR company_id = app_current_company_id())
  WITH CHECK (app_rls_bypass() OR company_id = app_current_company_id());

ALTER TABLE "leave_types" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "leave_types" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS leave_types_isolation ON "leave_types";
CREATE POLICY leave_types_isolation ON "leave_types"
  USING (app_rls_bypass() OR company_id = app_current_company_id())
  WITH CHECK (app_rls_bypass() OR company_id = app_current_company_id());

ALTER TABLE "leave_balances" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "leave_balances" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS leave_balances_isolation ON "leave_balances";
CREATE POLICY leave_balances_isolation ON "leave_balances"
  USING (app_rls_bypass() OR company_id = app_current_company_id())
  WITH CHECK (app_rls_bypass() OR company_id = app_current_company_id());

ALTER TABLE "leave_requests" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "leave_requests" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS leave_requests_isolation ON "leave_requests";
CREATE POLICY leave_requests_isolation ON "leave_requests"
  USING (app_rls_bypass() OR company_id = app_current_company_id())
  WITH CHECK (app_rls_bypass() OR company_id = app_current_company_id());

ALTER TABLE "attendance_months" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "attendance_months" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS attendance_months_isolation ON "attendance_months";
CREATE POLICY attendance_months_isolation ON "attendance_months"
  USING (app_rls_bypass() OR company_id = app_current_company_id())
  WITH CHECK (app_rls_bypass() OR company_id = app_current_company_id());
