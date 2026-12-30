-- Task enums and tables. TEAM_LEAD is a roles row, seeded separately.
CREATE TYPE "TaskStatus" AS ENUM ('TODO', 'IN_PROGRESS', 'BLOCKED', 'DONE', 'CANCELLED');
CREATE TYPE "TaskPriority" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'URGENT');
CREATE TYPE "TaskAssignScope" AS ENUM ('PERSONAL', 'USERS', 'TEAM', 'DEPARTMENT');

CREATE TABLE "task_projects" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "description" VARCHAR(500),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "task_projects_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "tasks" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "project_id" UUID,
    "title" VARCHAR(160) NOT NULL,
    "description" VARCHAR(4000),
    "status" "TaskStatus" NOT NULL DEFAULT 'TODO',
    "priority" "TaskPriority" NOT NULL DEFAULT 'MEDIUM',
    "assign_scope" "TaskAssignScope" NOT NULL DEFAULT 'USERS',
    "start_date" DATE,
    "due_date" DATE,
    "created_by_user_id" UUID NOT NULL,
    "created_by_employee_id" UUID,
    "cancelled_by_user_id" UUID,
    "cancelled_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "tasks_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "tasks_due_after_start_check"
      CHECK ("start_date" IS NULL OR "due_date" IS NULL OR "due_date" >= "start_date")
);

CREATE TABLE "task_assignees" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "status" "TaskStatus" NOT NULL DEFAULT 'TODO',
    "progress_percent" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "task_assignees_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "task_assignees_progress_check"
      CHECK ("progress_percent" >= 0 AND "progress_percent" <= 100)
);

CREATE TABLE "task_checklist_items" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "is_done" BOOLEAN NOT NULL DEFAULT false,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "task_checklist_items_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "task_comments" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "body" VARCHAR(2000) NOT NULL,
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "task_comments_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "task_proofs" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "url" VARCHAR(1000) NOT NULL,
    "label" VARCHAR(160),
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "task_proofs_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "task_activity" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "actor_user_id" UUID NOT NULL,
    "action" VARCHAR(40) NOT NULL,
    "detail" VARCHAR(500),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "task_activity_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "task_projects_company_id_id_key" ON "task_projects"("company_id", "id");
CREATE INDEX "task_projects_company_id_idx" ON "task_projects"("company_id");
CREATE INDEX "task_projects_is_active_idx" ON "task_projects"("is_active");

CREATE UNIQUE INDEX "tasks_company_id_id_key" ON "tasks"("company_id", "id");
CREATE INDEX "tasks_company_id_idx" ON "tasks"("company_id");
CREATE INDEX "tasks_project_id_idx" ON "tasks"("project_id");
CREATE INDEX "tasks_status_due_date_idx" ON "tasks"("status", "due_date");
CREATE INDEX "tasks_created_by_user_id_idx" ON "tasks"("created_by_user_id");
CREATE INDEX "tasks_created_by_employee_id_idx" ON "tasks"("created_by_employee_id");

CREATE UNIQUE INDEX "task_assignees_task_id_employee_id_key" ON "task_assignees"("task_id", "employee_id");
CREATE UNIQUE INDEX "task_assignees_company_id_id_key" ON "task_assignees"("company_id", "id");
CREATE INDEX "task_assignees_company_id_idx" ON "task_assignees"("company_id");
CREATE INDEX "task_assignees_employee_id_status_idx" ON "task_assignees"("employee_id", "status");

CREATE UNIQUE INDEX "task_checklist_items_company_id_id_key" ON "task_checklist_items"("company_id", "id");
CREATE INDEX "task_checklist_items_company_id_idx" ON "task_checklist_items"("company_id");
CREATE INDEX "task_checklist_items_task_id_sort_order_idx" ON "task_checklist_items"("task_id", "sort_order");

CREATE UNIQUE INDEX "task_comments_company_id_id_key" ON "task_comments"("company_id", "id");
CREATE INDEX "task_comments_company_id_idx" ON "task_comments"("company_id");
CREATE INDEX "task_comments_task_id_created_at_idx" ON "task_comments"("task_id", "created_at");

CREATE UNIQUE INDEX "task_proofs_company_id_id_key" ON "task_proofs"("company_id", "id");
CREATE INDEX "task_proofs_company_id_idx" ON "task_proofs"("company_id");
CREATE INDEX "task_proofs_task_id_created_at_idx" ON "task_proofs"("task_id", "created_at");

CREATE UNIQUE INDEX "task_activity_company_id_id_key" ON "task_activity"("company_id", "id");
CREATE INDEX "task_activity_company_id_idx" ON "task_activity"("company_id");
CREATE INDEX "task_activity_task_id_created_at_idx" ON "task_activity"("task_id", "created_at");

