import { env } from "../shared/config";
import { scanOwnerItems } from "../shared/dynamo";
import { listUserRepos } from "../shared/github";
import { ApiEvent, fail, ok } from "../shared/http";
import { buildSeries, describeWindow, parseWindow, toCompletedRuns } from "../shared/timeseries";

/**
 * GET /user/{owner}/emissions?bucket=day|week|month&from=&to=&tz=
 * Emissions timeline aggregated across every repository of an owner.
 */

export const handler = async (event: ApiEvent) => {
  const owner = event.pathParameters?.owner;
  if (!owner) return fail(400, "Missing owner");

  try {
    const window = parseWindow(event.queryStringParameters ?? {}, env.defaultTimezone());

    const [repos, items] = await Promise.all([
      listUserRepos(owner, "full_name").catch((err) => {
        console.error(`Failed to list repos for ${owner}`, err);
        return null;
      }),
      scanOwnerItems(env.workflowTable(), owner),
    ]);
    if (!repos) return fail(500, "Failed to fetch user repositories");

    const { series, totals } = buildSeries(toCompletedRuns(items, window.tz), window, items);
    return ok({
      owner,
      repositories: repos.map((r) => r.full_name),
      window: describeWindow(window),
      totals,
      series,
      notes: [
        "Aggregated emissions across all repositories owned by this user",
        "Buckets are anchored to the local date of completedAt.",
      ],
    });
  } catch (err) {
    console.error(`Owner timeline failed for ${owner}`, err);
    return fail(500, "Failed to build owner emissions timeline");
  }
};
