import { github, sleep } from "../shared/clients";
import { env } from "../shared/config";
import { loadAssumptions } from "../shared/emissions";
import { listRunJobs, listUserRepos } from "../shared/github";
import { errorMessage, fail, ok, parseBody } from "../shared/http";
import { scanOwnerItems } from "../shared/dynamo";
import { recordFromStored, toRunRecord, upsertRun } from "../shared/workflowRuns";

/**
 * POST /backfill-workflows — import every GitHub Actions run of every repo owned
 * by GITHUB_USERNAME, with per-job emissions.
 *
 * Idempotent: by default existing emissions are kept and only gaps are filled.
 * Pass {"recompute": true} (as the request body, or the direct-invoke event) to
 * recalculate stored emissions after the carbon model changes — including runs
 * GitHub has since deleted, which are re-estimated from their stored timings.
 */

const wantsRecompute = (event: any): boolean => {
  if (event?.recompute === true) return true;
  try {
    return event?.body ? parseBody<{ recompute?: boolean }>(event.body)?.recompute === true : false;
  } catch {
    return false;
  }
};

export const handler = async (event: unknown) => {
  let username: string, table: string;
  try {
    username = env.githubUsername();
    table = env.workflowTable();
    env.requiredGithubToken(); // backfilling every repo unauthenticated would hit the rate limit
  } catch (err) {
    return fail(500, errorMessage(err));
  }

  const recompute = wantsRecompute(event);
  const assumptions = loadAssumptions();
  const batchId = `WF_BATCH_${Date.now()}`;
  const startedAt = new Date().toISOString();
  const stats = { runsSeen: 0, runsInserted: 0, runsUpdated: 0, jobsMeasured: 0, storedRunsReestimated: 0 };
  const seen = new Set<string>();

  const repos = await listUserRepos(username);
  console.log(`Workflow backfill for ${username}: ${repos.length} repos (recompute=${recompute})`);

  for (const repo of repos) {
    try {
      const octokit = github();
      const runs = await octokit.paginate(octokit.actions.listWorkflowRunsForRepo, {
        owner: repo.owner.login,
        repo: repo.name,
        per_page: 100,
      });

      for (const run of runs) {
        stats.runsSeen++;
        seen.add(`${repo.full_name}#${run.id}`);
        try {
          const jobs = run.status === "completed" ? await listRunJobs(repo.owner.login, repo.name, run.id) : [];
          const record = toRunRecord(repo.full_name, repo.private, run, jobs, assumptions, {
            timestampFallback: run.created_at ?? startedAt,
            backfillBatch: batchId,
          });
          stats.jobsMeasured += record.jobCount ?? 0;
          const result = await upsertRun(table, record, recompute ? "overwrite" : "fill-missing");
          result === "inserted" ? stats.runsInserted++ : stats.runsUpdated++;
        } catch (err) {
          console.error(`Failed to store run ${run.id} (${repo.full_name})`, err);
        }
      }
    } catch (err) {
      console.error(`Failed to list runs for ${repo.full_name}`, err);
    }
    await sleep(150);
  }

  if (recompute) {
    for (const item of await scanOwnerItems(table, username)) {
      if (seen.has(`${item.repoFullName}#${item.runId}`) || item.status !== "completed") continue;
      try {
        await upsertRun(table, recordFromStored(item, assumptions), "overwrite");
        stats.storedRunsReestimated++;
      } catch (err) {
        console.error(`Failed to re-estimate stored run ${item.runId} (${item.repoFullName})`, err);
      }
    }
  }

  const result = { message: "Workflow backfill (with emissions) complete", batchId, recompute, ...stats };
  console.log(result);
  return ok(result);
};
