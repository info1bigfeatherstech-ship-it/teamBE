-- Project teams: manager owns the project; leads and members are project roles.
-- HR reporting stays Employee → Manager and is not stored here.

ALTER TABLE "task_projects"
  ADD COLUMN "manager_employee_id" UUID;

UPDATE "task_projects" AS project
SET "manager_employee_id" = employee."id"
FROM "employees" AS employee
JOIN "users" AS login ON login."id" = employee."user_id"
JOIN "roles" AS role ON role."id" = login."role_id"
WHERE employee."user_id" = project."created_by_user_id"
  AND employee."company_id" = project."company_id"
  AND role."code" = 'MANAGER';

CREATE INDEX "task_projects_manager_employee_id_idx" ON "task_projects"("manager_employee_id");

ALTER TABLE "task_projects"
  ADD CONSTRAINT "task_projects_company_manager_fkey"
  FOREIGN KEY ("company_id", "manager_employee_id") REFERENCES "employees"("company_id", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "task_project_leads" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "task_project_leads_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "task_project_members" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "lead_employee_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "task_project_members_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "task_project_members_not_own_lead_check"
      CHECK ("employee_id" <> "lead_employee_id")
);

CREATE UNIQUE INDEX "task_project_leads_project_id_employee_id_key" ON "task_project_leads"("project_id", "employee_id");
CREATE UNIQUE INDEX "task_project_leads_company_id_id_key" ON "task_project_leads"("company_id", "id");
CREATE INDEX "task_project_leads_company_id_idx" ON "task_project_leads"("company_id");
CREATE INDEX "task_project_leads_employee_id_idx" ON "task_project_leads"("employee_id");

CREATE UNIQUE INDEX "task_project_members_project_id_employee_id_key" ON "task_project_members"("project_id", "employee_id");
CREATE UNIQUE INDEX "task_project_members_company_id_id_key" ON "task_project_members"("company_id", "id");
CREATE INDEX "task_project_members_company_id_idx" ON "task_project_members"("company_id");
CREATE INDEX "task_project_members_employee_id_idx" ON "task_project_members"("employee_id");
CREATE INDEX "task_project_members_lead_employee_id_idx" ON "task_project_members"("lead_employee_id");

ALTER TABLE "task_project_leads"
  ADD CONSTRAINT "task_project_leads_company_id_fkey"
  FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "task_project_leads"
  ADD CONSTRAINT "task_project_leads_company_project_fkey"
  FOREIGN KEY ("company_id", "project_id") REFERENCES "task_projects"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "task_project_leads"
  ADD CONSTRAINT "task_project_leads_company_employee_fkey"
  FOREIGN KEY ("company_id", "employee_id") REFERENCES "employees"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "task_project_members"
  ADD CONSTRAINT "task_project_members_company_id_fkey"
  FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "task_project_members"
  ADD CONSTRAINT "task_project_members_company_project_fkey"
  FOREIGN KEY ("company_id", "project_id") REFERENCES "task_projects"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "task_project_members"
  ADD CONSTRAINT "task_project_members_company_employee_fkey"
  FOREIGN KEY ("company_id", "employee_id") REFERENCES "employees"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "task_project_members"
  ADD CONSTRAINT "task_project_members_company_lead_fkey"
  FOREIGN KEY ("company_id", "lead_employee_id") REFERENCES "employees"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "task_project_leads" TO team_centro_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "task_project_members" TO team_centro_app;

ALTER TABLE "task_project_leads" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "task_project_leads" FORCE ROW LEVEL SECURITY;
CREATE POLICY task_project_leads_isolation ON "task_project_leads"
  USING (app_rls_bypass() OR company_id = app_current_company_id())
  WITH CHECK (app_rls_bypass() OR company_id = app_current_company_id());

ALTER TABLE "task_project_members" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "task_project_members" FORCE ROW LEVEL SECURITY;
CREATE POLICY task_project_members_isolation ON "task_project_members"
  USING (app_rls_bypass() OR company_id = app_current_company_id())
  WITH CHECK (app_rls_bypass() OR company_id = app_current_company_id());

UPDATE "roles"
SET "description" = 'Leads project work and assigns project members. Does not approve leave or attendance',
    "updated_at" = CURRENT_TIMESTAMP
WHERE "code" = 'TEAM_LEAD';
