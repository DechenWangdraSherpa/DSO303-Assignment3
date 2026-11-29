// Read every run back FROM CloudWatch (GetMetricStatistics) and save it as evidence.
import { readFileSync, writeFileSync } from 'node:fs';
import { awsJson } from './lib.mjs';
const dir = new URL('../../evidence/load-test/', import.meta.url).pathname;
const runs = process.argv.slice(2);
const result = {};
for (const run of runs) {
  const s = JSON.parse(readFileSync(`${dir}${run}-summary.json`));
  const start = Date.parse(s.startedAt);
  const get = (name, stat) => awsJson('cloudwatch', 'get-metric-statistics', '--namespace', 'ExamPlatform/LoadTest', '--metric-name', name,
    '--dimensions', `Name=Run,Value=${run}`, '--start-time', new Date(start - 60_000).toISOString(), '--end-time', new Date(start + 600_000).toISOString(),
    '--period', '60', '--statistics', stat).Datapoints.sort((a, b) => a.Timestamp.localeCompare(b.Timestamp)).map((d) => d[stat]);
  result[run] = { Requests: get('Requests', 'Sum'), Errors: get('Errors', 'Sum'), LatencyP95: get('LatencyP95', 'Maximum'), ExecutionEnvironments: get('ExecutionEnvironments', 'Maximum') };
  console.log(`\nCloudWatch  ExamPlatform/LoadTest  Run=${run}  (period 60 s)`);
  console.log('minute | requests (Sum) | errors (Sum) | p95 ms (Max) | environments (Max)');
  result[run].Requests.forEach((r, i) => console.log(`${String(i + 1).padStart(6)} | ${String(r).padStart(14)} | ${String(result[run].Errors[i]).padStart(12)} | ${String(result[run].LatencyP95[i]).padStart(12)} | ${String(result[run].ExecutionEnvironments[i]).padStart(18)}`));
  console.log(`total: ${s.overall.requests} requests, ${s.overall.errors} failed (${s.overall.errorPct} %), p50 ${s.overall.p50} ms, p95 ${s.overall.p95} ms`);
}
writeFileSync(`${dir}cloudwatch-export.json`, JSON.stringify(result, null, 2));
