import { github } from "./clients";

export interface Repo {
  name: string;
  full_name: string;
  owner: { login: string };
  private: boolean;
  archived?: boolean;
  default_branch?: string;
  created_at?: string | null;
}

/** All public repositories of a user. */
export async function listUserRepos(
  username: string,
  sort: "updated" | "full_name" = "updated"
): Promise<Repo[]> {
  const octokit = github();
  return (await octokit.paginate(octokit.repos.listForUser, { username, per_page: 100, sort })) as Repo[];
}

/** Jobs of a workflow run across all attempts (re-runs use fresh runners too). */
export async function listRunJobs(owner: string, repo: string, runId: number) {
  const octokit = github();
  return octokit.paginate(octokit.actions.listJobsForWorkflowRun, {
    owner,
    repo,
    run_id: runId,
    filter: "all",
    per_page: 100,
  });
}
