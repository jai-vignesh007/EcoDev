# EcoDev

**The carbon footprint of your CI.** EcoDev measures how much energy (and CO₂e) your GitHub Actions workflows use, tracks how your repositories grow, and shows the language mix across everything you've built, on one live dashboard.

- **Dashboard:** https://jai-vignesh007.github.io/EcoDev/
- **API:** `https://i544wkaatf.execute-api.us-east-1.amazonaws.com/prod/`

Every time a workflow finishes on a repo where the EcoDev GitHub App is installed, GitHub notifies the backend. EcoDev then fetches the run's jobs, works out how long each runner was busy, converts that into energy and emissions, and stores the result. The dashboard updates within seconds.

---

## Contents

1. [Architecture](#architecture)
2. [Data flow](#data-flow)
3. [The carbon model](#the-carbon-model)
4. [Repository growth and the language mix](#repository-growth-and-the-language-mix)
5. [API reference](#api-reference)
6. [Data model](#data-model)
7. [Folder structure](#folder-structure)
8. [Setup and deployment](#setup-and-deployment)
9. [Operations](#operations)
10. [CI and the live demo](#ci-and-the-live-demo)
11. [Cost](#cost)
12. [Known limitations and security notes](#known-limitations-and-security-notes)

---

## Architecture

Everything runs serverless on AWS and is defined in code with the AWS CDK. The frontend is a static React app hosted on GitHub Pages.

```mermaid
flowchart LR
  subgraph GitHub
    GA[GitHub Actions<br/>workflow runs]
    APP[EcoDev GitHub App<br/>webhook]
    API_GH[GitHub REST API]
    PAGES[GitHub Pages<br/>dashboard]
  end

  subgraph AWS["AWS (us-east-1)"]
    APIGW[API Gateway<br/>REST, throttled]
    WR[webhook-router]
    WRP[workflow-run-processor]
    LS[language-snapshotter]
    BC[backfill-coordinator]
    WBC[workflow-backfill-coordinator]
    LF[language-fetcher]
    RET[repo-emissions-timeseries]
    OET[owner-emissions-timeseries]
    LI[language-insights]
    T1[(WorkflowRuns<br/>DynamoDB)]
    T2[(LanguageSnapshots<br/>DynamoDB)]
  end

  GA -- workflow_run / push --> APP --> APIGW --> WR
  WR -- async invoke --> WRP
  WR -- async invoke --> LS
  WRP -- jobs --> API_GH
  LS -- languages --> API_GH
  WRP --> T1
  LS --> T2

  BC --> T2
  WBC --> T1
  BC & WBC -- repos, runs, jobs --> API_GH

  PAGES -- fetch --> APIGW
  APIGW --> LF & RET & OET & LI
  LF & LI --> T2
  RET & OET --> T1
  LI & OET -- repo list, code stats --> API_GH
```

| Piece | Technology | Why |
|---|---|---|
| Infrastructure | AWS CDK (TypeScript), [`infra/`](infra/) | One `npm run deploy` creates every table, function, permission and route. Nothing is clicked together by hand. |
| Compute | 9 AWS Lambda functions on Node.js 22, bundled with esbuild | Nothing runs between events, so an idle system costs nothing. |
| Storage | 2 DynamoDB tables, on-demand billing | Simple key-value access by repo; pay per request. |
| API | API Gateway REST API with CORS, throttled to 10 req/s (burst 20) | A public entry point for the dashboard and the GitHub webhook. |
| Events | A GitHub App webhook (`push`, `workflow_run`) | GitHub pushes events, so EcoDev never has to poll. |
| Frontend | Vite + React 18 + Recharts, [`web/`](web/) | A static site, so it hosts free on GitHub Pages. |

---

## Data flow

There are three flows: **live events** keep data fresh, **backfills** import history, and **reads** power the dashboard.

### 1. Live events (webhook)

```mermaid
sequenceDiagram
  participant GH as GitHub
  participant R as webhook-router
  participant P as workflow-run-processor
  participant S as language-snapshotter
  participant DB as DynamoDB

  GH->>R: POST /webhook (X-GitHub-Event: workflow_run)
  R-->>GH: 200 immediately
  R->>P: async invoke
  P->>GH: GET run's jobs (all attempts)
  P->>P: per-job energy → CO₂e
  P->>DB: upsert run (WorkflowRuns)

  GH->>R: POST /webhook (X-GitHub-Event: push)
  R-->>GH: 200 immediately
  R->>S: async invoke
  S->>S: skip unless default branch
  S->>GH: GET repo languages
  S->>DB: put snapshot (LanguageSnapshots)
```

- **[`webhook-router`](lambda/webhook-router/index.ts)** reads the `X-GitHub-Event` header (ignoring case), answers `ping` itself, and hands `push` and `workflow_run` to a worker Lambda **asynchronously**. That way GitHub always gets a fast `200`. Other events (`check_suite`, `pull_request`, …) are acknowledged and ignored.
- **[`workflow-run-processor`](lambda/workflow-run-processor/index.ts)** receives each run event three times, as `requested`, `in_progress` and `completed`. Every event refreshes the run's state. On `completed`, it fetches the run's jobs and computes emissions.
- **[`language-snapshotter`](lambda/language-snapshotter/index.ts)** records the repo's language byte counts whenever the **default branch** changes.

### 2. Backfills (history)

These run on demand, usually once after setup:

- **[`backfill-coordinator`](lambda/backfill-coordinator/index.ts)** saves a language snapshot for every repo of `GITHUB_USERNAME`. It skips repos whose languages haven't changed since their last snapshot, so re-running it doesn't pile up duplicate rows.
- **[`workflow-backfill-coordinator`](lambda/workflow-backfill-coordinator/index.ts)** imports every GitHub Actions run (and its jobs) of every repo. It's **idempotent**: by default it refreshes run state but never overwrites emissions that are already stored. Invoked with `{"recompute": true}`, it recalculates every stored run, including runs GitHub has since deleted (see [Operations](#operations)).

### 3. Reads (dashboard)

A dashboard load makes **3 requests**: the owner emissions timeline (which includes per-repo totals), the language mix and the growth history. Opening a repo's detail panel adds 2 more: that repo's emissions and its languages. The API never caches; every response is computed from DynamoDB and GitHub on request.

---

## The carbon model

### The formula

Every **job** in a GitHub Actions run gets its own fresh virtual machine, so EcoDev measures emissions **per job** and adds them up:

```
power (W)      = vCPUs × (W_min + u × (W_max − W_min))  +  memory_GB × W_per_GB
energy (kWh)   = power × job_hours ÷ 1000 × PUE
emissions (g)  = energy × grid_intensity
```

| Symbol | Value | Meaning | Source |
|---|---|---|---|
| `W_min` | 0.78 W per vCPU | Azure average draw at 0% CPU | [Cloud Carbon Footprint](https://www.cloudcarbonfootprint.org/docs/methodology/) |
| `W_max` | 3.76 W per vCPU | Azure average draw at 100% CPU | Cloud Carbon Footprint |
| `u` | 0.5 | CPU utilisation (CCF's default when it isn't measured) | Cloud Carbon Footprint |
| `W_per_GB` | 0.392 W per GB | Memory power coefficient | Cloud Carbon Footprint |
| `PUE` | 1.16 | Datacentre overhead (cooling, power conversion) | [Microsoft, Americas, FY24–FY25](https://datacenters.microsoft.com/sustainability/efficiency/) |
| `grid_intensity` | 349.7 gCO₂e/kWh | US average electricity mix (770.884 lb/MWh) | [EPA eGRID2023](https://www.epa.gov/egrid/summary-data) |

`job_hours` is the time from a job's `started_at` to its `completed_at`. Queueing time is excluded, because no runner is working then. Jobs from **every attempt** count (`filter=all`), since a re-run uses new runners too.

### Runner sizes

The vCPU and memory figures come from each job's runner labels, following [GitHub's published runner specs](https://docs.github.com/en/actions/reference/runners/github-hosted-runners):

| Runner (labels) | Public repo | Private repo | Power incl. PUE |
|---|---|---|---|
| `ubuntu-*`, `windows-*` (x64 / arm64) | 4 vCPU, 16 GB | 2 vCPU, 8 GB | **17.8 W** public / **8.9 W** private |
| `macos-*` (Apple silicon) | 3 vCPU, 7 GB | 3 vCPU, 7 GB | 11.1 W |
| `macos-*-intel` | 4 vCPU, 14 GB | 4 vCPU, 14 GB | 16.9 W |
| `ubuntu-slim` | 1 vCPU, 5 GB | 1 vCPU, 5 GB | 4.9 W |
| Anything else (self-hosted, larger runners) | treated as the standard runner | | |

### Worked example

A public repo runs a workflow with two jobs on `ubuntu-latest`, adding up to 0.65 runner-minutes:

```
power   = 4 × (0.78 + 0.5 × (3.76 − 0.78)) + 16 × 0.392 = 9.08 + 6.27 = 15.35 W
        × PUE 1.16                                                     = 17.81 W
energy  = 17.81 W × (0.65 min ÷ 60) ÷ 1000                             = 0.000193 kWh
CO₂e    = 0.000193 kWh × 349.7 g/kWh                                   ≈ 0.067 g
```

That is what EcoDev recorded for its own first CI run. In round numbers, **one runner-minute on a public Linux runner ≈ 0.10 g CO₂e**.

### Why this model

The first version used a flat **20 W per vCPU × PUE 1.12 × 250 g/kWh**, timed over the whole run's wall clock. Comparing it with published methodologies turned up four problems:

1. **Power was about 9× too high.** Measured Azure hardware averages 0.78–3.76 W per vCPU, which is about 2.3 W at 50% CPU, against the flat 20 W. Cloud Carbon Footprint is a widely used open methodology for cloud emissions, and its coefficients come from SPECpower benchmark data.
2. **Memory was ignored.** RAM draws power whether or not the CPU is busy, and GitHub's runners carry 8–16 GB.
3. **PUE and the grid figure were optimistic.** 1.12 was Microsoft's *design* target; its measured fleet average is 1.16. 250 g/kWh is well below the US grid. GitHub doesn't publish which regions its runners use, so the US national average is the defensible choice (Azure's US regions range from about 322 to 426 g/kWh).
4. **Wall-clock timing was structurally wrong.** A run's `updated_at` can change long after it finished. Parallel jobs each burn their own VM, so one duration undercounts them. Re-run attempts disappeared entirely.

The new model is **about 0.28×** the old one. Recomputing the stored history moved the total from 279.9 g to 77.8 g CO₂e. A check against live runs on a public repo matched expectations: per-job timing gave slightly fewer minutes than wall clock (19.7 vs 21.1), because queueing time is no longer counted.

### What the number includes, and what it doesn't

- ✅ **Operational emissions** of GitHub-hosted runners: CPU, memory and datacentre overhead.
- ❌ **Embodied emissions** (manufacturing the hardware). Cloud Carbon Footprint tracks these separately; they would add to the total.
- ❌ Network transfer, artifact and cache storage, and GitHub's own control plane.
- ⚠️ **Utilisation is assumed, not measured.** CI jobs vary from mostly idle (waiting on network installs) to fully CPU-bound (compiling). 50% is the standard default.
- ⚠️ **Old runs are estimates.** GitHub deletes workflow runs (and their jobs) after its retention period. For those, EcoDev assumes one standard runner over the run's stored duration and tags the record `"<runner> (estimated)"`.

Every stored run keeps the factors it was calculated with (`factors`, `assumptionsVersion`), so historic numbers stay explainable after the model changes. The code lives in [`lambda/shared/emissions.ts`](lambda/shared/emissions.ts). All coefficients can be overridden through environment variables set in [`CloudGuardianStack.ts`](infra/lib/CloudGuardianStack.ts).

### Equivalents on the dashboard

To make grams relatable, the dashboard shows two comparisons:
- **Miles driven:** a typical US passenger car emits about 400 g CO₂ per mile (US EPA).
- **LED-bulb hours:** a 10 W LED bulb for an hour on the same 349.7 g/kWh grid uses about 3.5 g.

---

## Repository growth and the language mix

### Growth over time

`GET /user/{owner}/growth` uses GitHub's [weekly code-frequency statistics](https://docs.github.com/en/rest/metrics/statistics#get-the-weekly-commit-activity) (additions and deletions per week) for every repo, puts them on one shared weekly axis, and accumulates them:

```
lines(week) = Σ (additions − deletions) up to that week     (never below 0)
```

GitHub computes these statistics lazily and answers `202 Accepted` until they're ready. The Lambda retries for up to 22 seconds, staying under API Gateway's 29-second limit, and reports repos that are still `pending`. The dashboard then asks again a few times.

### The language mix

`GET /user/{owner}/languages` combines the **latest** language snapshot of every repo. Each language gets total bytes, a share of all code, and the number of repos (and which ones) that use it.

The dashboard offers two views:
- **Repos using it** (the default) counts how many repos contain each language.
- **Share of code** shows byte share, with **Jupyter Notebook excluded** and the rest re-normalised to 100%. Notebooks embed their outputs (images, data), which would otherwise swamp real source code; in this account that's 78.5 MB, or 96.5% of all bytes.

### Copied repos

Some repos are copies of another repo pushed separately, rather than GitHub forks: for example `forked-webapp` is a copy of `webapp`. Counting both would show the same code twice. [`copies.ts`](lambda/language-insights/copies.ts) detects repos with an **identical, non-empty language fingerprint**, keeps the **earliest-created** one as the original, and leaves the rest out of the growth and language stats. They're returned as `excludedCopies` and tagged "copy of …" in the dashboard's repo table. Their **CI emissions still count**, because those runs really happened.

---

## API reference

Base URL: `https://i544wkaatf.execute-api.us-east-1.amazonaws.com/prod/`. All responses are JSON with `Access-Control-Allow-Origin: *`. The API is throttled to 10 requests/second (burst 20); over the limit it returns `429`.

| Method & path | Lambda | Returns |
|---|---|---|
| `GET /user/{owner}/emissions` | owner-emissions-timeseries | A timeline across all of the owner's repos: `totals`, `series[]`, `repositories[]`, `repoTotals{}` |
| `GET /repo/{owner}/{name}/emissions` | repo-emissions-timeseries | A timeline for one repo: `totals`, `series[]`, `windowAdjusted` |
| `GET /repo/{owner}/{name}/languages` | language-fetcher | The latest language snapshot: `languages[]` (name, bytes, percentage), `lastUpdated` |
| `GET /user/{owner}/languages` | language-insights | The language mix: `languages[]` (with `repoCount` and `repos`), `repos[]`, `excludedCopies[]` |
| `GET /user/{owner}/growth` | language-insights | `weeks[]` and `repos[]` (cumulative `lines[]`, `added`, `deleted`, `current`), plus `pending[]`, `unavailable[]`, `excludedCopies[]` |
| `POST /webhook` | webhook-router | GitHub webhook receiver |
| `POST /backfill` | backfill-coordinator | Language backfill (see [Known limitations](#known-limitations-and-security-notes)) |
| `POST /backfill-workflows` | workflow-backfill-coordinator | Workflow backfill; body `{"recompute": true}` to recalculate |

**Timeline query parameters** (both `emissions` endpoints):

| Parameter | Default | Notes |
|---|---|---|
| `bucket` | `day` | `day`, `week` (ISO weeks) or `month` |
| `from` / `to` | the last 365 days | ISO dates; `from` is inclusive and `to` exclusive |
| `tz` | `America/New_York` | Buckets use the local date of each run's completion |
| `branch`, `event`, `workflow` | none | Repo endpoint only: filter runs |

If the repo endpoint is called with **no** `from`/`to` and the repo has no runs in the last year, it slides the window to the repo's first activity and sets `windowAdjusted: true`.

Example:

```bash
curl "https://i544wkaatf.execute-api.us-east-1.amazonaws.com/prod/user/jai-vignesh007/emissions?bucket=month&from=2025-01-01"
```

---

## Data model

### `CloudGuardianWorkflowRuns`

Partition key `repoFullName`, sort key `runId`, one item per workflow run. The run ID is GitHub's own, so a run can never be stored twice.

| Field | Description |
|---|---|
| `timestamp`, `startedAt`, `completedAt` | When the run started and finished (ISO) |
| `status`, `conclusion`, `event`, `workflowName`, `branch`, `commitSha` | The run's state on GitHub |
| `minutes` | **Runner-minutes**, summed over jobs |
| `energyKWh`, `emissions_mg`, `emissions_g` | Results. Integer milligrams are the source of truth, and a non-zero duration never rounds to zero. |
| `jobCount`, `runnerKinds` | How the run was measured, e.g. `["linux-public"]`, or `["linux-public (estimated)"]` with `jobCount: 0` |
| `factors`, `assumptionsVersion` | The coefficients used (currently `v2`) |
| `backfillBatch`, `carbonComputedAt` | Bookkeeping |

**Update rules** ([`workflowRuns.ts`](lambda/shared/workflowRuns.ts)): run-state fields are always refreshed. Derived fields (emissions, factors) are overwritten by live webhooks and by `recompute`, but a normal backfill only fills them in when they're missing.

### `CloudGuardianLanguageSnapshots`

Partition key `repoFullName`, sort key `timestamp`, a history of each repo's language bytes. Each item holds `languages` (a map of language → bytes), `totalBytes`, `defaultBranch` and `commitSha` (`BACKFILL_INITIAL` for backfills); backfills also add `isPrivate`, `isArchived` and `backfillBatch`. Only the newest snapshot per repo is used in the stats.

Both tables use on-demand billing and `RemovalPolicy.DESTROY`, so **`npm run destroy` deletes all data**. Switch them to `RETAIN` for data you can't afford to lose.

---

## Folder structure

```
EcoDev/
├── .github/workflows/
│   ├── ci.yml                    # CI: backend type-check + frontend build (also the live demo)
│   └── pages.yml                 # Builds web/ and publishes it to GitHub Pages
│
├── infra/                        # AWS CDK app (infrastructure as code)
│   ├── bin/app.ts                # Entry point: loads ../.env, creates the stack
│   ├── lib/CloudGuardianStack.ts # Tables, Lambdas, permissions, API routes, throttling
│   ├── cdk.json
│   └── tsconfig.json
│
├── lambda/                       # One folder per Lambda (each index.ts is bundled separately)
│   ├── shared/                   # Code shared by every handler
│   │   ├── emissions.ts          # ★ The carbon model (formula, runner sizes, sources)
│   │   ├── workflowRuns.ts       # Builds and upserts run records (overwrite / fill-missing)
│   │   ├── timeseries.ts         # Time windows, day/week/month buckets, totals
│   │   ├── github.ts             # Repo listing, run-jobs lookup
│   │   ├── dynamo.ts             # Paginated Query/Scan helpers
│   │   ├── clients.ts            # DynamoDB and Octokit clients
│   │   ├── config.ts             # Environment variable lookups
│   │   └── http.ts               # JSON responses, CORS, case-insensitive headers
│   ├── webhook-router/           # POST /webhook → routes GitHub events
│   ├── workflow-run-processor/   # workflow_run events → per-job emissions
│   ├── language-snapshotter/     # push events → language snapshot
│   ├── workflow-backfill-coordinator/  # Import or recompute all runs
│   ├── backfill-coordinator/     # Import language snapshots
│   ├── repo-emissions-timeseries/      # GET /repo/{owner}/{name}/emissions
│   ├── owner-emissions-timeseries/     # GET /user/{owner}/emissions
│   ├── language-fetcher/         # GET /repo/{owner}/{name}/languages
│   └── language-insights/        # GET /user/{owner}/languages and /growth
│       ├── index.ts              #   route dispatch
│       ├── languages.ts          #   the language mix
│       ├── growth.ts             #   code-frequency history
│       └── copies.ts             #   copied-repo detection
│
├── web/                          # The dashboard (Vite + React + Recharts)
│   ├── index.html
│   ├── vite.config.ts            # base "./" so the build works under /EcoDev/
│   └── src/
│       ├── main.tsx, App.tsx     # Entry point and page layout or state
│       ├── lib/                  # api.ts (typed client and cache), carbon.ts, format.ts, range.ts
│       ├── hooks/                # data loading, theme, URL state, count-up animation
│       ├── components/           # Header, shared UI pieces (cards, segmented controls, skeletons)
│       ├── features/             # overview, emissions, growth, languages, repos (table + drawer)
│       └── styles.css            # Design tokens (light/dark) and layout
│
├── func/hello.ts                 # Unused sample Lambda (safe to delete)
├── .env.example                  # Backend deploy settings template
├── package.json                  # Backend dependencies and deploy scripts
└── tsconfig.json                 # Type-checking for lambda/ and infra/
```

---

## Setup and deployment

### Prerequisites

- Node.js 22+ and npm
- The AWS CLI, configured with credentials for your account (`aws sts get-caller-identity` should work)
- The AWS CDK CLI (`npm i -g aws-cdk`), bootstrapped once per account and region: `cdk bootstrap`
- A GitHub account

### 1. Configure

```bash
cp .env.example .env
```

| Variable | Description |
|---|---|
| `AWS_ACCOUNT` | Your 12-digit AWS account ID (`aws sts get-caller-identity --query Account --output text`) |
| `AWS_REGION` | e.g. `us-east-1` |
| `GITHUB_TOKEN` | A **fine-grained** personal access token. Repository access: all repositories. Permissions: **Actions: read**, **Metadata: read**. |
| `GITHUB_USERNAME` | The account whose repos the backfills import |

`.env` is gitignored. Never commit it.

### 2. Deploy the backend

```bash
npm install
npm run synth     # optional sanity check
npm run deploy    # creates or updates CloudGuardianStack
```

The outputs include `ApiGatewayUrl` and `WebhookEndpoint`. Redeploying **doesn't** change the URL; only destroying and recreating the stack does.

### 3. Import history

```bash
aws lambda invoke --function-name cloudguardian-backfill-coordinator --cli-read-timeout 900 out.json
aws lambda invoke --function-name cloudguardian-workflow-backfill-coordinator --cli-read-timeout 900 out.json
```

### 4. Connect GitHub (GitHub App)

1. Go to **Settings → Developer settings → GitHub Apps → New GitHub App**.
2. Set **Webhook URL** to the `WebhookEndpoint` output (`…/prod/webhook`) and tick **Active**.
3. Set **repository permissions**: Actions **Read-only**, Contents **Read-only**, Metadata **Read-only**.
4. Under **Subscribe to events**, tick **Push** and **Workflow run**.
5. Click **Install App** on your account, for all repositories or selected ones. Events are only sent for repos where the App is installed.

To check it's working, open **Advanced → Recent Deliveries** on the App: the `ping` should show a green ✓. Then push to a repo, or run a workflow, and look at the logs:

```bash
aws logs tail /aws/lambda/cloudguardian-webhook-router --since 10m
aws logs tail /aws/lambda/cloudguardian-workflow-run-processor --since 10m
```

### 5. Run the dashboard locally

```bash
cd web
cp .env.example .env.local    # set VITE_API_URL to your ApiGatewayUrl
npm install
npm run dev                   # http://localhost:5173
```

### 6. Publish the dashboard (GitHub Pages)

1. In the repo, go to **Settings → Pages → Build and deployment → Source** and choose **GitHub Actions**.
2. Push or merge to `main`. [`pages.yml`](.github/workflows/pages.yml) builds `web/` and publishes it to `https://<owner>.github.io/<repo>/`.
3. If the API URL ever changes, set a repository variable **`VITE_API_URL`**; the workflow uses it instead of the default.

---

## Operations

| Task | Command |
|---|---|
| Recompute all stored emissions after changing the model | `aws lambda invoke --function-name cloudguardian-workflow-backfill-coordinator --cli-binary-format raw-in-base64-out --payload '{"recompute":true}' --cli-read-timeout 900 out.json` |
| Refresh language snapshots | `aws lambda invoke --function-name cloudguardian-backfill-coordinator --cli-read-timeout 900 out.json` |
| Follow webhook traffic | `aws logs tail /aws/lambda/cloudguardian-webhook-router --follow` |
| Change a model coefficient | Edit `EMISSIONS_ASSUMPTIONS` in [`CloudGuardianStack.ts`](infra/lib/CloudGuardianStack.ts), bump `ASSUMPTIONS_VERSION`, `npm run deploy`, then recompute |
| Tear everything down | `npm run destroy` (**deletes both tables**) |

---

## CI and the live demo

[`ci.yml`](.github/workflows/ci.yml) runs on every push and on demand. It has two parallel jobs:
- **Backend:** `npm ci` and `tsc` over `lambda/` and `infra/`.
- **Frontend:** `npm ci`, `tsc` and `vite build` in `web/`.

It's also a live demo of the whole pipeline, because every run is measured by EcoDev itself:

1. Open the dashboard at `…/?range=12m&by=day`. EcoDev shows in the repo table.
2. On GitHub, go to **Actions → CI → Run workflow**.
3. About 30 seconds after it finishes, refresh the dashboard. The new run appears with 2 measured jobs, at about 0.07–0.08 g each run.

---

## Cost

| Service | Expected cost |
|---|---|
| GitHub Pages and Actions | **$0** for public repositories |
| AWS Lambda | Within the always-free tier (1M requests and 400,000 GB-seconds a month) |
| DynamoDB (on-demand) | Fractions of a cent at this scale |
| API Gateway (REST) | Free for 1M calls/month in an account's first 12 months; after that about $3.50 per million. The throttle caps the worst case. |

---

## Known limitations and security notes

- **Webhook signatures aren't verified yet.** Anyone who knows the URL can send fake events. The planned fix is a shared secret (`GITHUB_WEBHOOK_SECRET`) checked against `X-Hub-Signature-256`.
- **`POST /backfill` and `POST /backfill-workflows` are public.** Each call can run a Lambda for up to 15 minutes and uses the GitHub token's rate limit. Consider removing them from the API and invoking the backfills with `aws lambda invoke` only.
- **The GitHub token is a plain Lambda environment variable.** It's visible to anyone with Lambda console access in the AWS account. Moving it to Secrets Manager (or using GitHub App installation tokens) would be better.
- **Only public repos are listed.** Repo discovery uses `GET /users/{user}/repos`, which returns public repos only.
- **The API has no cache.** The growth endpoint can take up to about 20 seconds on a cold call, while GitHub computes statistics.
- **Emissions are estimates.** See [What the number includes](#what-the-number-includes-and-what-it-doesnt). They're good for comparing repos and spotting trends, not for formal carbon reporting.
