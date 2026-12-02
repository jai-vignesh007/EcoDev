function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable ${name}`);
  return value;
}

/** Environment lookups, read lazily so a missing variable fails the request, not the cold start. */
export const env = {
  languageTable: () => required("LANGUAGE_TABLE_NAME"),
  workflowTable: () => required("WORKFLOW_TABLE_NAME"),
  githubUsername: () => required("GITHUB_USERNAME"),
  /** Optional: unauthenticated calls work, with a much lower rate limit. */
  githubToken: () => process.env.GITHUB_TOKEN || undefined,
  requiredGithubToken: () => required("GITHUB_TOKEN"),
  defaultTimezone: () => process.env.DEFAULT_TZ || "America/New_York",
};
