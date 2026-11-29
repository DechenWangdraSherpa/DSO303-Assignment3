# Failure test scenarios

Five failures injected into the running stack, each measured against **RPO ≤ 5 min** and **RTO ≤ 1 h**.
The stack ran on the Floci AWS emulator (see [the limits](#what-the-emulator-cannot-show)), so the times show that each recovery path works; they are not AWS service timings.

```bash
export AWS_PROFILE=floci
node infra/failure-tests/run.mjs az-loss        # or db-outage | data-deletion | worker-outage | file-deletion
```

Each run writes a timeline to [`evidence/failure-tests/`](../../evidence/failure-tests/).

## Results

| # | Scenario | Data lost (RPO) | Time to recover (RTO) | Targets | Evidence |
|---|---|---|---|---|---|
| F1 | Availability Zone of the database writer lost | 0 | 1.4 s | Met | [log](../../evidence/failure-tests/az-loss.log), [screenshot](../../screenshots/05-failure-f1-az-loss.png) |
| F2 | Whole database unreachable | 0 | 46.3 s (45 s of it deliberate) | Met | [log](../../evidence/failure-tests/db-outage.log), [screenshot](../../screenshots/06-failure-f2-database-loss.png) |
| F3 | 40 students' answers deleted by a script | 0 | 104.5 s | Met | [log](../../evidence/failure-tests/data-deletion.log), [screenshot](../../screenshots/07-failure-f3-data-recovery.png) |
| F4 | Marking worker down at the end of an exam | 0 | 126.5 s (80 s of it deliberate) | Met | [log](../../evidence/failure-tests/worker-outage.log), [screenshot](../../screenshots/08-failure-f4-marking-worker.png) |
| F5 | A submitted file deleted | 0 | 3.3 s | Met | [log](../../evidence/failure-tests/file-deletion.log) |

## F1 — Loss of an Availability Zone

| | |
|---|---|
| Injection | `rds failover-db-cluster` to the reader in the other AZ, during one autosave and one Aurora read per second |
| Expected impact | Aurora refuses connections for up to about 30 s while the reader is promoted. Autosaves are unaffected (DynamoDB spans three AZs). Lambda is not in the VPC, so no compute is tied to the lost zone. |
| Measured | New writer after 1.4 s. 30 autosaves and 30 reads after the failure, none failed. Last acknowledged answer `draft 45` = stored answer. |
| Likely solution / control | Keep the reader in a second AZ (never remove it to save money). The API retries Data API calls with backoff and jitter ([`lib.mjs`](../../app/functions/src/lib.mjs)). On AWS, rehearse with the FIS action `aws:rds:failover-db-cluster`. |

## F2 — Total database loss

| | |
|---|---|
| Injection | The database container is stopped for 45 s: both writer and reader are gone |
| Expected impact | Tutor dashboard, result release and marking fail. Exams continue, because opening, autosaving and submitting never touch Aurora. |
| Measured | 47 autosaves, none failed. 45 of 47 Aurora reads returned HTTP 500 (46.1 s outage). First good read 1 s after restart. A submission made during the outage returned HTTP 202 and was marked 142 s after restart. Committed rows intact. |
| Likely solution | Real loss of the cluster: restore to a point in time (35 days kept) into a new cluster and repoint `DB_CLUSTER_ARN`, about 15–30 min. The 142 s marking delay is the SQS visibility timeout (180 s) running out before the retry; it is acceptable because results are released later by a tutor. |

## F3 — Answers deleted by mistake

| | |
|---|---|
| Injection | A script deletes the attempt items of 40 students after they stop typing |
| Expected impact | Multi-AZ replication does **not** help: the delete is replicated too. Only a backup can recover. |
| Measured | `restore-table-to-point-in-time` to 2 s before the first delete, then the missing items copied back. 40 of 40 recovered with the exact last acknowledged answer. 104.5 s from the first delete to full recovery, of which restore and copy-back took 78.8 s. |
| Likely solution | Point-in-time recovery stays on (35 days). Deletion protection on both tables. No IAM principal used by the app has `dynamodb:DeleteItem`. On AWS the newest restorable time can be several minutes old and a restore takes far longer than here, so practise it before exam month. |

## F4 — Marking worker outage

| | |
|---|---|
| Injection | The marker's event source mapping is disabled, then 300 students submit |
| Expected impact | Students notice nothing (HTTP 202). Marks are delayed. Nothing is lost while messages stay within the queue's retention (4 days by default, 14 in the dead-letter queue). |
| Measured | 300 of 300 submissions accepted; queue depth held at 300; after re-enabling, all 300 marked in 37.6 s; dead-letter queue empty. CloudWatch `AWS/SQS ApproximateNumberOfMessagesVisible`: 300, then 180. |
| Likely solution | Keep the dead-letter queue alarm. Add an alarm on `ApproximateAgeOfOldestMessage` > 10 min during exams. Redrive the dead-letter queue after fixing the worker. |

## F5 — Submitted file deleted

| | |
|---|---|
| Injection | `s3api delete-object` on an uploaded 2 MB PDF |
| Expected impact | The file disappears from listings; the bytes remain as an older version. |
| Measured | Delete marker removed, file downloaded, SHA-256 identical. 3.3 s. |
| Likely solution | Versioning on (noncurrent versions kept 90 days). Only an administrator role may delete versions; consider S3 Object Lock if the university needs records that cannot be altered. |

## What the emulator cannot show

- Failover is almost instant. AWS documents Aurora failover as typically under 30 s.
- Both Aurora instances are reported in one AZ, although the template places them in two. The writer/reader switch is real API state; a zone does not physically fail.
- A point-in-time restore of a small table is quick. On AWS it takes minutes at least.
- Loss of the whole Region was not tested. It is an accepted risk (single point of failure 7 in the [architecture](../../architecture/README.md)).
