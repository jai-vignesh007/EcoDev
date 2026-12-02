import * as path from "path";
import * as dotenv from "dotenv";
import { App } from "aws-cdk-lib";
import { CloudGuardianStack } from "../lib/CloudGuardianStack";

// Deployment settings and GitHub credentials live in the repo-root .env (see .env.example).
dotenv.config({ path: path.join(__dirname, "../../.env") });

const app = new App();
new CloudGuardianStack(app, "CloudGuardianStack", {
  env: {
    account: process.env.AWS_ACCOUNT,
    region: process.env.AWS_REGION,
  },
});
