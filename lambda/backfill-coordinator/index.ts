import { PutCommand, QueryCommand } from "@aws-sdk/lib-dynamodb";
import { ddb, github, sleep } from "../shared/clients";
import { env } from "../shared/config";
import { listUserRepos } from "../shared/github";
import { errorMessage, fail, ok } from "../shared/http";

/**
 * POST /backfill — take a language snapshot of every repo owned by GITHUB_USERNAME.
 * Repos are processed one at a time to stay polite to the GitHub API.
 * A repo whose languages haven't changed since its latest snapshot is skipped,
 * so re-running the backfill doesn't pile up identical rows.
 */

const sameLanguages = (a: Record<string, number>, b: Record<string, number>) => {
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => Number(a[k]) === Number(b[k]));
};

async function latestLanguages(table: string, repoFullName: string): Promise<Record<string, number> | null> {
  const { Items } = await ddb.send(new QueryCommand({
    TableName: table,
    KeyConditionExpression: "repoFullName = :r",
    ExpressionAttributeValues: { ":r": repoFullName },
    ScanIndexForward: false,
    Limit: 1,
  }));
  return Items?.[0]?.languages ?? null;
}

export const handler = async () => {
  try {
    const username = env.githubUsername();
    const table = env.languageTable();
    const repos = await listUserRepos(username);
    const batchId = `BATCH_${Date.now()}`;
    let successful = 0;
    let unchanged = 0;

    console.log(`Language backfill for ${username}: ${repos.length} repos`);

    for (const repo of repos) {
      try {
        const { data: languages } = await github().repos.listLanguages({
          owner: repo.owner.login,
          repo: repo.name,
        });

        const previous = await latestLanguages(table, repo.full_name);
        if (previous && sameLanguages(previous, languages)) {
          unchanged++;
          successful++;
          continue;
        }

        await ddb.send(new PutCommand({
          TableName: table,
          Item: {
            repoFullName: repo.full_name,
            timestamp: new Date().toISOString(),
            languages,
            totalBytes: Object.values(languages).reduce((sum, bytes) => sum + bytes, 0),
            defaultBranch: repo.default_branch || "main",
            commitSha: "BACKFILL_INITIAL",
            isPrivate: repo.private,
            isArchived: repo.archived ?? false,
            backfillBatch: batchId,
          },
        }));
        successful++;
      } catch (err) {
        console.error(`Failed to snapshot ${repo.full_name}: ${errorMessage(err)}`);
      }
      await sleep(100);
    }

    const message = `Backfill completed. Successfully processed ${successful} out of ${repos.length} repositories.`;
    console.log(message, `(${unchanged} unchanged, not re-saved)`);
    return ok({ message, batchId, successful, unchanged, total: repos.length });
  } catch (err) {
    console.error("Language backfill failed", err);
    return fail(500, "Backfill job failed", { message: errorMessage(err) });
  }
};
