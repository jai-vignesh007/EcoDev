import { InvokeCommand, LambdaClient } from "@aws-sdk/client-lambda";
import { ApiEvent, fail, getHeader, ok } from "../shared/http";

/**
 * POST /webhook — entry point for GitHub webhooks.
 * Answers `ping`, and hands supported events to a worker Lambda asynchronously
 * so GitHub gets a fast 200.
 *
 * TODO: verify X-Hub-Signature-256 with a shared secret before routing.
 */

const lambda = new LambdaClient({});

const ROUTES: Record<string, string> = {
  push: process.env.LANGUAGE_SNAPSHOTTER_FUNCTION || "cloudguardian-language-snapshotter",
  workflow_run: process.env.WORKFLOW_RUN_PROCESSOR_FUNCTION || "cloudguardian-workflow-run-processor",
};

export const handler = async (event: ApiEvent) => {
  const eventType = getHeader(event, "X-GitHub-Event");
  if (!eventType) return fail(400, "Missing required headers", { message: "x-github-event header is required" });

  if (eventType === "ping") return ok({ message: "Pong! Webhook is working" });

  const target = ROUTES[eventType];
  if (!target) {
    console.log(`Ignoring unsupported event: ${eventType}`);
    return ok({ message: "Event ignored - no handler", eventType });
  }

  try {
    await lambda.send(new InvokeCommand({
      FunctionName: target,
      InvocationType: "Event", // fire-and-forget
      Payload: JSON.stringify({ headers: event.headers, body: event.body }),
    }));
    console.log(`Routed ${eventType} -> ${target}`);
    return ok({ message: "Event routed successfully", eventType, targetLambda: target });
  } catch (err) {
    console.error(`Failed to route ${eventType} -> ${target}`, err);
    return fail(500, "Internal server error");
  }
};
