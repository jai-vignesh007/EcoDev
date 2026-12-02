import { PutCommand } from "@aws-sdk/lib-dynamodb";
import { ddb, github } from "../shared/clients";
import { env } from "../shared/config";
import { fail, ok, parseBody } from "../shared/http";

/**
 * Invoked by the webhook router for `push` events.
 * Stores a language snapshot whenever the default branch changes.
 */

interface PushEvent {
  ref: string;
  after: string;
  repository: {
    full_name: string;
    name: string;
    owner: { login?: string; name?: string };
    default_branch: string;
  };
}

export const handler = async (event: { body: unknown }) => {
  try {
    const { ref, after, repository: repo } = parseBody<PushEvent>(event.body);

    if (ref !== `refs/heads/${repo.default_branch}`) {
      return ok({ message: "Skipped non-default branch" });
    }

    const { data: languages } = await github().repos.listLanguages({
      owner: repo.owner.login ?? repo.owner.name ?? "",
      repo: repo.name,
    });

    const timestamp = new Date().toISOString();
    await ddb.send(new PutCommand({
      TableName: env.languageTable(),
      Item: {
        repoFullName: repo.full_name,
        timestamp,
        languages,
        totalBytes: Object.values(languages).reduce((sum, bytes) => sum + bytes, 0),
        defaultBranch: repo.default_branch,
        commitSha: after,
      },
    }));

    console.log(`Saved language snapshot for ${repo.full_name}`);
    return ok({ message: "Language snapshot saved successfully", repository: repo.full_name, timestamp });
  } catch (err) {
    console.error("Language snapshot failed", err);
    return fail(500, "Failed to process language snapshot");
  }
};
