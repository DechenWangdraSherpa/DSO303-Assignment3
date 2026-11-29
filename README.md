# DSO303 Assignment 3: Cost, Feasibility and Resilience Analysis

What the [Assignment 2](https://github.com/DechenWangdraSherpa/DSO303-Assignment2) online exams platform would cost in **Singapore (ap-southeast-1)**, whether the university can afford it, and where it fails or slows down. The platform serves 8,000 students and 400 staff, with 10 normal months and 2 exam months a year.

## Summary

| | Assignment 2 design | Revised design |
|---|---:|---:|
| Normal month (USD) | 1,178.77 | **323.05** |
| Exam month (USD) | 1,362.99 | **588.52** |
| Average per month, including price-list items | 1,209.47 (**over budget**) | **369.97** |
| Per year | 14,513.68 | **4,439.66** |
| Per student per year | 1.81 | **0.55** |

The saving comes from four changes: warm capacity only on exam days, Aurora Serverless v2, no NAT gateways, and no duplicate daily backups.

## Feasibility verdict

**Feasible, with one item still to prove on real AWS.**

| Target | Verdict | Evidence |
|---|---|---|
| Budget: USD 1,000 a month on average | **Met**: 369.97 (about 417 once 5 years of backups have built up) | [Cost report](docs/cost-report.md) |
| Peak: 3,000 starts in 5 minutes | **Expected to be met, not yet proven**: no failures up to about 80 requests/s on the test machine, which could not sustain the full 110 | [Load test](infra/load-test/README.md) |
| RPO ≤ 5 minutes | **Met**: no data lost in any test | [Failure tests](infra/failure-tests/README.md) |
| RTO ≤ 1 hour | **Met** within the Region: 1.4 s to 126.5 s | Failure tests |
| Survives loss of one AZ | **Met** | Test F1 |
| Files kept 5 years | **Met** | S3 lifecycle, AWS Backup |

Before the first exam month: raise the Lambda concurrency quota, repeat the load test on AWS, move SES out of the sandbox, and rehearse a restore.

## Calculator links

AWS Pricing Calculator, prices checked **29 November 2026**. Exports (CSV, PDF, JSON) are in [`evidence/calculator/`](evidence/calculator/).

| Estimate | Link |
|---|---|
| Revised, normal month | https://calculator.aws/#/estimate?id=3eb529eafd0a01c0f64ccec294269f93422b797e |
| Revised, exam month | https://calculator.aws/#/estimate?id=bae178ad072eae3ad82828cd1d616df296875d9d |
| Assignment 2, normal month (before optimisation) | https://calculator.aws/#/estimate?id=ec945c317fcffb110c350966fcec24f7120934ed |
| Assignment 2, exam month (before optimisation) | https://calculator.aws/#/estimate?id=b60f632e1519d2689f87deef46109c076248c816 |
| Revised, normal month, Mumbai | https://calculator.aws/#/estimate?id=ab986cf58ad2470ee5d06afcc9133c9d7d0a5bb0 |

## Deliverables

| Path | Contents |
|---|---|
| [architecture/](architecture/README.md) | Revised diagram, 12 single points of failure, change log against Assignment 2 |
| [docs/cost-report.md](docs/cost-report.md) | Cost per service, hidden costs, top three, five comparisons, Region comparison, verdict |
| [infra/failure-tests/](infra/failure-tests/README.md) | Five failure scenarios: expected impact, measurements, likely solution |
| [infra/load-test/](infra/load-test/README.md) | Load test: bottleneck proven, fixed, re-tested; two more reasoned |
| [infra/cloudformation/](infra/cloudformation/exam-platform.yaml) | The revised platform as one CloudFormation template |
| [infra/cost/](infra/cost/) | Usage assumptions and the scripts that built the estimates |
| [evidence/](evidence/) | Calculator exports, price-list extract, test logs, latency measurements |
| [screenshots/](screenshots/) | The nine screenshots below |

## 1. Revised architecture

![Revised architecture](architecture/architecture.png)

Lambda now runs outside the VPC and reaches Aurora through the RDS Data API, so there are no NAT gateways. Of the 12 single points of failure, 6 are removed and 6 accepted with a control. [Details and change log](architecture/README.md).

### The revised design working

One run shows: no NAT gateway, no function in the VPC, two serverless database instances, then exam autosave, submit, auto-marking, a 5 MB upload with the tutor emailed, and result release.

![End-to-end run on the revised design](screenshots/01-revised-design-end-to-end.png)

The emulator reports both database instances in one Availability Zone; the template places them in two.

## 2. Cost estimate

### Normal month: USD 323.05

![AWS Pricing Calculator, normal month](screenshots/02-calculator-normal-month.png)

### Exam month: USD 588.52

![AWS Pricing Calculator, exam month](screenshots/03-calculator-exam-month.png)

### Before optimisation: USD 1,178.77 in a normal month

![AWS Pricing Calculator, Assignment 2 design](screenshots/04-calculator-before-optimisation.png)

### Savings

| Optimisation | Saving per year (USD) |
|---|---:|
| Provisioned concurrency: 25 on exam days, not 300 every weekday | 5,341.08 |
| Aurora Serverless v2 instead of two db.r6g.large | 3,153.28 |
| No NAT gateways | 1,041.94 |
| Monthly backup copies only (point-in-time recovery covers daily) | 569.84 |
| **Total** | **10,106.14** |

The three largest costs in the revised design are **Aurora** (55 %), **S3** (13 %) and **CloudFront** (7 %). Mumbai would be 6.4 % cheaper and about 27 ms closer to Bhutan, but Singapore is required by the brief and the difference does not matter for this application. [Full report](docs/cost-report.md).

## 3. Failure tests

Run on the Floci AWS emulator, so the times show that each recovery path works rather than how fast AWS is.

### F1: Availability Zone of the database writer lost. RPO 0, RTO 1.4 s

![Failure test F1](screenshots/05-failure-f1-az-loss.png)

### F2: Whole database unreachable. RPO 0, RTO 46.3 s

Exams continue, because autosaves never touch the database. A submission made during the outage is marked afterwards.

![Failure test F2](screenshots/06-failure-f2-database-loss.png)

### F3: 40 students' answers deleted. RPO 0, RTO 104.5 s

Replication cannot help here; point-in-time recovery restored all 40 exactly.

![Failure test F3](screenshots/07-failure-f3-data-recovery.png)

### F4: Marking worker down at the end of an exam. RPO 0, RTO 126.5 s

All 300 submissions waited in the queue and were marked; none reached the dead-letter queue.

![Failure test F4](screenshots/08-failure-f4-marking-worker.png)

A fifth test (a deleted file restored from S3 versioning in 3.3 s) is in the [failure test report](infra/failure-tests/README.md).

## 4. Load test

3,000 students over 5 minutes, autosaving every 30 seconds.

![Load test results read from CloudWatch](screenshots/09-load-test-cloudwatch.png)

| Run | What changed | Failed requests |
|---|---|---:|
| `revised-before` | Limit of 10 execution environments | 49.07 % |
| `revised-after` | Limit 24, 16 pre-warmed | **26.61 %**, with none in the first 4 minutes |
| `revised-after-pc24` | Limit 32, 24 pre-warmed | 49.66 %: the test machine ran short of memory |

- **Bottleneck found:** the concurrency ceiling. Errors rose while environments stayed at 10, and every HTTP 500 matched a "port pool exhausted" log line.
- **Fixed and re-tested:** raising the ceiling and pre-warming nearly halved the failures. Raising the ceiling *without* pre-warming made things far worse (92 % on the Assignment 2 stack).
- **Not solved here:** the remaining failures come from the 2 GB test machine. The test must be repeated on AWS.
- **Two more, reasoned:** SES sending rate when 3,000 results are released, and the Cognito sign-in quota.

The emulator emits no Lambda metrics, so these CloudWatch metrics were published by the load generator. [Details](infra/load-test/README.md).

## Run it yourself

Needs Docker, AWS CLI v2, Node.js 22 or newer and Python 3. Add a `floci` profile to `~/.aws/config` with `region = ap-southeast-1` and `endpoint_url = http://localhost:4566`, with any dummy keys.

```bash
export AWS_PROFILE=floci AWS_REGION=ap-southeast-1
A3_LAMBDA_MAX_PORT=9223 A3_WARM_PER_FUNCTION=16 ./scripts/floci-up.sh
./scripts/deploy.sh                                   # build, deploy, migrate, seed, publish
./scripts/smoke-test.sh && ./scripts/end-to-end.sh    # checks
node infra/failure-tests/run.mjs az-loss              # also db-outage, data-deletion, worker-outage, file-deletion
node infra/load-test/prewarm.mjs 16 && node infra/load-test/peak.mjs --label my-run
./scripts/teardown.sh && ./scripts/floci-down.sh --purge
```

For the "before" load test, start the emulator with plain `./scripts/floci-up.sh` and skip the pre-warm.

To rebuild the estimates: `pip install playwright && playwright install chromium`, then `PYTHON=python3 ./infra/cost/build_all.sh`.

## Limitations

- Nothing was deployed to a real AWS account. Failure and load tests ran on the Floci emulator; costs are Pricing Calculator estimates, not bills.
- Request and storage volumes are [assumptions](docs/cost-report.md#usage-assumptions); the brief gives only concurrent users.
- The calculator prices backups for the first year only; year 5 is computed from list prices.
- Latency was measured from one connection at one time.
- On the emulator, a second deployment over an existing stack can fail when it tries to recreate the database; purge and deploy again.
