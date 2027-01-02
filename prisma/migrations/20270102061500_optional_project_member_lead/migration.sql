-- A project member may sit directly under the project manager.
-- NULL lead_employee_id means the member reports to the project manager on this project.
-- Existing rows keep their team lead.
ALTER TABLE "task_project_members" ALTER COLUMN "lead_employee_id" DROP NOT NULL;
