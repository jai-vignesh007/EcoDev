import { env } from "../shared/config";
import { loadAssumptions } from "../shared/emissions";
import { listRunJobs } from "../shared/github";
import { fail, ok, parseBody } from "../shared/http";
import { GitHubWorkflowRun, toRunRecord, upsertRun } from "../shared/workflowRuns";

/**
 * Invoked by the webhook router for `workflow_run` events (requested / in_progress / completed).
 * Upserts the run; once it has completed, its jobs are fetched and emissions computed.
 */

interface WorkflowRunEvent {
  action: string;
  repository: { full_name: string; name: string; owner: { login: string }; private?: boolean };
  workflow_run: GitHubWorkflowRun;
}

export const handler = async (event: { body: unknown }) => {
  try {
    const payload = parseBody<WorkflowRunEvent>(event.body);
    const repo = payload.repository;
    const run = payload.workflow_run;
    if (!repo?.full_name || !run?.id) return fail(400, "Invalid payload");

    // If the jobs lookup fails, the model falls back to the run's own duration.
    const jobs = run.status === "completed"
      ? await listRunJobs(repo.owner.login, repo.name, run.id).catch((err) => {
          console.warn(`Could not fetch jobs for ${repo.full_name} run ${run.id}`, err?.status);
          return [];
        })
      : [];
    const record = toRunRecord(repo.full_name, !!repo.private, run, jobs, loadAssumptions(), {
      timestampFallback: new Date().toISOString(),
    });
    await upsertRun(env.workflowTable(), record, "overwrite");

    console.log(`Upserted ${repo.full_name} run ${run.id} (action=${payload.action}, jobs=${record.jobCount ?? 0})`);
    return ok({ ok: true });
  } catch (err) {
    console.error("Workflow run processing failed", err);
    return fail(500, "Processor failed");
  }
};
