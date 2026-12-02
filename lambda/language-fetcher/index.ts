import { ddb } from "../shared/clients";
import { QueryCommand } from "@aws-sdk/lib-dynamodb";
import { env } from "../shared/config";
import { ApiEvent, errorMessage, fail, ok } from "../shared/http";

/** GET /repo/{owner}/{name}/languages — the latest language snapshot of one repo. */

export const handler = async (event: ApiEvent) => {
  const { owner, name } = event.pathParameters ?? {};
  if (!owner || !name) return fail(400, "Missing owner or name parameters");
  const repository = `${owner}/${name}`;

  try {
    const { Items } = await ddb.send(new QueryCommand({
      TableName: env.languageTable(),
      KeyConditionExpression: "repoFullName = :repo",
      ExpressionAttributeValues: { ":repo": repository },
      ScanIndexForward: false, // newest first
      Limit: 1,
    }));

    const latest = Items?.[0];
    if (!latest) return fail(404, "No language data found for this repository", { repository });

    const totalBytes = Number(latest.totalBytes);
    const languages = Object.entries(latest.languages as Record<string, number>)
      .map(([lang, bytes]) => ({
        name: lang,
        bytes: Number(bytes),
        percentage: +((Number(bytes) / totalBytes) * 100).toFixed(2),
      }))
      .sort((a, b) => b.percentage - a.percentage);

    return ok({ repository, totalBytes, languages, lastUpdated: latest.timestamp });
  } catch (err) {
    console.error(`Failed to fetch languages for ${repository}`, err);
    return fail(500, "Failed to fetch language data", { message: errorMessage(err) });
  }
};
