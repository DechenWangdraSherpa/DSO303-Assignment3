// Re-publish a saved run's 10 s datapoints to CloudWatch:  node publish.mjs <label>
import { readFileSync } from 'node:fs';
import { putMetrics } from './lib.mjs';
const s = JSON.parse(readFileSync(new URL(`../../evidence/load-test/${process.argv[2]}-summary.json`, import.meta.url)));
const Dimensions = [{ Name: 'Run', Value: s.label }];
putMetrics('ExamPlatform/LoadTest', s.buckets.flatMap((b) => {
  const Timestamp = new Date(Date.parse(s.startedAt) + b.t * 1000).toISOString();
  return [['Requests', b.requests, 'Count'], ['Errors', b.errors, 'Count'], ['LatencyP95', b.p95, 'Milliseconds'], ['ExecutionEnvironments', b.environments, 'Count']]
    .map(([MetricName, Value, Unit]) => ({ MetricName, Value, Unit, Timestamp, Dimensions }));
}));
console.log('published', s.label, s.buckets.length, 'buckets');
