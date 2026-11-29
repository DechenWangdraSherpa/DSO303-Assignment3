# Load test

The brief's exam peak at full scale: **3,000 students open one exam within 5 minutes**, then each autosaves every 30 seconds. That is 10 opens per second, rising to about 100 autosaves per second, and about 19,400 requests in total.

```bash
export AWS_PROFILE=floci
node infra/load-test/peak.mjs --label my-run            # creates the students, runs, publishes to CloudWatch
node infra/load-test/cloudwatch-report.mjs my-run       # reads the run back from CloudWatch
```

**Environment.** Floci 2.5.0 (local AWS emulator) in a Docker VM with 8 vCPUs and about 1.9 GB of memory; the load generator ran on the same computer. The emulator does not emit `AWS/Lambda` metrics, so the load generator publishes requests, errors, p95 latency and running execution environments to CloudWatch in the namespace `ExamPlatform/LoadTest`. These results show where the design breaks and that the fix works. They are **not** AWS performance figures.

## Bottleneck 1: concurrency ceiling (proven, fixed, re-tested)

![CloudWatch results](../../screenshots/09-load-test-cloudwatch.png)

**Proof** (run `revised-before`, the limits the platform started with):
- Execution environments stop at **10** while errors climb from minute 2 to minute 6.
- **9,563 of 19,489 requests failed (49.07 %)**.
- The emulator logged 8,661 `port pool exhausted` lines ("this is the concurrent-execution ceiling"), exactly the number of HTTP 500 responses ([log extract](../../evidence/load-test/revised-before-emulator-log.txt)).

**Cause.** Each concurrent request needs its own execution environment. Only 10 could exist, and only 4 were kept warm, so every burst destroyed and cold-started environments. On AWS this is the account concurrency quota (new accounts can start very low) plus cold starts.

**Fix.**

| | Before | After | AWS equivalent |
|---|---|---|---|
| Concurrency ceiling | 10 | 24 | Service Quotas increase (L-B99A9384) |
| Environments kept warm | 4 | 16, started before the exam ([`prewarm.mjs`](prewarm.mjs)) | Scheduled provisioned concurrency (25 in the template) |
| Client | retries on next tick | backoff with jitter, offset autosave timers | – |

The emulator settings are `A3_LAMBDA_MAX_PORT` and `A3_WARM_PER_FUNCTION` in [`docker-compose.yml`](../floci/docker-compose.yml). The browser retry is not exercised by the load generator.

**Re-test** (run `revised-after`, identical load):
- **Zero errors for the first 4 minutes** (10,800 requests, up to about 80 requests/s), p95 47–75 ms. Before the fix, errors began in minute 2.
- Errors overall fell from **49.07 % to 26.61 %**.
- Errors returned in minutes 5 and 6. This is bottleneck 2.

## Bottleneck 2: the test machine itself (observed)

Two attempts to remove the remaining errors by adding environments made things **worse**:

| Run | Ceiling / warm | Failed | What happened |
|---|---|---:|---|
| `revised-before` | 10 / 4 | 49.07 % | Ceiling reached |
| `revised-after` | 24 / 16 | **26.61 %** | Clean until about 240 s |
| `revised-after-pc24` | 32 / 24 | 49.66 % | Errors from about 210 s; p50 rose to 563 ms |

The VM already had 596 MB in swap with 24 environments warm and before the run started. More environments mean more memory, so requests slow down, which needs even more environments. On AWS each environment has its own memory, so this limit does not carry over; it does mean **the full peak is not yet proven** and the test must be repeated on AWS before exam month.

## Earlier runs on the Assignment 2 design

The same test on the unchanged Assignment 2 stack showed the same first bottleneck.

| Run | Ceiling / warm | Failed | Note |
|---|---|---:|---|
| `baseline-peak` | 10 / 4 | 41.91 % | 7,560 HTTP 500 = 7,560 log lines |
| `retest1-ceiling100` | 100 / 4 | 92.39 % | **A bad fix:** raising the ceiling alone caused a cold-start storm and the emulator was killed for running out of memory ([events](../../evidence/load-test/retest1-ceiling100-docker-events.txt)) |
| `retest2-warm16` | 24 / 16 | 22.56 % | Clean for 4 minutes |

Lesson carried into the design: raise the quota **and** pre-warm; never only one.

## Two more bottlenecks, reasoned

These were not load-tested.

### Bottleneck 3: SES sending rate when results are released

A tutor releases 3,000 results with one click, which queues 3,000 emails. A new SES account is in the sandbox: **200 messages a day**, verified recipients only. With production access there is still a per-second sending rate. Unlimited workers would be throttled, retried five times and land in the dead-letter queue.
**Mitigation:** request production access; the notify event source mapping is capped at 2 environments sending 1 message at a time (in the template); alarm on the dead-letter queue.
**How to prove it:** release 3,000 results on AWS and watch `AWS/SES Send` and the queue's `ApproximateAgeOfOldestMessage`.

### Bottleneck 4: Cognito sign-in rate

Opening the exam needs a token. The default quota for the `UserAuthentication` category is **120 requests per second**. 3,000 sign-ins over 5 minutes is only 10 per second, but if most students sign in during the first 30 seconds it is about 100, close to the limit.
**Mitigation:** open sign-in 30 minutes early (tokens last 4 hours); the app should retry throttled sign-ins with backoff (not yet built for sign-in); request a quota increase for exam weeks.
**How to prove it:** watch `AWS/Cognito SignInThrottles` during a sign-in test.

**Also watched:** marking drains about 8 submissions a second on the emulator (300 in 37.6 s, [test F4](../failure-tests/README.md)). At that rate 3,000 submissions take about 6 minutes, which is acceptable because results are released later.

## Capacity needed on AWS

Concurrency = requests per second × seconds per request. At about 110 requests/s: 0.06 s typical gives 7; 0.2 s pessimistic gives **22**. The template provisions **25** on exam days and alarms at 400 concurrent executions.
