import { ApiEvent, fail, ok } from "../shared/http";
import { ownerGrowth } from "./growth";
import { ownerLanguages } from "./languages";

/**
 * GET /user/{owner}/languages -> language mix across all repos (latest snapshot of each)
 * GET /user/{owner}/growth    -> weekly cumulative lines of code per repo
 */
export const handler = async (event: ApiEvent) => {
  const owner = event.pathParameters?.owner;
  if (!owner) return fail(400, "Missing owner");

  const route = String(event.resource ?? event.path ?? "");
  try {
    return ok(route.endsWith("/growth") ? await ownerGrowth(owner) : await ownerLanguages(owner));
  } catch (err) {
    console.error(`Language insights failed for ${owner} (${route})`, err);
    return fail(500, "Failed to build language insights");
  }
};
