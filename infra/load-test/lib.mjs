// Shared helpers for the load and failure tests (no npm dependencies).
import { execFileSync } from 'node:child_process';

export const env = { ...process.env, AWS_PROFILE: process.env.AWS_PROFILE || 'floci', AWS_REGION: process.env.AWS_REGION || 'ap-southeast-1' };
export const aws = (...args) => execFileSync('aws', [...args, '--output', 'json'], { env, encoding: 'utf8', maxBuffer: 64e6 });
export const awsJson = (...args) => JSON.parse(aws(...args) || 'null');

const outputs = Object.fromEntries(
  awsJson('cloudformation', 'describe-stacks', '--stack-name', process.env.STACK || 'exams-prod')
    .Stacks[0].Outputs.map((o) => [o.OutputKey, o.OutputValue]));
export const out = outputs;
export const API = `http://localhost:4566/restapis/${outputs.HttpApiId}/$default/_user_request_/api`;
export const PASSWORD = process.env.DEMO_PASSWORD || 'Exam-Demo-2026!';
export const EXAM = 'DSO303-MIDTERM';

export const cognito = async (target, body) => {
  const r = await fetch('http://localhost:4566/', {
    method: 'POST',
    headers: {
      'content-type': 'application/x-amz-json-1.1', 'x-amz-target': `AWSCognitoIdentityProviderService.${target}`,
      authorization: `AWS4-HMAC-SHA256 Credential=test/20260101/${env.AWS_REGION}/cognito-idp/aws4_request, SignedHeaders=host, Signature=0`,
    },
    body: JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${target}: ${j.__type || r.status} ${j.message || ''}`);
  return j;
};

export async function pool(items, size, fn) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: size }, async () => {
    while (next < items.length) { const i = next++; results[i] = await fn(items[i], i); }
  }));
  return results;
}

/** Create (once) and sign in N synthetic students; returns [{username, token}]. */
export async function students(n, prefix = 'lt') {
  const names = Array.from({ length: n }, (_, i) => `${prefix}${String(i + 1).padStart(4, '0')}`);
  return pool(names, 8, async (username) => {
    const signIn = () => cognito('InitiateAuth', { AuthFlow: 'USER_PASSWORD_AUTH', ClientId: outputs.UserPoolClientId, AuthParameters: { USERNAME: username, PASSWORD } });
    let r;
    try { r = await signIn(); } catch {
      const UserPoolId = outputs.UserPoolId;
      await cognito('AdminCreateUser', { UserPoolId, Username: username, MessageAction: 'SUPPRESS', UserAttributes: [{ Name: 'email', Value: `${username}@students.example.edu` }] }).catch(() => {});
      await cognito('AdminSetUserPassword', { UserPoolId, Username: username, Password: PASSWORD, Permanent: true });
      await cognito('AdminAddUserToGroup', { UserPoolId, Username: username, GroupName: 'Students' });
      r = await signIn();
    }
    return { username, token: r.AuthenticationResult.IdToken };
  });
}

/** One timed API call. Never throws: network errors and timeouts become status 0. */
export async function call(method, path, token, body, timeoutMs = 29_000) {
  const t0 = performance.now();
  try {
    const r = await fetch(API + path, {
      method, signal: AbortSignal.timeout(timeoutMs),
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const json = await r.json().catch(() => null);
    return { status: r.status, ms: performance.now() - t0, json };
  } catch (e) {
    return { status: 0, ms: performance.now() - t0, error: e.name };
  }
}

export const percentile = (sorted, p) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] : 0);
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Publish datapoints to CloudWatch (custom namespace), 20 per request. */
export function putMetrics(namespace, data) {
  for (let i = 0; i < data.length; i += 20) {
    aws('cloudwatch', 'put-metric-data', '--namespace', namespace, '--metric-data', JSON.stringify(data.slice(i, i + 20)));
  }
}
