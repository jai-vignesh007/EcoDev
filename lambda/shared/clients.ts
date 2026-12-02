import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { Octokit } from "@octokit/rest";
import { env } from "./config";

export const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));

let octokit: Octokit | undefined;
export function github(): Octokit {
  octokit ??= new Octokit({ auth: env.githubToken() });
  return octokit;
}

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
