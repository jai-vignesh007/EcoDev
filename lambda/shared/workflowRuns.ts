import { UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { ddb } from "./clients";
import { Assumptions, EmissionFactors, GitHubJob, RunEmissions, computeRunEmissions, factorsOf } from "./emissions";

/** The subset of a GitHub workflow run (REST API or webhook payload) we store. */
export interface GitHubWorkflowRun {
  id: number;
  name?: string | null;
  head_branch?: string | null;
  head_sha?: string | null;
  run_started_at?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  status?: string | null;
  conclusion?: string | null;
  event?: string | null;
}

/** Row in the CloudGuardianWorkflowRuns table (PK repoFullName, SK runId). */
export interface RunRecord extends Partial<RunEmissions> {
  repoFullName: string;
  runId: string;
  timestamp: string;
  workflowName: string;
  branch: string | null;
  startedAt: string | null;
  completedAt: string | null;
  conclusion: string | null;
  status: string | null;
  event: string | null;
  commitSha: string | null;
  factors: EmissionFactors;
  assumptionsVersion: string;
  backfillBatch?: string;
}

/**
 * Build the stored record for a run. Emissions are only computed for completed
 * runs, from their jobs (pass every attempt's jobs so re-runs are counted).
 */
export function toRunRecord(
  repoFullName: string,
  isPrivate: boolean,
  run: GitHubWorkflowRun,
  jobs: GitHubJob[],
  assumptions: Assumptions,
  opts: { timestampFallback: string; backfillBatch?: string }
): RunRecord {
  const startedAt = run.run_started_at ?? run.created_at ?? null;
  const completedAt = run.updated_at ?? null;

  return {
    repoFullName,
    runId: String(run.id),
    timestamp: new Date(startedAt ?? opts.timestampFallback).toISOString(),
    workflowName: run.name || "unknown",
    branch: run.head_branch ?? null,
    startedAt,
    completedAt,
    conclusion: run.conclusion ?? null,
    status: run.status ?? null,
    event: run.event ?? null,
    commitSha: run.head_sha ?? null,
    factors: factorsOf(assumptions),
    assumptionsVersion: assumptions.version,
    backfillBatch: opts.backfillBatch,
    ...(run.status === "completed"
      ? computeRunEmissions(jobs, isPrivate, assumptions, { startedAt, completedAt })
      : null),
  };
}

// Always overwritten: they describe the run's current state on GitHub.
const STATE_FIELDS = [
  "timestamp", "workflowName", "branch", "startedAt", "completedAt",
  "conclusion", "status", "event", "commitSha",
] as const;

// Derived from our model: overwritten by live webhooks, only filled in by backfills.
const DERIVED_FIELDS = [
  "factors", "assumptionsVersion", "minutes", "energyKWh", "emissions_g", "emissions_mg",
  "jobCount", "runnerKinds", "carbonComputedAt", "backfillBatch",
] as const;

/**
 * Insert or update a run.
 * - "overwrite":    every field is replaced (webhook events are the freshest truth).
 * - "fill-missing": run state is refreshed, derived fields are only set if absent (idempotent backfill).
 * Use "overwrite" from a backfill to recompute stored emissions after the model changes.
 */
export async function upsertRun(
  table: string,
  record: RunRecord,
  mode: "overwrite" | "fill-missing"
): Promise<"inserted" | "updated"> {
  const names: Record<string, string> = {};
  const values: Record<string, unknown> = {};
  const sets: string[] = [];

  const add = (field: string, keepExisting: boolean) => {
    const value = (record as unknown as Record<string, unknown>)[field];
    if (value === undefined) return;
    const i = sets.length;
    names[`#f${i}`] = field;
    values[`:v${i}`] = value;
    sets.push(keepExisting ? `#f${i} = if_not_exists(#f${i}, :v${i})` : `#f${i} = :v${i}`);
  };

  STATE_FIELDS.forEach((f) => add(f, false));
  DERIVED_FIELDS.forEach((f) => add(f, mode === "fill-missing"));

  const out = await ddb.send(new UpdateCommand({
    TableName: table,
    Key: { repoFullName: record.repoFullName, runId: record.runId },
    UpdateExpression: `SET ${sets.join(", ")}`,
    ExpressionAttributeNames: names,
    ExpressionAttributeValues: values,
    ReturnValues: "UPDATED_OLD", // empty for a brand-new item
  }));
  return out.Attributes ? "updated" : "inserted";
}

/**
 * Rebuild a record from what we stored, for runs GitHub no longer has.
 * Visibility isn't stored on runs, so it's inferred from the runner size the
 * original model assumed (2 vCPU = private).
 */
export function recordFromStored(item: Record<string, any>, assumptions: Assumptions): RunRecord {
  const isPrivate = item.factors?.VCPU_ASSUMED === 2 || item.isPrivate === true;
  const run: GitHubWorkflowRun = {
    id: Number(item.runId),
    name: item.workflowName,
    head_branch: item.branch,
    head_sha: item.commitSha,
    run_started_at: item.startedAt,
    updated_at: item.completedAt,
    status: item.status,
    conclusion: item.conclusion,
    event: item.event,
  };
  return toRunRecord(item.repoFullName, isPrivate, run, [], assumptions, {
    timestampFallback: item.timestamp,
    backfillBatch: item.backfillBatch,
  });
}
