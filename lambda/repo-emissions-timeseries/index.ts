import { env } from "../shared/config";
import { queryAll } from "../shared/dynamo";
import { ApiEvent, fail, ok } from "../shared/http";
import { buildSeries, describeWindow, inWindow, parseWindow, toCompletedRuns } from "../shared/timeseries";

/**
 * GET /repo/{owner}/{name}/emissions?bucket=day|week|month&from=&to=&tz=&branch=&event=&workflow=
 * Emissions timeline for a single repository.
 */

export const handler = async (event: ApiEvent) => {
  const { owner, name } = event.pathParameters ?? {};
  if (!owner || !name) return fail(400, "Missing owner or name");

  const qs = event.queryStringParameters ?? {};
  const repo = `${owner}/${name}`;

  try {
    const window = parseWindow(qs, env.defaultTimezone());
    const items = await queryAll({
      TableName: env.workflowTable(),
      KeyConditionExpression: "repoFullName = :r",
      ExpressionAttributeValues: { ":r": repo },
    });

    const runs = toCompletedRuns(items, window.tz).filter((r) =>
      (!qs.branch || r.branch === qs.branch) &&
      (!qs.event || r.event === qs.event) &&
      (!qs.workflow || r.workflowName === qs.workflow)
    );

    // With no explicit range, slide the default window to the repo's activity
    // rather than returning a year of zeros.
    let windowAdjusted = false;
    if (!qs.from && !qs.to && runs.length && !runs.some((r) => inWindow(r.completedAt, window))) {
      const earliest = runs.reduce((min, r) => (r.completedAt < min ? r.completedAt : min), runs[0].completedAt);
      const latestAllowed = window.to;
      window.from = earliest.startOf("day");
      window.to = window.from.plus({ days: 365 }) < latestAllowed ? window.from.plus({ days: 365 }) : latestAllowed;
      windowAdjusted = true;
    }

    const { series, totals } = buildSeries(runs, window);
    return ok({
      repo,
      window: describeWindow(window),
      windowAdjusted,
      totals,
      series,
      notes: [
        "This endpoint returns data for ONLY the specified repository.",
        "Data is not aggregated across other repositories owned by the same user.",
      ],
    });
  } catch (err) {
    console.error(`Repo timeline failed for ${repo}`, err);
    return fail(500, "Failed to build repo emissions timeline");
  }
};
