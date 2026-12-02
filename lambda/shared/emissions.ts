/**
 * CI carbon model (v2) — operational emissions of GitHub-hosted runners.
 *
 * Every *job* runs on its own VM, so emissions are summed per job:
 *
 *   power (W)      = vCPUs × (Wmin + utilization × (Wmax − Wmin)) + memory GB × W per GB
 *   energy (kWh)   = power × job hours / 1000 × PUE
 *   emissions (g)  = energy × grid intensity (gCO2e/kWh)
 *
 * Sources:
 *  - Power model, Azure per-vCPU wattage (0.78–3.76 W), 50% default utilization,
 *    memory 0.392 W/GB: Cloud Carbon Footprint methodology
 *    https://www.cloudcarbonfootprint.org/docs/methodology/
 *  - PUE 1.16: Microsoft datacenter fleet, Americas, FY24–FY25
 *    https://datacenters.microsoft.com/sustainability/efficiency/
 *  - Grid 349.7 gCO2e/kWh: US average, EPA eGRID2023 (770.884 lb/MWh)
 *    https://www.epa.gov/egrid/summary-data
 *  - Runner sizes: https://docs.github.com/en/actions/reference/runners/github-hosted-runners
 *
 * Not included: embodied (hardware manufacturing) emissions and network/storage.
 */

export interface Assumptions {
  minWattsPerVcpu: number;
  maxWattsPerVcpu: number;
  cpuUtilization: number; // 0..1
  wattsPerGbMemory: number;
  pue: number;
  gridGPerKwh: number;
  version: string;
}

export interface RunnerSpec {
  vcpus: number;
  memoryGb: number;
  kind: string; // human-readable runner class, stored for transparency
}

/** Factors stored on each run record, so historic numbers stay explainable. */
export interface EmissionFactors {
  MIN_W_PER_VCPU: number;
  MAX_W_PER_VCPU: number;
  CPU_UTILIZATION: number;
  W_PER_GB_MEMORY: number;
  PUE: number;
  GRID_G_PER_KWH: number;
}

export interface RunEmissions {
  minutes: number;          // runner minutes, summed over jobs
  energyKWh: number;
  emissions_mg: number;
  emissions_g: number;
  jobCount: number;
  runnerKinds: string[];
  carbonComputedAt: string;
}

/** The subset of a GitHub Actions job we need. */
export interface GitHubJob {
  started_at?: string | null;
  completed_at?: string | null;
  labels?: string[];
  runner_name?: string | null;
  run_attempt?: number;
}

const num = (name: string, fallback: number) => {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && process.env[name] !== "" && process.env[name] !== undefined ? v : fallback;
};

export function loadAssumptions(): Assumptions {
  return {
    minWattsPerVcpu: num("MIN_WATTS_PER_VCPU", 0.78),
    maxWattsPerVcpu: num("MAX_WATTS_PER_VCPU", 3.76),
    cpuUtilization: num("CPU_UTILIZATION", 0.5),
    wattsPerGbMemory: num("WATTS_PER_GB_MEMORY", 0.392),
    pue: num("PUE", 1.16),
    gridGPerKwh: num("GRID_G_PER_KWH", 349.7),
    version: process.env.ASSUMPTIONS_VERSION || "v2",
  };
}

export const factorsOf = (a: Assumptions): EmissionFactors => ({
  MIN_W_PER_VCPU: a.minWattsPerVcpu,
  MAX_W_PER_VCPU: a.maxWattsPerVcpu,
  CPU_UTILIZATION: a.cpuUtilization,
  W_PER_GB_MEMORY: a.wattsPerGbMemory,
  PUE: a.pue,
  GRID_G_PER_KWH: a.gridGPerKwh,
});

/**
 * Standard GitHub-hosted runner size from a job's labels.
 * Public repos get 4 vCPU / 16 GB Linux & Windows runners, private repos 2 vCPU / 8 GB.
 * Unknown labels (self-hosted, larger runners) fall back to the standard runner.
 */
export function runnerSpecFor(labels: string[] = [], isPrivate: boolean): RunnerSpec {
  const l = labels.map((x) => x.toLowerCase());
  const has = (pred: (x: string) => boolean) => l.some(pred);

  if (has((x) => x === "ubuntu-slim")) return { vcpus: 1, memoryGb: 5, kind: "linux-slim" };
  if (has((x) => x.startsWith("macos"))) {
    return has((x) => x.includes("intel") || x.includes("large"))
      ? { vcpus: 4, memoryGb: 14, kind: "macos-intel" }
      : { vcpus: 3, memoryGb: 7, kind: "macos-arm64" };
  }
  const os = has((x) => x.startsWith("windows")) ? "windows" : "linux";
  return isPrivate
    ? { vcpus: 2, memoryGb: 8, kind: `${os}-private` }
    : { vcpus: 4, memoryGb: 16, kind: `${os}-public` };
}

/** Average electrical draw of a runner in watts, before PUE. */
export function runnerWatts(spec: RunnerSpec, a: Assumptions): number {
  const perVcpu = a.minWattsPerVcpu + a.cpuUtilization * (a.maxWattsPerVcpu - a.minWattsPerVcpu);
  return spec.vcpus * perVcpu + spec.memoryGb * a.wattsPerGbMemory;
}

const parseTime = (iso?: string | null) => {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : t;
};

/**
 * Emissions of a completed run, measured from its jobs.
 *
 * GitHub deletes old runs (and their jobs), and job lookups can fail. When *no*
 * jobs are available, `fallback` estimates one standard runner over the run's
 * wall-clock duration; the result is tagged "(estimated)". Returns null when
 * nothing ran (e.g. every job was skipped).
 */
export function computeRunEmissions(
  jobs: GitHubJob[],
  isPrivate: boolean,
  a: Assumptions,
  fallback?: { startedAt: string | null; completedAt: string | null }
): RunEmissions | null {
  if (!jobs.length && fallback) {
    const spec = runnerSpecFor([], isPrivate);
    jobs = [{ started_at: fallback.startedAt, completed_at: fallback.completedAt, labels: [] }];
    const estimate = computeRunEmissions(jobs, isPrivate, a);
    return estimate && { ...estimate, jobCount: 0, runnerKinds: [`${spec.kind} (estimated)`] };
  }

  let hours = 0;
  let kwh = 0;
  let jobCount = 0;
  const kinds = new Set<string>();

  for (const job of jobs) {
    const t0 = parseTime(job.started_at);
    const t1 = parseTime(job.completed_at);
    if (t0 === null || t1 === null || t1 <= t0) continue; // skipped / never ran
    const h = (t1 - t0) / 3_600_000;
    const spec = runnerSpecFor(job.labels, isPrivate);
    hours += h;
    kwh += (runnerWatts(spec, a) * h * a.pue) / 1000;
    jobCount++;
    kinds.add(spec.kind);
  }
  if (!jobCount) return null;

  // Stored as integer milligrams; never zero for a non-zero duration.
  const emissions_mg = Math.max(1, Math.round(kwh * a.gridGPerKwh * 1000));
  return {
    minutes: +(hours * 60).toFixed(2),
    energyKWh: +kwh.toFixed(6),
    emissions_mg,
    emissions_g: +(emissions_mg / 1000).toFixed(3),
    jobCount,
    runnerKinds: [...kinds].sort(),
    carbonComputedAt: new Date().toISOString(),
  };
}
