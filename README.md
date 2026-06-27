# aws-health — OpenClaw Skill

Monitor your AWS EC2 instances and ECS clusters directly from WhatsApp or Telegram. Send a message like _"check my AWS health"_ and get a live infra report back in seconds.

---

## Prerequisites

- [OpenClaw](https://openclaw.ai) installed and running locally
- Node.js 18+
- An AWS account with programmatic access
- WhatsApp linked to OpenClaw (or any other channel)

---

## Step 1 — Clone or download the skill

```bash
git clone https://github.com/your-username/aws-health-openclaw
# or extract the zip
```

---

## Step 2 — Install dependencies

```bash
cd aws-health
npm install
```

This installs:

- `@aws-sdk/client-ec2`
- `@aws-sdk/client-ecs`
- `@aws-sdk/client-cloudwatch`
- `tsx` (TypeScript runner — no build step needed)

---

## Step 3 — Create an IAM user in AWS

> Never use your root AWS credentials. Create a dedicated read-only IAM user.

### Option A — AWS Console

1. Go to **IAM → Users → Create user**
2. Name it `openclaw-bot`
3. Select **Attach policies directly**
4. Click **Create policy**, paste the contents of `iam-policy.json`, name it `OpenClawAWSHealthReadOnly`
5. Attach that policy to `openclaw-bot`
6. Go to **Security credentials → Create access key** → choose **Other**
7. Copy the `Access Key ID` and `Secret Access Key` — you need these in Step 5

### Option B — AWS CLI

```bash
# Create the policy
aws iam create-policy \
  --policy-name OpenClawAWSHealthReadOnly \
  --policy-document file://iam-policy.json

# Create the user
aws iam create-user --user-name openclaw-bot

# Attach policy (replace YOUR_ACCOUNT_ID)
aws iam attach-user-policy \
  --user-name openclaw-bot \
  --policy-arn arn:aws:iam::YOUR_ACCOUNT_ID:policy/OpenClawAWSHealthReadOnly

# Create access key
aws iam create-access-key --user-name openclaw-bot
```

The policy grants read-only access to:

- `ec2:DescribeInstances`, `ec2:DescribeInstanceStatus`
- `ecs:ListClusters`, `ecs:ListServices`, `ecs:DescribeServices`, `ecs:ListTasks`, `ecs:DescribeTasks`
- `cloudwatch:GetMetricStatistics`, `cloudwatch:GetMetricData`

---

## Step 4 — Test the script locally

Before adding to OpenClaw, verify the script works:

```bash
export AWS_ACCESS_KEY_ID=AKIA...
export AWS_SECRET_ACCESS_KEY=your-secret
export AWS_REGION=ap-south-1

npx tsx scripts/aws-health.ts
```

Expected output:

```
🦞 AWS Health Report — ap-south-1 — 2026-06-24T...

━━━ EC2 Instances ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
🟢 my-server (i-0c2d159b3fd755c14)
   Type: t2.micro | AZ: ap-south-1b | State: running
   CPU (15m avg): 2.9%
Summary: 1 total | 🟢 1 running | 🔴 0 stopped | ⚠️ 0 system check failures

━━━ ECS Clusters & Services ━━━━━━━━━━━━━━━━━━━━
📦 Cluster: my-cluster
  🟢 my-service
     Launch: FARGATE | Running: 3/3 desired | Pending: 0
     Deployment: ✅ COMPLETED

✅ Health check complete.
```

---

## Step 5 — Copy the skill into OpenClaw

```bash
mkdir -p ~/.openclaw/workspace/skills
cp -r /path/to/aws-health ~/.openclaw/workspace/skills/aws-health
```

Verify it landed:

```bash
ls ~/.openclaw/workspace/skills/aws-health/
# Should show: SKILL.md  package.json  scripts/  node_modules/  ...
```

---

## Step 6 — Add credentials to openclaw.json

Open `~/.openclaw/openclaw.json` in any editor:

```bash
vim ~/.openclaw/openclaw.json
# or: nano ~/.openclaw/openclaw.json
# or: open ~/.openclaw/openclaw.json  (opens in default editor on Mac)
```

Find the `"skills"` section and add the `aws-health` entry:

```json
"skills": {
  "entries": {
    "aws-health": {
      "enabled": true,
      "env": {
        "AWS_ACCESS_KEY_ID": "AKIA...",
        "AWS_SECRET_ACCESS_KEY": "your-secret",
        "AWS_REGION": "ap-south-1"
      }
    }
  }
}
```

> If a `"skills"` section already exists with other entries, just add `"aws-health"` inside `"entries"` alongside them.

---

## Step 7 — Restart the OpenClaw gateway

```bash
openclaw gateway restart
```

---

## Step 8 — Test from the main agent

OpenClaw has two agents — Crestodian (config/setup) and the main agent (your AI assistant). Skills only run in the main agent.

```bash
openclaw
```

Inside the OpenClaw terminal, switch to the main agent:

```
talk to agent
```

Then send:

```
check my AWS health
```

You should see the skill trigger and return your EC2 + ECS report.

---

## Usage examples

| Message                             | What it does             |
| ----------------------------------- | ------------------------ |
| `check my AWS health`               | Full EC2 + ECS report    |
| `show EC2 status`                   | EC2 only                 |
| `how are my ECS services`           | ECS only                 |
| `any stopped tasks in prod-cluster` | ECS, specific cluster    |
| `what's the CPU on my instances`    | EC2 + CloudWatch metrics |

---

## Flags (for direct script use)

```bash
npx tsx scripts/aws-health.ts                          # EC2 + ECS
npx tsx scripts/aws-health.ts --only ec2               # EC2 only
npx tsx scripts/aws-health.ts --only ecs               # ECS only
npx tsx scripts/aws-health.ts --only ecs --cluster X   # specific cluster
```

---

## Troubleshooting

| Problem                                           | Fix                                                                      |
| ------------------------------------------------- | ------------------------------------------------------------------------ |
| `region: undefined` in output                     | `export AWS_REGION=ap-south-1` in your shell before running              |
| Skill not triggering, hits `health.check` instead | You're in Crestodian — run `talk to agent` first                         |
| `CredentialsProviderError`                        | Check `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` in `openclaw.json` |
| `AccessDeniedException`                           | IAM user is missing permissions — reattach `iam-policy.json`             |
| `ResourceNotFoundException`                       | Wrong cluster name — check with `aws ecs list-clusters`                  |
| Skill folder not found                            | Run `mkdir -p ~/.openclaw/workspace/skills` then copy again              |
| Changes not picked up                             | Run `openclaw gateway restart` after every config change                 |

---

## What the skill reports

### EC2

- Instance name, ID, type, Availability Zone
- State: running / stopped / pending
- System status check (detects underlying hardware failures)
- CPU utilization — 15-minute average via CloudWatch

### ECS

- All clusters in the region (or filter to one with `--cluster`)
- Per-service: running count vs desired count
- Deployment rollout state (COMPLETED / IN_PROGRESS / FAILED)
- Last 5 stopped tasks with stop code and reason — catches crash loops

---

## Extending

Ideas for v2:

- RDS instance health (`DescribeDBInstances`)
- ALB target group health (`DescribeTargetHealth`)
- SNS alert → OpenClaw → WhatsApp when a task crashes
- Multi-region: `AWS_REGIONS=ap-south-1,us-east-1`
- Daily 9am digest pushed to WhatsApp automatically

---

## File structure

```
aws-health/
├── SKILL.md              ← OpenClaw skill definition
├── package.json          ← AWS SDK v3 dependencies
├── tsconfig.json         ← TypeScript config (node types)
├── iam-policy.json       ← Least-privilege IAM policy
├── README.md             ← This file
└── scripts/
    └── aws-health.ts     ← Main health check script
```

---

## Talk

This skill was built for the talk **"I Built an AI Agent That Monitors AWS From WhatsApp"** at AWS User Group Mumbai.

Slides and demo recording: _coming soon_
