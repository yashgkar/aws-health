/**
 * aws-health.ts
 * OpenClaw skill script — AWS EC2 + ECS health checker
 *
 * Usage:
 *   npx tsx aws-health.ts                        # both EC2 + ECS
 *   npx tsx aws-health.ts --only ec2             # EC2 only
 *   npx tsx aws-health.ts --only ecs             # ECS only
 *   npx tsx aws-health.ts --only ecs --cluster X # specific cluster
 *
 * Required env vars:
 *   AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, AWS_REGION
 * Optional:
 *   AWS_SESSION_TOKEN
 */

import {
  EC2Client,
  DescribeInstancesCommand,
  DescribeInstanceStatusCommand,
} from "@aws-sdk/client-ec2";
import {
  ECSClient,
  ListClustersCommand,
  ListServicesCommand,
  DescribeServicesCommand,
  ListTasksCommand,
  DescribeTasksCommand,
} from "@aws-sdk/client-ecs";
import {
  CloudWatchClient,
  GetMetricStatisticsCommand,
} from "@aws-sdk/client-cloudwatch";

// ── CLI args ──────────────────────────────────────────────────────────────────
const args = process.argv.slice(2);
const onlyArg = args.includes("--only") ? args[args.indexOf("--only") + 1] : null;
const clusterArg = args.includes("--cluster") ? args[args.indexOf("--cluster") + 1] : null;
const runEC2 = !onlyArg || onlyArg === "ec2";
const runECS = !onlyArg || onlyArg === "ecs";

// ── AWS clients ───────────────────────────────────────────────────────────────
const region = process.env.AWS_REGION!;
const clientConfig = { region };

const ec2 = new EC2Client(clientConfig);
const ecs = new ECSClient(clientConfig);
const cw = new CloudWatchClient(clientConfig);

// ── Helpers ───────────────────────────────────────────────────────────────────
function statusEmoji(state: string): string {
  switch (state.toLowerCase()) {
    case "running":   return "🟢";
    case "stopped":   return "🔴";
    case "stopping":  return "🟡";
    case "pending":   return "🟡";
    default:          return "⚪";
  }
}

function serviceEmoji(running: number, desired: number): string {
  if (running === 0 && desired > 0) return "🔴";
  if (running < desired)            return "🟡";
  return "🟢";
}

async function getEC2CPUAverage(instanceId: string): Promise<string> {
  const end = new Date();
  const start = new Date(end.getTime() - 15 * 60 * 1000); // last 15 min

  try {
    const res = await cw.send(new GetMetricStatisticsCommand({
      Namespace: "AWS/EC2",
      MetricName: "CPUUtilization",
      Dimensions: [{ Name: "InstanceId", Value: instanceId }],
      StartTime: start,
      EndTime: end,
      Period: 900,
      Statistics: ["Average"],
    }));

    const points = res.Datapoints ?? [];
    if (points.length === 0) return "N/A";
    const avg = points[0].Average ?? 0;
    return `${avg.toFixed(1)}%`;
  } catch {
    return "N/A";
  }
}

// ── EC2 health ────────────────────────────────────────────────────────────────
async function checkEC2() {
  console.log("━━━ EC2 Instances ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");

  const instancesRes = await ec2.send(new DescribeInstancesCommand({}));
  const statusRes    = await ec2.send(new DescribeInstanceStatusCommand({
    IncludeAllInstances: true,
  }));

  const statusMap: Record<string, string> = {};
  for (const s of statusRes.InstanceStatuses ?? []) {
    statusMap[s.InstanceId!] = s.InstanceStatus?.Status ?? "unknown";
  }

  let total = 0, running = 0, stopped = 0, issues = 0;

  for (const reservation of instancesRes.Reservations ?? []) {
    for (const inst of reservation.Instances ?? []) {
      total++;
      const id    = inst.InstanceId!;
      const state = inst.State?.Name ?? "unknown";
      const name  = inst.Tags?.find(t => t.Key === "Name")?.Value ?? "(no name)";
      const type  = inst.InstanceType ?? "unknown";
      const az    = inst.Placement?.AvailabilityZone ?? "unknown";
      const sysStatus = statusMap[id] ?? "unknown";

      if (state === "running") running++;
      else if (state === "stopped") stopped++;

      const cpuStr = state === "running" ? await getEC2CPUAverage(id) : "—";
      const sysOk  = sysStatus === "ok" || sysStatus === "unknown";
      if (!sysOk) issues++;

      const emoji = statusEmoji(state);
      const sysFlag = !sysOk ? ` ⚠️ sys-check:${sysStatus}` : "";

      console.log(`${emoji} ${name} (${id})`);
      console.log(`   Type: ${type} | AZ: ${az} | State: ${state}${sysFlag}`);
      console.log(`   CPU (15m avg): ${cpuStr}`);
    }
  }

  console.log("");
  console.log(`Summary: ${total} total | 🟢 ${running} running | 🔴 ${stopped} stopped | ⚠️ ${issues} system check failures`);
  console.log("");
}

