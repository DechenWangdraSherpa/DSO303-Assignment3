# Revised architecture

![Revised architecture](architecture.png)

Source: [`diagram.py`](diagram.py) (`python diagram.py` redraws the SVG and PNG). Infrastructure as code: [`exam-platform.yaml`](../infra/cloudformation/exam-platform.yaml).

## How it handles the two load profiles

| | Normal month (300–500 users) | Exam month (3,000 starts in 5 min) |
|---|---|---|
| Compute | Lambda on demand | + 25 provisioned environments, only on exam days |
| Exam traffic | DynamoDB on demand | same; about 110 requests/s at the peak |
| Database | Aurora at about 0.6 ACU per instance | scales up to 4 ACU per instance |
| Marking and email | SQS, workers capped | the queue absorbs the submit burst |

## Single points of failure

Numbers match the badges on the diagram.

| # | Single point of failure | Removed or accepted | How, and evidence |
|---|---|---|---|
| 1 | Database writer | **Removed** | Reader in a second AZ with automatic failover. [Test F1](../infra/failure-tests/README.md) |
| 2 | Compute and outbound network of one AZ | **Removed** | Lambda is not in the VPC, so AWS runs it across AZs and there is no NAT gateway to lose |
| 3 | Concurrency ceiling | **Removed** for the exam peak | Warm capacity before exams, quota alarm at 400, browser retries with jitter. [Load test](../infra/load-test/README.md) |
| 4 | Marking worker | **Removed** | Submissions wait in SQS; dead-letter queue. Test F4 |
| 5 | A faulty write or delete of answers | **Removed** | Point-in-time recovery, deletion protection. Test F3 |
| 6 | A deleted submission file | **Removed** | S3 versioning. Test F5 |
| 7 | One Region | Accepted | A second Region would roughly double the database cost for a risk well inside 99.9 %. Recovery is by redeploying from code and restoring backups; the 1 h RTO is **not** promised for a Region outage. |
| 8 | One Cognito user pool | Accepted | Managed multi-AZ service. Tokens last 4 h, so students who signed in before an exam can finish it. Open sign-in 30 minutes early. |
| 9 | One KMS key | Accepted | Losing it would make every store unreadable. Deletion has a mandatory waiting period; only the account administrator may schedule it. |
| 10 | One WAF web ACL | Accepted | A bad rule could block everyone. New rules run in count mode first; no rule changes during exam weeks. |
| 11 | SES sender in one Region | Accepted | Email is not needed to sit an exam. Messages stay queued and are retried. |
| 12 | One CI/CD runner | Accepted | `scripts/deploy.sh` deploys from any machine with credentials. |

## Change log against Assignment 2

| # | Assignment 2 | Assignment 3 | Why (finding) | Trade-off accepted |
|---|---|---|---|---|
| C1 | Region `us-east-1` | `ap-southeast-1` | Required by the brief; median connect time 81 ms against 322 ms ([measured](../evidence/latency/latency.txt)) | Mumbai is closer still (54 ms) |
| C2 | Aurora: 2 × `db.r6g.large`, always on | Aurora Serverless v2, 0.5–4 ACU, writer + reader | Largest cost in the old design; the database is idle most of the year ([cost report](../docs/cost-report.md)) | Scale-up takes a little time under a sudden burst |
| C3 | Lambda in VPC, 2 NAT gateways, public and app subnets, 2 gateway endpoints | Lambda outside the VPC; Aurora reached through the **RDS Data API** | NAT gateways cost money every hour for very little traffic | One more AWS API in the database path (USD 0.42 per million calls) |
| C4 | 300 provisioned environments every weekday, all year | 25, only on exam days | Little's law: about 110 req/s × 0.2 s ≈ 22 concurrent | The schedule must follow the exam timetable |
| C5 | Daily **and** monthly AWS Backup copies | Monthly only (5 years); daily recovery by native point-in-time recovery | Daily DynamoDB copies are full copies and duplicated PITR | No separate daily copy in the vault |
| C6 | Log retention 90 days | 30 days, declared for every function | Hidden cost; audit trail is still kept 5 years by CloudTrail | Older application logs are gone |
| C7 | `pg` connection pool in the functions | Data API with retry and backoff | Follows from C3; no connection exhaustion | None found in tests |
| C8 | Marker handles a batch one message at a time | Batch processed in parallel, exam paper cached, mapping capped at 10 | Submit burst at the end of an exam | – |
| C9 | Notifier unlimited | Mapping capped at 2 environments, 1 message each | SES sending-rate quota when 3,000 results are released | Emails go out over a few minutes |
| C10 | No client retry policy | Backoff with jitter; autosave timers start at random offsets | Load test: requests fail when the ceiling is hit | – |
| C11 | No concurrency alarm | Alarm on `ConcurrentExecutions` | Load test: concurrency was the first limit | – |
| C12 | – | DynamoDB deletion protection | Failure test F3 | Must be switched off before tear-down |

Unchanged: CloudFront, WAF, Route 53, API Gateway, Cognito, DynamoDB tables, S3 lifecycle (5 years), SQS, SES, KMS, Secrets Manager, CloudTrail.

**Considered and rejected:** removing the Aurora reader (saves the most, but breaks the AZ-loss target); one shared NAT gateway (a new single point of failure); Lambda Function URLs instead of API Gateway (loses the managed JWT check and throttling).
