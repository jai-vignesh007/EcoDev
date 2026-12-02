import * as path from "path";
import * as cdk from "aws-cdk-lib";
import { Construct } from "constructs";
import * as apigateway from "aws-cdk-lib/aws-apigateway";
import * as dynamodb from "aws-cdk-lib/aws-dynamodb";
import * as iam from "aws-cdk-lib/aws-iam";
import * as lambda from "aws-cdk-lib/aws-lambda";
import { NodejsFunction } from "aws-cdk-lib/aws-lambda-nodejs";

const LAMBDA_DIR = path.join(__dirname, "../../lambda");

/** Emissions model inputs — sources and formula in lambda/shared/emissions.ts. */
const EMISSIONS_ASSUMPTIONS = {
  MIN_WATTS_PER_VCPU: "0.78",  // Azure average at idle (Cloud Carbon Footprint)
  MAX_WATTS_PER_VCPU: "3.76",  // Azure average at 100% CPU (Cloud Carbon Footprint)
  CPU_UTILIZATION: "0.5",      // CCF default when utilization is unknown
  WATTS_PER_GB_MEMORY: "0.392",
  PUE: "1.16",                 // Microsoft fleet, Americas, FY24-25
  GRID_G_PER_KWH: "349.7",     // US average, EPA eGRID2023
  ASSUMPTIONS_VERSION: "v2",
};

const DEFAULT_TZ = "America/New_York";

export class CloudGuardianStack extends cdk.Stack {
  public readonly languageTable: dynamodb.Table;
  public readonly workflowRunsTable: dynamodb.Table;

  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    const github = {
      GITHUB_TOKEN: process.env.GITHUB_TOKEN || "",
      GITHUB_USERNAME: process.env.GITHUB_USERNAME || "",
    };

    // ---------- Tables ----------

    this.languageTable = this.table("CloudGuardianLanguageSnapshots", "timestamp");
    this.workflowRunsTable = this.table("CloudGuardianWorkflowRuns", "runId");
    const languageTableEnv = { LANGUAGE_TABLE_NAME: this.languageTable.tableName };
    const workflowTableEnv = { WORKFLOW_TABLE_NAME: this.workflowRunsTable.tableName };

    // ---------- Language tracking ----------

    const backfillCoordinator = this.fn("BackfillCoordinator", "backfill-coordinator", {
      timeout: 300, memorySize: 512,
      environment: { ...languageTableEnv, ...github },
    });
    const languageFetcher = this.fn("LanguageFetcher", "language-fetcher", {
      timeout: 10,
      environment: { ...languageTableEnv, GITHUB_TOKEN: github.GITHUB_TOKEN },
    });
    const languageSnapshotter = this.fn("LanguageSnapshotter", "language-snapshotter", {
      timeout: 30,
      environment: { ...languageTableEnv, GITHUB_TOKEN: github.GITHUB_TOKEN },
    });
    const languageInsights = this.fn("LanguageInsights", "language-insights", {
      timeout: 28, memorySize: 512, // growth endpoint waits on GitHub's stats; API Gateway caps at 29s
      environment: { ...languageTableEnv, GITHUB_TOKEN: github.GITHUB_TOKEN },
    });

    this.languageTable.grantReadWriteData(backfillCoordinator); // reads the latest snapshot to skip unchanged repos
    this.languageTable.grantWriteData(languageSnapshotter);
    this.languageTable.grantReadData(languageFetcher);
    this.languageTable.grantReadData(languageInsights);

    // ---------- Workflow runs & emissions ----------

    const workflowBackfillCoordinator = this.fn("WorkflowBackfillCoordinator", "workflow-backfill-coordinator", {
      timeout: 900, memorySize: 512, // one jobs request per run
      environment: { ...workflowTableEnv, ...github, ...EMISSIONS_ASSUMPTIONS },
    });
    const workflowRunProcessor = this.fn("WorkflowRunProcessor", "workflow-run-processor", {
      timeout: 20, // fetches the run's jobs from GitHub
      environment: { ...workflowTableEnv, ...EMISSIONS_ASSUMPTIONS, GITHUB_TOKEN: github.GITHUB_TOKEN },
    });
    const repoEmissionsTs = this.fn("RepoEmissionsTimeseries", "repo-emissions-timeseries", {
      timeout: 20,
      environment: { ...workflowTableEnv, DEFAULT_TZ },
    });
    const ownerEmissionsTs = this.fn("OwnerEmissionsTimeseries", "owner-emissions-timeseries", {
      timeout: 45, memorySize: 512,
      environment: { ...workflowTableEnv, DEFAULT_TZ, GITHUB_TOKEN: github.GITHUB_TOKEN },
    });