// ── ECS health ────────────────────────────────────────────────────────────────
async function checkECS() {
  console.log("━━━ ECS Clusters & Services ━━━━━━━━━━━━━━━━━━━━");

  // Get cluster list (or use the --cluster flag)
  let clusterArns: string[] = [];
  if (clusterArg) {
    clusterArns = [clusterArg];
  } else {
    const clustersRes = await ecs.send(new ListClustersCommand({}));
    clusterArns = clustersRes.clusterArns ?? [];
  }

  if (clusterArns.length === 0) {
    console.log("No ECS clusters found in region:", region);
    return;
  }

  for (const clusterArn of clusterArns) {
    const clusterName = clusterArn.split("/").pop()!;
    console.log(`\n📦 Cluster: ${clusterName}`);

    // Services
    const servicesRes = await ecs.send(new ListServicesCommand({ cluster: clusterArn }));
    const serviceArns = servicesRes.serviceArns ?? [];

    if (serviceArns.length === 0) {
      console.log("  (no services)");
    } else {
      const descRes = await ecs.send(new DescribeServicesCommand({
        cluster: clusterArn,
        services: serviceArns,
      }));

      for (const svc of descRes.services ?? []) {
        const running = svc.runningCount ?? 0;
        const desired = svc.desiredCount ?? 0;
        const pending = svc.pendingCount ?? 0;
        const emoji   = serviceEmoji(running, desired);
        const launch  = svc.launchType ?? "UNKNOWN";

        console.log(`  ${emoji} ${svc.serviceName}`);
        console.log(`     Launch: ${launch} | Running: ${running}/${desired} desired | Pending: ${pending}`);

        // Show recent deployment status
        const deployments = svc.deployments ?? [];
        const primary = deployments.find(d => d.status === "PRIMARY");
        if (primary) {
          const rollout = primary.rolloutState ?? "UNKNOWN";
          const rolloutEmoji = rollout === "COMPLETED" ? "✅" : rollout === "FAILED" ? "❌" : "🔄";
          console.log(`     Deployment: ${rolloutEmoji} ${rollout}`);
        }

        // Show stopped tasks (potential crashes)
        const stoppedRes = await ecs.send(new ListTasksCommand({
          cluster: clusterArn,
          serviceName: svc.serviceName,
          desiredStatus: "STOPPED",
        }));

        const stoppedArns = (stoppedRes.taskArns ?? []).slice(0, 5); // cap at 5
        if (stoppedArns.length > 0) {
          const taskDesc = await ecs.send(new DescribeTasksCommand({
            cluster: clusterArn,
            tasks: stoppedArns,
          }));

          for (const task of taskDesc.tasks ?? []) {
            const stopCode   = task.stopCode ?? "UNKNOWN";
            const stopReason = (task.stoppedReason ?? "").slice(0, 100);
            const taskId     = task.taskArn?.split("/").pop()!;
            console.log(`     ⚠️  Stopped task ${taskId}: [${stopCode}] ${stopReason}`);
          }
        }
      }
    }
  }

  console.log("");
}

// ── Entry point ───────────────────────────────────────────────────────────────
async function main() {
  const now = new Date().toISOString();
  console.log(`\n🦞 AWS Health Report — ${region} — ${now}\n`);

  try {
    if (runEC2) await checkEC2();
    if (runECS) await checkECS();
    console.log("✅ Health check complete.");
  } catch (err: any) {
    console.error("❌ Error:", err.name ?? "Unknown", err.message ?? err);
    process.exit(1);
  }
}

main();
