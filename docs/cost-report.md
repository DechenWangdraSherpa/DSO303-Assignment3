# Cost and service report

Online exams platform in **Asia Pacific (Singapore), ap-southeast-1**. All prices in USD, **checked 29 November 2026**.

**Sources**
- AWS Pricing Calculator estimates (links below; CSV, PDF and JSON exports in [`evidence/calculator/`](../evidence/calculator/)).
- AWS public price lists for items the calculator does not cover and for the alternatives ([extract](../evidence/price-list-extract.txt)).
- Prices exclude tax. Free tiers are not relied on, except where the calculator applies them itself.

| Estimate | Monthly | Public link |
|---|---:|---|
| Revised design, normal month | 323.05 | [open](https://calculator.aws/#/estimate?id=3eb529eafd0a01c0f64ccec294269f93422b797e) |
| Revised design, exam month | 588.52 | [open](https://calculator.aws/#/estimate?id=bae178ad072eae3ad82828cd1d616df296875d9d) |
| Assignment 2 design, normal month | 1,178.77 | [open](https://calculator.aws/#/estimate?id=ec945c317fcffb110c350966fcec24f7120934ed) |
| Assignment 2 design, exam month | 1,362.99 | [open](https://calculator.aws/#/estimate?id=b60f632e1519d2689f87deef46109c076248c816) |
| Revised design, normal month, Mumbai | 302.48 | [open](https://calculator.aws/#/estimate?id=ab986cf58ad2470ee5d06afcc9133c9d7d0a5bb0) |

## Usage assumptions

The brief gives concurrency, not request counts, so these are assumptions. They are stored in [`workload.json`](../infra/cost/workload.json), which drives every estimate.

| Driver | Normal month | Exam month | How it was derived |
|---|---:|---:|---|
| API requests | 8.5 M | 18.2 M | 400 users × 8 h × 22 days × 2 requests/min; exam month adds 8,000 students × 5 exams × 2 h × 2 saves/min |
| DynamoDB writes (4 KB items) | 4.2 M | 13.9 M | about half of requests are saves; all exam requests are |
| Aurora average capacity (both instances) | 1.2 ACU | 2.0 ACU | near the 0.5 ACU floor per instance outside exams |
| Provisioned concurrency | none | 25 for 120 h | 20 exam days × 6 h |
| Files stored (year-5 steady state) | 135 GB Standard, 670 GB IA, 800 GB Glacier IR, 6,400 GB Deep Archive | same | about 135 GB of new files a month, kept 5 years |
| Transfer out from S3 / CloudFront | 120 / 80 GB | 200 / 160 GB | tutor downloads; app pages and API responses |
| Log ingestion | 9 GB | 19 GB | about 1 KB per request |
| Emails | 32,000 | 112,000 | upload notices; exam month adds result releases |

Storage is priced at its **year-5 size**, the worst case. Users are in Bhutan, so CloudFront is priced at the India edge rate.

## 1. Monthly cost per service

| Service | Normal month | Exam month | Year (10 normal + 2 exam) |
|---|---:|---:|---:|
| Aurora PostgreSQL Serverless v2 | 181.00 | 306.00 | 2,422.00 |
| S3 (storage, requests, transfer out) | 46.20 | 57.34 | 576.68 |
| CloudFront | 22.72 | 46.64 | 320.48 |
| DynamoDB (incl. point-in-time recovery) | 17.46 | 52.75 | 280.10 |
| WAF | 14.40 | 20.40 | 184.80 |
| CloudWatch | 14.04 | 22.09 | 184.58 |
| API Gateway (HTTP API) | 10.63 | 22.75 | 151.80 |
| Lambda | 5.16 | 32.62 | 116.84 |
| AWS Backup | 3.94 | 9.83 | 59.06 |
| SES | 3.20 | 11.20 | 54.40 |
| KMS | 1.90 | 3.40 | 25.80 |
| Secrets Manager | 0.90 | 1.40 | 11.80 |
| Route 53 | 0.90 | 1.30 | 11.60 |
| SQS | 0.60 | 0.80 | 7.60 |
| Cognito (8,400 monthly users) | 0.00 | 0.00 | 0.00 |
| **Calculator total** | **323.05** | **588.52** | **4,407.54** |
| RDS Data API (USD 0.42 per million; price list) | 0.08 | 0.21 | 1.22 |
| X-Ray traces (about 5 % sampled, USD 5 per million; price list) | 2.15 | 4.70 | 30.90 |
| **Total** | **325.28** | **593.43** | **4,439.66** |

| Measure | Revised design | Assignment 2 design |
|---|---:|---:|
| Annual total | **4,439.66** | 14,513.68 |
| Average per month (budget 1,000) | **369.97** | 1,209.47 |
| Cost per student per year (8,000 students) | **0.55** | 1.81 |
| Cost per student per month | **0.046** | 0.151 |

SNS, ACM and the first CloudTrail trail are free or negligible.

Normal month in the calculator ([link](https://calculator.aws/#/estimate?id=3eb529eafd0a01c0f64ccec294269f93422b797e)):

![Normal month estimate](../screenshots/02-calculator-normal-month.png)

### Hidden costs

| Hidden cost | Normal month | Note |
|---|---:|---|
| Data transfer out, S3 to internet | about 14.40 | 120 GB of file downloads; included in the S3 line |
| Data transfer out, CloudFront | 11.92 | 8.72 to users and 3.20 to the origin; plus 10.80 of request charges |
| NAT gateway processing | 0.00 | Removed. In the Assignment 2 design: 0.59 for data **plus 86.14 of hourly charges** |
| CloudWatch Logs ingestion and storage | 6.34 | Of the 14.04 CloudWatch line; 30-day retention |
| CloudWatch metrics, API calls, alarms, dashboard | 7.70 | |
| KMS key and requests | 1.90 | 1.00 key + 0.90 for 300,000 requests (S3 bucket keys keep this low) |
| Backups: DynamoDB point-in-time recovery | 2.28 | Inside the DynamoDB line |
| Backups: AWS Backup monthly copies | 3.94 | First year only (the calculator cannot price beyond 365 days) |
| Backups in **year 5** | about 51 | 60 monthly copies, from the price list: DynamoDB 22.91, Aurora at most 27.60. Adds about 47 a month to the average |
| Secrets Manager API calls | 0.50 | Each Data API call reads the secret |

With the year-5 backup growth the average is about **USD 417 a month**, still well inside the budget.

## 2. The three most expensive components

| Rank | Component | Per year | Share | Why | What keeps it down |
|---|---|---:|---:|---|---|
| 1 | Aurora | 2,422.00 | 55 % | Two instances run all year at a 0.5 ACU floor each, at USD 0.20 per ACU-hour, even when idle. It is the price of surviving an AZ loss with a relational database. | Serverless v2; Database Savings Plan (below) |
| 2 | S3 | 576.68 | 13 % | Five years of files (about 8 TB) and tutor downloads | Lifecycle to Deep Archive |
| 3 | CloudFront | 320.48 | 7 % | Every request from Bhutan passes an India edge, which costs more per GB and per request than US edges | Long caching of the app files |

## 3. Service choices compared

Figures for alternatives are calculated from list prices; they are not calculator estimates.

### 3.1 Backend: Lambda, ECS Fargate or EC2 Auto Scaling

| | **Lambda + HTTP API (chosen)** | ECS Fargate + ALB | EC2 Auto Scaling + ALB |
|---|---|---|---|
| Normal month | **15.79** | about 96 (2 × 1 vCPU/2 GB ARM 71.96 + ALB 24.24) | about 86 (2 × t4g.medium 61.90 + ALB 24.24) |
| Exam month | **55.37** | about 120 (4 more tasks for 120 h) | about 106 (4 more instances for 120 h) |
| Year | **269** | about 1,200 | about 1,070 |
| Performance | Scales per request; cold starts and a concurrency quota (see load test) | No cold starts; new tasks take minutes | No cold starts; slowest to scale |
| Resilience | Multi-AZ by default | Needs ≥ 1 task per AZ | Needs ≥ 1 instance per AZ |
| Effort | Low; already built | Container images, load balancer, scaling rules | Highest: patching, AMIs, capacity |

The container and EC2 options would also need a NAT gateway or endpoints again. **Lambda** wins on cost by a factor of four and fits a load that is near zero most nights.

### 3.2 Database: Aurora Serverless v2, provisioned Aurora, RDS Multi-AZ or DynamoDB only

| | **Aurora Serverless v2 (chosen)** | Aurora 2 × db.r6g.large | RDS PostgreSQL Multi-AZ db.t4g.medium | DynamoDB only |
|---|---|---|---|---|
| Normal month | **181.00** | 463.24 | 148.19 instance only, **plus** storage and a network path for Lambda | lowest |
| Performance | Scales 0.5–4 ACU | Large fixed capacity, mostly idle | Burstable; fixed size | Excellent for key lookups; poor for result reports |
| Resilience | Failover typically under 30 s | Same | Failover about 60–120 s | Three AZs, no failover |
| Effort | Data API: no connection pools | Pool management | Lambda back in the VPC, NAT or endpoints, pool limits | Rewrite of marking and result queries |

RDS Multi-AZ looks cheaper on the instance line, but RDS for PostgreSQL has no Data API, so the NAT gateways (86.73) or endpoints (about 57) would return. The total would be higher than Aurora Serverless v2. Answers are already in DynamoDB; Aurora holds only results and submissions.

### 3.3 Private traffic: NAT gateways, VPC endpoints or no VPC

| | NAT gateway per AZ (Assignment 2) | Interface endpoints (3 services × 2 AZs) | **Lambda outside the VPC + Data API (chosen)** |
|---|---|---|---|
| Normal month | 86.73 | about 57 (USD 0.013 per endpoint-hour) + 0.01/GB | **about 0.08** |
| Performance | One hop through NAT | Private path | HTTPS to the AWS API; no VPC network setup |
| Resilience | Good with one per AZ | Good | Nothing zonal to lose |
| Effort | Routes and subnets | One endpoint per service, policies | Smallest template; code uses the Data API |
| Drawback | Hourly charge whether used or not | Not every service has an endpoint | Traffic uses AWS public endpoints (TLS and IAM protected) |

### 3.4 Purchasing: On-Demand, Savings Plans or Reserved Instances

| Option | Applies to | Saving | Decision |
|---|---|---|---|
| On-Demand | everything | – | Use for the first 3 months to measure real capacity |
| [Database Savings Plan](https://aws.amazon.com/savingsplans/database-pricing), 1 year | Aurora Serverless v2 | up to 35 %: about 736 a year if committed to the 175.20 monthly baseline | **Buy after month 3** |
| [Compute Savings Plan](https://aws.amazon.com/blogs/aws/savings-plan-update-save-up-to-17-on-your-lambda-workloads/) | Lambda duration and provisioned concurrency | up to 17 %: under 20 a year | Not worth a commitment |
| Reserved Instance, 1 year, no upfront | provisioned db.r6g.large | 0.313 → 0.2417 per hour: 1,249 a year for two | Rejected: two reserved instances (352.88 a month) still cost more than Serverless |

The Savings Plan is **not** included in the totals above.

### 3.5 Five-year retention: S3 Standard, Intelligent-Tiering or lifecycle to Glacier

Storage only, at the year-5 size of 8,005 GB:

| Option | Monthly | Access to old files | Notes |
|---|---:|---|---|
| All Standard | 200.13 | Instant | Simplest |
| All Standard-IA | 110.47 | Instant | Retrieval fee |
| Intelligent-Tiering | about 49 | Instant (archive tiers off) | Includes about 4 of monitoring for 1.6 M objects |
| **Lifecycle: Standard → IA (30 d) → Glacier IR (180 d) → Deep Archive (1 y) (chosen)** | **29.43** | Instant for 1 year, then hours | Access pattern is known: old exam files are rarely read |

Deep Archive has a 180-day minimum and restores take hours, which is acceptable for appeals and audits of past years.

## 4. Optimisations and their savings

From the Assignment 2 estimates to the revised estimates (both in the calculator):

| # | Optimisation | Normal month before → after | Saving per year | Trade-off |
|---|---|---|---:|---|
| O1 | Provisioned concurrency only on exam days, 25 not 300 | Lambda 453.92 → 5.16 | **5,341.08** | Schedule must follow the exam timetable |
| O2 | Aurora Serverless v2 instead of 2 × db.r6g.large | 463.24 → 181.00 | **3,153.28** | Scale-up delay under sudden load |
| O3 | No NAT gateways (Lambda outside the VPC, Data API) | 86.73 → 0.00 | **1,041.94** | Public AWS endpoints |
| O4 | Monthly AWS Backup copies only; daily recovery by point-in-time recovery | 41.93 → 3.94 | **569.84** | No daily copy in the vault |
| | **Total** | 1,178.77 → 323.05 | **10,106.14 (70 %)** | |

The Assignment 2 design before optimisation ([link](https://calculator.aws/#/estimate?id=ec945c317fcffb110c350966fcec24f7120934ed)):

![Before optimisation](../screenshots/04-calculator-before-optimisation.png)

## 5. Singapore compared with Mumbai

| | Singapore (ap-southeast-1) | Mumbai (ap-south-1) |
|---|---:|---:|
| Normal month, same usage | 323.05 | 302.48 (6.4 % cheaper) |
| Aurora | 181.00 | 163.48 |
| API Gateway | 10.63 | 8.93 |
| S3 | 46.20 | 45.12 |
| CloudWatch | 14.04 | 13.77 |
| Median TCP connect from the student's connection | 81 ms | 54 ms |
| Median TLS handshake complete | 175 ms | 116 ms |

Latency was [measured](../evidence/latency/latency.txt) with 20 new connections to each region's DynamoDB endpoint from a connection on Bhutan time (UTC+6), using [`latency.sh`](../infra/cost/latency.sh). For comparison, N. Virginia was 322 ms. It is one network at one time of day, so treat it as indicative.

**Conclusion.** Mumbai is cheaper and about 27 ms closer. The difference is small for this application: CloudFront ends TLS at a nearby edge, and an autosave every 30 seconds is not sensitive to 27 ms. **Stay in Singapore** as the brief requires; Mumbai is a sound alternative if the university allows its records to be held in India.

## 6. Feasibility verdict

| Question | Verdict | Evidence |
|---|---|---|
| **Budget** (USD 1,000 a month on average) | **Yes** | 369.97 average (37 % of budget); exam month 593.43; about 417 with year-5 backups. The Assignment 2 design fails at 1,209.47. |
| **Peak load** (3,000 starts in 5 minutes) | **Expected yes, not yet proven** | Needs about 110 requests/s and about 22 concurrent executions. The emulator test had no failures up to about 80 requests/s (first 4 minutes, 10,800 requests), then failed when the 2 GB test machine ran out of headroom. [Load test](../infra/load-test/README.md) |
| **RPO** ≤ 5 minutes | **Yes** | 0 measured in all five [failure tests](../infra/failure-tests/README.md). For accidental deletion on AWS, point-in-time recovery can lag about 5 minutes, so there is little margin in that one case. |
| **RTO** ≤ 1 hour | **Yes** within the Region | 1.4 s to 126.5 s measured; real AWS restores take longer but minutes, not hours. **Not** promised for loss of the whole Region. |
| Loss of one AZ | **Yes** | Test F1; every tier spans AZs |
| Files kept 5 years | **Yes** | Lifecycle expiry at 1,830 days; monthly backups 5 years |

**Overall: feasible.** Conditions before the first exam month:
1. Confirm the Lambda concurrency quota is at least 500 (new accounts can start far lower).
2. Run [`peak.mjs`](../infra/load-test/peak.mjs) against real AWS and confirm no errors at the full peak.
3. Move SES out of the sandbox.
4. Open sign-in 30 minutes before each exam.
5. Rehearse a point-in-time restore.

**What could change the numbers:** three times the traffic would add roughly the API Gateway, DynamoDB, CloudFront and Lambda lines twice over (about 112 in a normal month) and stays inside budget. Aurora averaging 4 ACU instead of 1.2 would add about 409 a month; this is the assumption to watch.
