// Failure tests against the running stack, each measured against RPO <= 5 min and RTO <= 1 h.
//   node run.mjs az-loss | db-outage | data-deletion | worker-outage | file-deletion
// Each run prints a timeline and writes evidence/failure-tests/<name>.{log,json}.
import { execSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { students, call, cognito, pool, sleep, aws, awsJson, out, PASSWORD, EXAM } from '../load-test/lib.mjs';

const RPO_TARGET = 300, RTO_TARGET = 3600; // seconds, from the brief
const name = process.argv[2];
const dir = new URL('../../evidence/failure-tests/', import.meta.url).pathname;
mkdirSync(dir, { recursive: true });
const lines = [];
const stamp = () => new Date().toISOString().slice(11, 23);
const say = (m) => { lines.push(m); console.log(m); };
const at = (m) => say(`${stamp()}  ${m}`);
const head = (m) => say(`\n== ${m}`);
const secs = (ms) => +(ms / 1000).toFixed(1);
const rds = (...a) => awsJson('rds', ...a);
const cluster = () => rds('describe-db-clusters', '--db-cluster-identifier', out.AuroraClusterId).DBClusters[0];
const writer = () => cluster().DBClusterMembers.find((m) => m.IsClusterWriter).DBInstanceIdentifier;
const sql = (statement) => awsJson('rds-data', 'execute-statement', '--resource-arn', out.AuroraClusterArn, '--secret-arn',
  awsJson('secretsmanager', 'describe-secret', '--secret-id', 'exams-prod/aurora/master').ARN, '--database', 'exams', '--sql', statement);
const tutor = async () => (await cognito('InitiateAuth', { AuthFlow: 'USER_PASSWORD_AUTH', ClientId: out.UserPoolClientId, AuthParameters: { USERNAME: 'tutor1', PASSWORD } })).AuthenticationResult.IdToken;

async function freshStudents(n, prefix) {
  const s = await students(n, prefix);
  for (const u of s) aws('dynamodb', 'delete-item', '--table-name', out.AttemptsTable, '--key', JSON.stringify({ studentId: { S: u.username }, examId: { S: EXAM } }));
  await pool(s, 5, (u) => call('GET', `/exams/${EXAM}`, u.token));
  return s;
}

/** Background traffic: an autosave (DynamoDB path) and a tutor read (Aurora path) every second. */
async function traffic() {
  const [student] = await freshStudents(1, 'ft');
  const token = await tutor();
  await call('GET', '/submissions', token);
  const log = { save: [], read: [] };
  let running = true, n = 0, acked = 0;
  const loop = async (kind, fn) => {
    const inflight = [];
    while (running) {
      const t = Date.now();
      inflight.push(fn().then((r) => log[kind].push({ t, done: Date.now(), ok: r.status === 200, status: r.status, n: r.n })));
      await sleep(1000);
    }
    await Promise.all(inflight);
  };
  const loops = [
    loop('save', async () => { const v = ++n; const r = await call('PUT', `/exams/${EXAM}/autosave`, student.token, { answers: { q5: `draft ${v}` } }); if (r.status === 200) acked = Math.max(acked, v); return { ...r, n: v }; }),
    loop('read', () => call('GET', '/submissions', token)),
  ];
  return {
    log, student,
    async stop() {
      running = false; await Promise.all(loops);
      const item = awsJson('dynamodb', 'get-item', '--table-name', out.AttemptsTable, '--consistent-read', '--key', JSON.stringify({ studentId: { S: student.username }, examId: { S: EXAM } })).Item;
      return { acked, stored: Number(item.answers.M.q5.S.split(' ')[1]) };
    },
  };
}
/** Longest stretch in which requests of one kind failed (first failure -> next success). */
function outage(entries, since) {
  const set = entries.filter((e) => e.t >= since).sort((a, b) => a.t - b.t);
  const failed = set.filter((e) => !e.ok);
  if (!failed.length) return { total: set.length, failed: 0, seconds: 0, slowest: secs(Math.max(0, ...set.map((e) => e.done - e.t))) };
  const lastBad = failed.at(-1);
  const recovered = set.find((e) => e.ok && e.t > lastBad.t);
  return { total: set.length, failed: failed.length, seconds: secs((recovered?.done ?? Date.now()) - failed[0].t), slowest: secs(Math.max(...set.map((e) => e.done - e.t))), codes: [...new Set(failed.map((e) => e.status))] };
}
const report = (label, o) => say(`  ${label.padEnd(28)} ${o.total} requests, ${o.failed} failed, outage ${o.seconds} s, slowest ${o.slowest} s${o.failed ? ` (HTTP ${o.codes.join('/')})` : ''}`);

function verdict({ rpo, rto, note }) {
  head('Result against the targets');
  say(`  RPO measured ${rpo} s   target <= ${RPO_TARGET} s   ${rpo <= RPO_TARGET ? 'MET' : 'MISSED'}`);
  say(`  RTO measured ${rto} s   target <= ${RTO_TARGET} s   ${rto <= RTO_TARGET ? 'MET' : 'MISSED'}`);
  if (note) say(`  ${note}`);
}

const scenarios = {
  async 'az-loss'() {
    head('F1 Loss of the Availability Zone that holds the Aurora writer');
    const before = writer(); at(`writer: ${before}`);
    const t = await traffic(); at('traffic started: 1 autosave + 1 Aurora read per second');
    await sleep(15_000);
    const failAt = Date.now(); at('FAILURE: writer AZ lost -> failover-db-cluster to the other AZ');
    aws('rds', 'failover-db-cluster', '--db-cluster-identifier', out.AuroraClusterId, '--target-db-instance-identifier', 'exams-prod-aurora-reader-b');
    while (writer() === before) await sleep(500);
    const promoted = Date.now(); at(`new writer: ${writer()} (${secs(promoted - failAt)} s after the failure)`);
    await sleep(30_000);
    const data = await t.stop();
    head('Measurements');
    const s = outage(t.log.save, failAt), r = outage(t.log.read, failAt);
    report('autosave (DynamoDB)', s); report('tutor read (Aurora)', r);
    say(`  last acknowledged autosave: draft ${data.acked}; stored: draft ${data.stored}`);
    aws('rds', 'failover-db-cluster', '--db-cluster-identifier', out.AuroraClusterId, '--target-db-instance-identifier', before);
    at(`recovery: writer failed back to ${writer()}`);
    verdict({ rpo: data.stored >= data.acked ? 0 : data.acked - data.stored, rto: Math.max(r.seconds, secs(promoted - failAt)), note: 'Emulator promotion is near-instant; AWS quotes typically < 30-60 s for Aurora failover.' });
    return { autosave: s, auroraRead: r, promotionSeconds: secs(promoted - failAt), ...data };
  },

  async 'db-outage'() {
    head('F2 Total loss of the database (both Aurora instances unreachable)');
    const container = execSync("docker ps --format '{{.Names}}' | grep '^floci-aws-a3-rds-cluster'", { encoding: 'utf8' }).trim();
    const rows = () => Number(sql('SELECT count(*) FROM results').records[0][0].longValue);
    const [late] = await freshStudents(1, 'fdb');
    sql("DELETE FROM results WHERE student_id LIKE 'fdb%'");
    const committed = rows(); at(`rows committed in results before the failure: ${committed}`);
    const t = await traffic(); at('traffic started');
    await sleep(10_000);
    const failAt = Date.now(); at(`FAILURE: database stopped (docker stop ${container.slice(0, 40)}...)`);
    execSync(`docker stop ${container}`);
    await sleep(5_000);
    const sub = await call('POST', `/exams/${EXAM}/submit`, late.token, { answers: { q1: 'Presigned URL / POST' } });
    at(`student submits while the database is down -> HTTP ${sub.status} (queued in SQS)`);
    await sleep(40_000);
    const restoreAt = Date.now(); at('restore: database started');
    execSync(`docker start ${container}`);
    let first;
    while (!(first = t.log.read.find((e) => e.ok && e.t >= restoreAt))) await sleep(500);
    at(`first successful Aurora read ${secs(first.done - restoreAt)} s after the restore started`);
    const data = await t.stop();
    let marked = false;
    while (!marked && Date.now() - restoreAt < 600_000) {
      try { marked = Number(sql(`SELECT count(*) FROM results WHERE student_id='${late.username}'`).records[0][0].longValue) === 1; } catch { /* still starting */ }
      if (!marked) await sleep(5_000);
    }
    const markedAt = Date.now();
    at(marked ? `submission made during the outage is marked (SQS redelivery) ${secs(markedAt - restoreAt)} s after restore` : 'submission NOT marked within 600 s');
    head('Measurements');
    const s = outage(t.log.save, failAt), r = outage(t.log.read, failAt);
    report('autosave (DynamoDB)', s); report('tutor read (Aurora)', r);
    say(`  results rows before: ${committed}; after restore (excluding the new one): ${rows() - (marked ? 1 : 0)}`);
    say(`  last acknowledged autosave: draft ${data.acked}; stored: draft ${data.stored}`);
    verdict({ rpo: rows() - (marked ? 1 : 0) >= committed && data.stored >= data.acked && marked ? 0 : NaN, rto: secs(first.done - failAt), note: 'RTO here includes the 45 s during which the database was deliberately left down.' });
    return { autosave: s, auroraRead: r, restoreToFirstReadSeconds: secs(first.done - restoreAt), delayedMarkSeconds: marked ? secs(markedAt - restoreAt) : null, ...data };
  },

  async 'data-deletion'() {
    head('F3 Answers deleted by a faulty script -> DynamoDB point-in-time recovery');
    const s = await freshStudents(40, 'fdel');
    const acked = new Map();
    let running = true;
    const typing = (async () => {
      for (let v = 1; running; v++) {
        await pool(s, 10, async (u) => { const r = await call('PUT', `/exams/${EXAM}/autosave`, u.token, { answers: { q5: `draft ${v}` } }); if (r.status === 200) acked.set(u.username, { v, at: Date.parse(r.json.savedAt) }); });
        await sleep(2_000);
      }
    })();
    at('40 students are autosaving'); await sleep(15_000);
    running = false; await typing;
    const lastWrite = Math.max(...[...acked.values()].map((a) => a.at));
    await sleep(4_000);
    const failAt = Date.now(); at(`FAILURE: script deletes all 40 attempts (last good write ${secs(failAt - lastWrite)} s earlier)`);
    const key = (u) => ({ studentId: { S: u.username }, examId: { S: EXAM } });
    await pool(s, 1, (u) => aws('dynamodb', 'delete-item', '--table-name', out.AttemptsTable, '--key', JSON.stringify(key(u))));
    const get = (table, u) => awsJson('dynamodb', 'get-item', '--table-name', table, '--consistent-read', '--key', JSON.stringify(key(u)))?.Item;
    const detectAt = Date.now(); at(`script finished; items left for these students: ${s.filter((u) => get(out.AttemptsTable, u)).length}`);
    const restoreTime = new Date(failAt - 2_000).toISOString().replace(/\.\d+Z$/, 'Z');
    const target = `exams-prod-attempts-restore-${Date.now()}`;
    at(`restore-table-to-point-in-time to ${restoreTime} -> ${target}`);
    aws('dynamodb', 'restore-table-to-point-in-time', '--source-table-name', out.AttemptsTable, '--target-table-name', target, '--restore-date-time', restoreTime);
    while (awsJson('dynamodb', 'describe-table', '--table-name', target).Table.TableStatus !== 'ACTIVE') await sleep(1000);
    at('restored table is ACTIVE; copying the missing items back');
    let copied = 0, matching = 0;
    for (const u of s) {
      const item = get(target, u);
      if (!item) continue;
      aws('dynamodb', 'put-item', '--table-name', out.AttemptsTable, '--item', JSON.stringify(item), '--condition-expression', 'attribute_not_exists(studentId)');
      copied++;
    }
    const doneAt = Date.now(); at(`copied ${copied} items back`);
    for (const u of s) if (get(out.AttemptsTable, u)?.answers.M.q5.S === `draft ${acked.get(u.username).v}`) matching++;
    head('Measurements');
    say(`  attempts recovered with the exact last acknowledged answer: ${matching} / ${s.length}`);
    say(`  from first delete to full recovery: ${secs(doneAt - failAt)} s, of which restore + copy-back: ${secs(doneAt - detectAt)} s`);
    aws('dynamodb', 'delete-table', '--table-name', target);
    verdict({ rpo: matching === s.length ? 0 : secs(failAt - lastWrite), rto: secs(doneAt - failAt), note: 'On AWS a PITR restore takes minutes to hours and grows with table size; LatestRestorableTime lags about 5 minutes.' });
    return { students: s.length, matching, failureToRecoverySeconds: secs(doneAt - failAt), restoreSeconds: secs(doneAt - detectAt) };
  },

  async 'worker-outage'() {
    head('F4 Marking worker unavailable at the end of an exam');
    const s = await freshStudents(300, 'fwk');
    sql("DELETE FROM results WHERE student_id LIKE 'fwk%'");
    const mapping = awsJson('lambda', 'list-event-source-mappings', '--function-name', 'exams-prod-marker').EventSourceMappings[0].UUID;
    const queue = out.MarkingQueueUrl;
    const depth = () => { const a = awsJson('sqs', 'get-queue-attributes', '--queue-url', queue, '--attribute-names', 'All').Attributes; return Number(a.ApproximateNumberOfMessages) + Number(a.ApproximateNumberOfMessagesNotVisible); };
    const marked = () => Number(sql("SELECT count(*) FROM results WHERE student_id LIKE 'fwk%'").records[0][0].longValue);
    const failAt = Date.now(); at('FAILURE: marker event source mapping disabled');
    aws('lambda', 'update-event-source-mapping', '--uuid', mapping, '--no-enabled');
    await sleep(5_000);
    const res = await pool(s, 15, (u) => call('POST', `/exams/${EXAM}/submit`, u.token, { answers: { q1: 'Presigned URL / POST' } }));
    at(`300 students submit: ${res.filter((r) => r.status === 202).length} x HTTP 202`);
    at(`marking queue depth: ${depth()}   results marked: ${marked()}`);
    await sleep(75_000);
    at(`75 s later, queue depth: ${depth()} (nothing is lost while the worker is down)`);
    const restoreAt = Date.now(); at('restore: mapping enabled again');
    aws('lambda', 'update-event-source-mapping', '--uuid', mapping, '--enabled');
    let n = 0, last = -1;
    while ((n = marked()) < 300 && Date.now() - restoreAt < 900_000) { if (n !== last) at(`marked ${n}/300, queue ${depth()}`); last = n; await sleep(10_000); }
    const doneAt = Date.now(); at(`marked ${n}/300`);
    head('Measurements');
    say(`  submissions accepted: 300; marked after recovery: ${n}; dead-letter queue: ${awsJson('sqs', 'get-queue-attributes', '--queue-url', queue.replace(/marking$/, 'marking-dlq'), '--attribute-names', 'ApproximateNumberOfMessages').Attributes.ApproximateNumberOfMessages}`);
    say(`  backlog drained ${secs(doneAt - restoreAt)} s after the worker came back`);
    const cw = awsJson('cloudwatch', 'get-metric-statistics', '--namespace', 'AWS/SQS', '--metric-name', 'ApproximateNumberOfMessagesVisible', '--dimensions', 'Name=QueueName,Value=exams-prod-marking',
      '--start-time', new Date(failAt - 60_000).toISOString(), '--end-time', new Date(Date.now() + 60_000).toISOString(), '--period', '60', '--statistics', 'Maximum').Datapoints.sort((a, b) => a.Timestamp.localeCompare(b.Timestamp));
    say('  CloudWatch AWS/SQS ApproximateNumberOfMessagesVisible (QueueName=exams-prod-marking):');
    cw.forEach((d) => say(`    ${d.Timestamp}  Maximum=${d.Maximum}`));
    verdict({ rpo: n === 300 ? 0 : NaN, rto: secs(doneAt - failAt), note: 'RTO runs from the failure to the last result marked (includes the deliberate 80 s outage).' });
    return { submitted: 300, marked: n, drainSeconds: secs(doneAt - restoreAt), cloudwatch: cw };
  },

  async 'file-deletion'() {
    head('F5 A submitted assignment file is deleted -> S3 versioning');
    const [s] = await freshStudents(1, 'fs3');
    const body = Buffer.concat([Buffer.from('%PDF-1.4\n'), randomBytes(2 * 1024 * 1024)]);
    const sha = (b) => createHash('sha256').update(b).digest('hex');
    const p = (await call('POST', '/uploads', s.token, { fileName: 'thesis.pdf', contentType: 'application/pdf', size: body.length })).json;
    const form = new FormData();
    for (const [k, v] of Object.entries(p.fields)) form.append(k, v);
    form.append('file', new Blob([body], { type: 'application/pdf' }), 'thesis.pdf');
    const up = await fetch(p.url, { method: 'POST', body: form });
    at(`uploaded ${body.length} bytes -> HTTP ${up.status}; sha256 ${sha(body).slice(0, 16)}...`);
    const b = out.SubmissionsBucket;
    const failAt = Date.now(); at('FAILURE: object deleted');
    aws('s3api', 'delete-object', '--bucket', b, '--key', p.key);
    const marker = awsJson('s3api', 'list-object-versions', '--bucket', b, '--prefix', p.key).DeleteMarkers[0];
    at(`object hidden behind delete marker ${marker.VersionId.slice(0, 12)}...`);
    aws('s3api', 'delete-object', '--bucket', b, '--key', p.key, '--version-id', marker.VersionId);
    aws('s3', 'cp', `s3://${b}/${p.key}`, '/tmp/a3-restored.pdf', '--only-show-errors');
    const doneAt = Date.now();
    const same = execSync('sha256sum /tmp/a3-restored.pdf', { encoding: 'utf8' }).startsWith(sha(body));
    execSync('rm -f /tmp/a3-restored.pdf');
    at(`delete marker removed, file downloaded; checksum ${same ? 'identical' : 'DIFFERENT'}`);
    verdict({ rpo: same ? 0 : NaN, rto: secs(doneAt - failAt) });
    return { identical: same, restoreSeconds: secs(doneAt - failAt) };
  },
};

if (!scenarios[name]) { console.error(`usage: node run.mjs ${Object.keys(scenarios).join(' | ')}`); process.exit(2); }
const startedAt = new Date().toISOString();
say(`Failure test "${name}" - stack exams-prod, emulator, ${startedAt}`);
const result = await scenarios[name]();
writeFileSync(`${dir}${name}.log`, lines.join('\n') + '\n');
writeFileSync(`${dir}${name}.json`, JSON.stringify({ name, startedAt, ...result }, null, 2));
