// Local equivalent of Lambda provisioned concurrency: start N execution environments before the
// exam opens by sending N overlapping requests until N exam-api containers are running.
//   node prewarm.mjs 16
import { execSync } from 'node:child_process';
import { API } from './lib.mjs';

const N = Number(process.argv[2] || 16);
const running = () => execSync("docker ps --format '{{.Names}}'", { encoding: 'utf8' }).split('\n').filter((x) => x.includes('exams-prod-exam-api')).length;
for (let round = 1; round <= 30 && running() < N; round++) {
  // add a few environments per round so the start-up itself is not a cold-start storm
  const width = Math.min(N, running() + 3);
  await Promise.all(Array.from({ length: width * 3 }, () => fetch(`${API}/health`).then((r) => r.text()).catch(() => {})));
  console.log(`round ${round}: ${running()}/${N} execution environments warm`);
}
console.log(`ready: ${running()} execution environments`);
