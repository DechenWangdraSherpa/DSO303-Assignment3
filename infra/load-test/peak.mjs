// Exam-start peak: N students open one exam spread over W seconds, then autosave every I seconds.
//   node peak.mjs --label baseline [--students 3000 --window 300 --interval 30 --hold 30]
// Open-loop (arrivals do not wait for responses), like real students. Results: CSV + JSON in
// evidence/load-test/, and per-10 s datapoints in CloudWatch namespace ExamPlatform/LoadTest.
import { execSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { students, call, sleep, percentile, putMetrics, aws, out, EXAM } from './lib.mjs';

const args = Object.fromEntries(process.argv.slice(2).join(' ').split('--').filter(Boolean).map((a) => a.trim().split(' ')));
const label = args.label || 'run';
const N = Number(args.students || 3000), W = Number(args.window || 300), I = Number(args.interval || 30), HOLD = Number(args.hold || 30);
const dir = new URL('../../evidence/load-test/', import.meta.url).pathname;
mkdirSync(dir, { recursive: true });

console.log(`[${label}] preparing ${N} student accounts ...`);
const users = await students(N);
console.log(`[${label}] clearing previous attempts ...`);
for (let i = 0; i < users.length; i += 25) {
  const batch = users.slice(i, i + 25).map((u) => ({ DeleteRequest: { Key: { studentId: { S: u.username }, examId: { S: EXAM } } } }));
  await fetch('http://localhost:4566/', { method: 'POST', headers: { 'content-type': 'application/x-amz-json-1.0', 'x-amz-target': 'DynamoDB_20120810.BatchWriteItem', authorization: 'AWS4-HMAC-SHA256 Credential=test/20260101/ap-southeast-1/dynamodb/aws4_request, SignedHeaders=host, Signature=0' }, body: JSON.stringify({ RequestItems: { [out.AttemptsTable]: batch } }) });
}

const rows = [];
const environments = [];
const start = Date.now(), end = start + (W + HOLD) * 1000;
const record = async (op, p) => { const t = Date.now(); const r = await p; rows.push({ t: (t - start) / 1000, op, status: r.status, ms: r.ms }); return r; };

const student = async (u, i) => {
  await sleep((i * W * 1000) / N);
  await record('open', call('GET', `/exams/${EXAM}`, u.token));
  const pending = [];
  for (let n = 1, at = Date.now() + I * 1000; at < end; n++, at += I * 1000) {
    await sleep(at - Date.now());
    pending.push(record('autosave', call('PUT', `/exams/${EXAM}/autosave`, u.token, { answers: { q1: 'B', q5: `draft ${n}` } })));
  }
  await Promise.all(pending);
};

const fn = process.env.STACK ? `${process.env.STACK}-exam-api` : 'exams-prod-exam-api';
const sampler = setInterval(() => {
  const n = execSync("docker ps --format '{{.Names}}'", { encoding: 'utf8' }).split('\n').filter((x) => x.includes(fn)).length;
  environments.push({ t: (Date.now() - start) / 1000, n });
}, 5000);
const ticker = setInterval(() => {
  const s = (Date.now() - start) / 1000, recent = rows.filter((r) => r.t > s - 30);
  const bad = recent.filter((r) => r.status !== 200).length;
  console.log(`[${label}] t=${s.toFixed(0).padStart(3)}s done=${rows.length} last30s=${recent.length} errors=${bad} environments=${environments.at(-1)?.n ?? '-'}`);
}, 30_000);

console.log(`[${label}] start ${new Date(start).toISOString()}: ${N} students over ${W}s, autosave every ${I}s`);
await Promise.all(users.map(student));
clearInterval(sampler); clearInterval(ticker);

const summarise = (set) => {
  const ms = set.map((r) => r.ms).sort((a, b) => a - b);
  const errors = set.filter((r) => r.status !== 200).length;
  return { requests: set.length, errors, errorPct: +((100 * errors) / (set.length || 1)).toFixed(2), p50: Math.round(percentile(ms, 50)), p95: Math.round(percentile(ms, 95)), p99: Math.round(percentile(ms, 99)), max: Math.round(ms.at(-1) || 0) };
};
const statuses = rows.reduce((m, r) => ((m[r.status] = (m[r.status] || 0) + 1), m), {});
const summary = { label, startedAt: new Date(start).toISOString(), students: N, windowSeconds: W, autosaveSeconds: I, overall: summarise(rows), open: summarise(rows.filter((r) => r.op === 'open')), autosave: summarise(rows.filter((r) => r.op === 'autosave')), statuses, maxEnvironments: Math.max(0, ...environments.map((e) => e.n)) };

const buckets = [];
for (let b = 0; b * 10 < W + HOLD; b++) {
  const set = rows.filter((r) => r.t >= b * 10 && r.t < b * 10 + 10);
  if (set.length) buckets.push({ t: b * 10, ...summarise(set), environments: Math.max(0, ...environments.filter((e) => e.t >= b * 10 && e.t < b * 10 + 10).map((e) => e.n)) });
}
writeFileSync(`${dir}${label}-requests.csv`, 'seconds,operation,status,latency_ms\n' + rows.map((r) => `${r.t.toFixed(2)},${r.op},${r.status},${r.ms.toFixed(0)}`).join('\n') + '\n');
writeFileSync(`${dir}${label}-summary.json`, JSON.stringify({ ...summary, buckets }, null, 2));

const Dimensions = [{ Name: 'Run', Value: label }];
const data = buckets.flatMap((b) => {
  const Timestamp = new Date(start + b.t * 1000).toISOString();
  return [['Requests', b.requests, 'Count'], ['Errors', b.errors, 'Count'], ['LatencyP95', b.p95, 'Milliseconds'], ['ExecutionEnvironments', b.environments, 'Count']]
    .map(([MetricName, Value, Unit]) => ({ MetricName, Value, Unit, Timestamp, Dimensions }));
});
putMetrics('ExamPlatform/LoadTest', data);
console.log(JSON.stringify(summary, null, 2));