    this.workflowRunsTable.grantReadWriteData(workflowBackfillCoordinator); // recompute scans stored runs
    this.workflowRunsTable.grantWriteData(workflowRunProcessor);
    this.workflowRunsTable.grantReadData(repoEmissionsTs);
    this.workflowRunsTable.grantReadData(ownerEmissionsTs);

    // ---------- GitHub webhooks ----------

    const webhookRouter = this.fn("WebhookRouter", "webhook-router", {
      timeout: 10,
      memorySize: 128,
      environment: {
        LANGUAGE_SNAPSHOTTER_FUNCTION: languageSnapshotter.functionName,
        WORKFLOW_RUN_PROCESSOR_FUNCTION: workflowRunProcessor.functionName,
      },
    });
    languageSnapshotter.grantInvoke(webhookRouter);
    workflowRunProcessor.grantInvoke(webhookRouter);

    // ---------- API ----------

    const apiGateway = new iam.ServicePrincipal("apigateway.amazonaws.com");
    backfillCoordinator.grantInvoke(apiGateway);
    languageFetcher.grantInvoke(apiGateway);

    const api = new apigateway.RestApi(this, "CloudGuardianApi", {
      restApiName: "CloudGuardian Service",
      description: "API for CloudGuardian language tracking",
      defaultCorsPreflightOptions: {
        allowOrigins: apigateway.Cors.ALL_ORIGINS,
        allowMethods: apigateway.Cors.ALL_METHODS,
      },
      // The dashboard is public: cap request rates so traffic spikes (or abuse)
      // can't run up the AWS bill or burn the GitHub token's rate limit.
      deployOptions: {
        throttlingRateLimit: 10,  // steady-state requests per second
        throttlingBurstLimit: 20,
      },
    });
    const route = (resource: apigateway.IResource, method: string, handler: lambda.IFunction) =>
      resource.addMethod(method, new apigateway.LambdaIntegration(handler));

    route(api.root.addResource("backfill"), "POST", backfillCoordinator);
    route(api.root.addResource("backfill-workflows"), "POST", workflowBackfillCoordinator);
    route(api.root.addResource("webhook"), "POST", webhookRouter);

    // /repo/{owner}/{name}/...
    const repo = api.root.addResource("repo").addResource("{owner}").addResource("{name}");
    route(repo.addResource("languages"), "GET", languageFetcher);
    route(repo.addResource("emissions"), "GET", repoEmissionsTs);

    // /user/{owner}/...
    const user = api.root.addResource("user").addResource("{owner}");
    route(user.addResource("emissions"), "GET", ownerEmissionsTs);
    route(user.addResource("languages"), "GET", languageInsights);
    route(user.addResource("growth"), "GET", languageInsights);

    // ---------- Outputs ----------

    const out = (id: string, value: string, description?: string) => new cdk.CfnOutput(this, id, { value, description });
    out("ApiGatewayUrl", api.url);
    out("WebhookEndpoint", `${api.url}webhook`, "URL to configure in GitHub webhook settings");
    out("BackfillEndpoint", `${api.url}backfill`);
    out("BackfillWorkflowsEndpoint", `${api.url}backfill-workflows`);
    out("LanguagesEndpointExample", `${api.url}repo/octocat/hello-world/languages`);
    out("RepoEmissionsEndpointExample", `${api.url}repo/octocat/hello-world/emissions?bucket=day`, "Per-repo emissions timeline (example)");
    out("OwnerEmissionsEndpointExample", `${api.url}user/octocat/emissions?bucket=day`, "All-repos (owner) emissions timeline (example)");
  }

  /** Pay-per-request table keyed by repoFullName + the given sort key. */
  private table(name: string, sortKey: string) {
    return new dynamodb.Table(this, name, {
      tableName: name,
      partitionKey: { name: "repoFullName", type: dynamodb.AttributeType.STRING },
      sortKey: { name: sortKey, type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      removalPolicy: cdk.RemovalPolicy.DESTROY, // dev-friendly; use RETAIN for real data
    });
  }

  /** Node.js Lambda bundled from lambda/<dir>/index.ts, named cloudguardian-<dir>. */
  private fn(
    id: string,
    dir: string,
    opts: { timeout: number; memorySize?: number; environment: Record<string, string> }
  ) {
    return new NodejsFunction(this, id, {
      functionName: `cloudguardian-${dir}`,
      entry: path.join(LAMBDA_DIR, dir, "index.ts"),
      handler: "handler",
      runtime: lambda.Runtime.NODEJS_22_X,
      timeout: cdk.Duration.seconds(opts.timeout),
      memorySize: opts.memorySize ?? 256,
      environment: opts.environment,
    });
  }
}
