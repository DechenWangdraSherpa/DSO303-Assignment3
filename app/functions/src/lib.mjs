// Shared helpers for every Lambda in the platform.
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { SQSClient } from '@aws-sdk/client-sqs';
import { S3Client } from '@aws-sdk/client-s3';
import { RDSDataClient, ExecuteStatementCommand } from '@aws-sdk/client-rds-data';
import crypto from 'node:crypto';

const region = process.env.AWS_REGION || 'us-east-1';

export const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({ region }), {
  marshallOptions: { removeUndefinedValues: true },
});
export const sqs = new SQSClient({ region });
export const s3 = new S3Client({ region, forcePathStyle: process.env.S3_PATH_STYLE === 'true' });

// Client used only to SIGN upload URLs handed to the browser. On real AWS this is the
// normal regional endpoint; on the emulator the browser must reach localhost, not the
// Docker-internal hostname the Lambda itself uses.
export const s3Presign = new S3Client({
  region,
  forcePathStyle: process.env.S3_PATH_STYLE === 'true',
  ...(process.env.PUBLIC_S3_ENDPOINT ? { endpoint: process.env.PUBLIC_S3_ENDPOINT } : {}),
});

// ---- Aurora PostgreSQL through the RDS Data API (HTTPS) ----
// The functions are not attached to the VPC, so there are no NAT gateways or interface
// endpoints to pay for and no connection pool to exhaust. Credentials stay in Secrets
// Manager: the Data API is given the secret's ARN, the code never sees the password.
const rds = new RDSDataClient({ region });

/** query('SELECT ... WHERE x = $1', [x]) -> { rows, rowCount } (same shape as node-postgres). */
export async function query(sql, values = []) {
  const parameters = values.map((v, i) => ({
    name: `p${i + 1}`,
    value: v === null || v === undefined ? { isNull: true }
      : Number.isInteger(v) ? { longValue: v } : { stringValue: String(v) },
  }));
  for (let attempt = 1; ; attempt++) {
    try {
      const r = await rds.send(new ExecuteStatementCommand({
        resourceArn: process.env.DB_CLUSTER_ARN, secretArn: process.env.DB_SECRET_ARN,
        database: process.env.DB_NAME || 'exams', sql: sql.replace(/\$(\d+)/g, ':p$1'),
        parameters, includeResultMetadata: true,
      }));
      const names = (r.columnMetadata || []).map((c) => c.label || c.name);
      const cell = (f) => (f.isNull ? null : Object.values(f)[0]);
      const rows = (r.records || []).map((rec) => Object.fromEntries(rec.map((f, i) => [names[i], cell(f)])));
      return { rows, rowCount: rows.length || r.numberOfRecordsUpdated || 0 };
    } catch (e) {
      // During a failover the cluster refuses connections for a short time: back off and retry.
      const transient = /communications link|connection|unavailable|resuming|timeout/i.test(`${e.name} ${e.message}`);
      if (!transient || attempt >= 5) throw e;
      await new Promise((ok) => setTimeout(ok, 2 ** attempt * 250 + Math.random() * 250));
    }
  }
}

// ---- HTTP helpers for API Gateway HTTP API (payload v2) ----
export const json = (statusCode, body) => ({
  statusCode,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

// Identity of the caller. On AWS, API Gateway's Cognito JWT authorizer has already verified
// the token and passes the claims. Floci's JWT authorizer rejects every token, so with
// AUTH_MODE=emulator the route has no gateway authorizer and we do the same checks here:
// RS256 signature against the user pool's JWKS, issuer, expiry and app client.
let jwks;
async function verifyCognitoJwt(token) {
  const [h, p, s] = token.split('.');
  if (!s) return null;
  const header = JSON.parse(Buffer.from(h, 'base64url'));
  const claims = JSON.parse(Buffer.from(p, 'base64url'));
  const pool = process.env.COGNITO_POOL_ID;
  if (header.alg !== 'RS256' || !String(claims.iss).endsWith(`/${pool}`)) return null;
  if (!claims.exp || claims.exp * 1000 < Date.now()) return null;
  if ((claims.aud || claims.client_id) !== process.env.COGNITO_CLIENT_ID) return null;
  if (!jwks) jwks = (await (await fetch(`${process.env.COGNITO_ISSUER}/.well-known/jwks.json`)).json()).keys;
  const jwk = jwks.find((k) => k.kid === header.kid) || jwks[0];
  const ok = crypto.verify('RSA-SHA256', Buffer.from(`${h}.${p}`), crypto.createPublicKey({ key: jwk, format: 'jwk' }), Buffer.from(s, 'base64url'));
  return ok ? claims : null;
}

export async function caller(event) {
  let claims = event?.requestContext?.authorizer?.jwt?.claims;
  if (!claims && process.env.AUTH_MODE === 'emulator') {
    const h = event.headers?.authorization || event.headers?.Authorization || '';
    try { claims = await verifyCognitoJwt(h.replace(/^Bearer\s+/i, '')); } catch { claims = null; }
  }
  if (!claims) return null;
  let groups = claims['cognito:groups'] || [];
  if (typeof groups === 'string') groups = groups.replace(/[\[\]]/g, '').split(/[ ,]+/).filter(Boolean);
  return {
    sub: claims.sub,
    username: claims.username || claims['cognito:username'] || claims.sub,
    email: claims.email,
    groups,
    is: (g) => groups.includes(g),
  };
}

export const log = (msg, extra = {}) => console.log(JSON.stringify({ level: 'info', msg, ...extra }));