ALTER TABLE "task_projects"
  ADD CONSTRAINT "task_projects_company_id_fkey"
  FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "task_projects"
  ADD CONSTRAINT "task_projects_company_created_by_fkey"
  FOREIGN KEY ("company_id", "created_by_user_id") REFERENCES "users"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "tasks"
  ADD CONSTRAINT "tasks_company_id_fkey"
  FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tasks"
  ADD CONSTRAINT "tasks_company_project_fkey"
  FOREIGN KEY ("company_id", "project_id") REFERENCES "task_projects"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tasks"
  ADD CONSTRAINT "tasks_company_created_by_fkey"
  FOREIGN KEY ("company_id", "created_by_user_id") REFERENCES "users"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tasks"
  ADD CONSTRAINT "tasks_company_created_by_employee_fkey"
  FOREIGN KEY ("company_id", "created_by_employee_id") REFERENCES "employees"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tasks"
  ADD CONSTRAINT "tasks_company_cancelled_by_fkey"
  FOREIGN KEY ("company_id", "cancelled_by_user_id") REFERENCES "users"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "task_assignees"
  ADD CONSTRAINT "task_assignees_company_id_fkey"
  FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "task_assignees"
  ADD CONSTRAINT "task_assignees_company_task_fkey"
  FOREIGN KEY ("company_id", "task_id") REFERENCES "tasks"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "task_assignees"
  ADD CONSTRAINT "task_assignees_company_employee_fkey"
  FOREIGN KEY ("company_id", "employee_id") REFERENCES "employees"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "task_checklist_items"
  ADD CONSTRAINT "task_checklist_items_company_id_fkey"
  FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "task_checklist_items"
  ADD CONSTRAINT "task_checklist_items_company_task_fkey"
  FOREIGN KEY ("company_id", "task_id") REFERENCES "tasks"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "task_checklist_items"
  ADD CONSTRAINT "task_checklist_items_company_created_by_fkey"
  FOREIGN KEY ("company_id", "created_by_user_id") REFERENCES "users"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "task_comments"
  ADD CONSTRAINT "task_comments_company_id_fkey"
  FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "task_comments"
  ADD CONSTRAINT "task_comments_company_task_fkey"
  FOREIGN KEY ("company_id", "task_id") REFERENCES "tasks"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "task_comments"
  ADD CONSTRAINT "task_comments_company_created_by_fkey"
  FOREIGN KEY ("company_id", "created_by_user_id") REFERENCES "users"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "task_proofs"
  ADD CONSTRAINT "task_proofs_company_id_fkey"
  FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "task_proofs"
  ADD CONSTRAINT "task_proofs_company_task_fkey"
  FOREIGN KEY ("company_id", "task_id") REFERENCES "tasks"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "task_proofs"
  ADD CONSTRAINT "task_proofs_company_created_by_fkey"
  FOREIGN KEY ("company_id", "created_by_user_id") REFERENCES "users"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "task_activity"
  ADD CONSTRAINT "task_activity_company_id_fkey"
  FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "task_activity"
  ADD CONSTRAINT "task_activity_company_task_fkey"
  FOREIGN KEY ("company_id", "task_id") REFERENCES "tasks"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "task_activity"
  ADD CONSTRAINT "task_activity_company_actor_fkey"
  FOREIGN KEY ("company_id", "actor_user_id") REFERENCES "users"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "task_projects" TO team_centro_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "tasks" TO team_centro_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "task_assignees" TO team_centro_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "task_checklist_items" TO team_centro_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "task_comments" TO team_centro_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "task_proofs" TO team_centro_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "task_activity" TO team_centro_app;

ALTER TABLE "task_projects" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "task_projects" FORCE ROW LEVEL SECURITY;
CREATE POLICY task_projects_isolation ON "task_projects"
  USING (app_rls_bypass() OR company_id = app_current_company_id())
  WITH CHECK (app_rls_bypass() OR company_id = app_current_company_id());

ALTER TABLE "tasks" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "tasks" FORCE ROW LEVEL SECURITY;
CREATE POLICY tasks_isolation ON "tasks"
  USING (app_rls_bypass() OR company_id = app_current_company_id())
  WITH CHECK (app_rls_bypass() OR company_id = app_current_company_id());

ALTER TABLE "task_assignees" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "task_assignees" FORCE ROW LEVEL SECURITY;
CREATE POLICY task_assignees_isolation ON "task_assignees"
  USING (app_rls_bypass() OR company_id = app_current_company_id())
  WITH CHECK (app_rls_bypass() OR company_id = app_current_company_id());

ALTER TABLE "task_checklist_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "task_checklist_items" FORCE ROW LEVEL SECURITY;
CREATE POLICY task_checklist_items_isolation ON "task_checklist_items"
  USING (app_rls_bypass() OR company_id = app_current_company_id())
  WITH CHECK (app_rls_bypass() OR company_id = app_current_company_id());

ALTER TABLE "task_comments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "task_comments" FORCE ROW LEVEL SECURITY;
CREATE POLICY task_comments_isolation ON "task_comments"
  USING (app_rls_bypass() OR company_id = app_current_company_id())
  WITH CHECK (app_rls_bypass() OR company_id = app_current_company_id());

ALTER TABLE "task_proofs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "task_proofs" FORCE ROW LEVEL SECURITY;
CREATE POLICY task_proofs_isolation ON "task_proofs"
  USING (app_rls_bypass() OR company_id = app_current_company_id())
  WITH CHECK (app_rls_bypass() OR company_id = app_current_company_id());

ALTER TABLE "task_activity" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "task_activity" FORCE ROW LEVEL SECURITY;
CREATE POLICY task_activity_isolation ON "task_activity"
  USING (app_rls_bypass() OR company_id = app_current_company_id())
  WITH CHECK (app_rls_bypass() OR company_id = app_current_company_id());

INSERT INTO "roles" ("id", "name", "code", "description", "is_system", "is_active", "created_at", "updated_at")
SELECT gen_random_uuid(), 'Team Lead', 'TEAM_LEAD', 'Assigns and tracks tasks for direct reports', true, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM "roles" WHERE "code" = 'TEAM_LEAD');
