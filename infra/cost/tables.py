#!/usr/bin/env python3
"""Print the cost tables of docs/cost-report.md from the calculator results in evidence/calculator."""
import json
from pathlib import Path
E = Path(__file__).resolve().parents[2] / 'evidence' / 'calculator'
D = {n: json.loads((E / f'{n}-costs.json').read_text()) for n in ['a3-normal-singapore', 'a3-exam-singapore', 'a2-normal-singapore', 'a2-exam-singapore', 'a3-normal-mumbai']}
NAMES = {'aurora': 'Aurora PostgreSQL', 's3': 'S3 (storage, requests, transfer out)', 'cloudfront': 'CloudFront', 'dynamodb': 'DynamoDB (incl. PITR)', 'waf': 'WAF',
         'cloudwatch': 'CloudWatch', 'apigateway': 'API Gateway', 'lambda': 'Lambda', 'backup': 'AWS Backup', 'ses': 'SES', 'kms': 'KMS', 'secrets': 'Secrets Manager',
         'route53': 'Route 53', 'sqs': 'SQS', 'cognito': 'Cognito', 'nat': 'NAT gateways'}
c = lambda n, k: D[n]['monthly_usd'].get(k, 0)
year = lambda d, k: 10 * c(f'{d}-normal-singapore', k) + 2 * c(f'{d}-exam-singapore', k)
total = lambda n: D[n]['total_usd']
print('| Service | Normal month | Exam month | Year (10 + 2) |\n|---|---:|---:|---:|')
for k in sorted(D['a3-normal-singapore']['monthly_usd'], key=lambda k: -year('a3', k)):
    print(f'| {NAMES[k]} | {c("a3-normal-singapore", k):,.2f} | {c("a3-exam-singapore", k):,.2f} | {year("a3", k):,.2f} |')
for d in ['a3', 'a2']:
    n, x = total(f'{d}-normal-singapore'), total(f'{d}-exam-singapore'); y = 10 * n + 2 * x
    print(f'TOTAL {d}: normal {n:,.2f} exam {x:,.2f} year {y:,.2f} average/month {y/12:,.2f} per student/year {y/8000:.3f} per student/month {y/8000/12:.4f}')
print('\n| Service | Assignment 2 normal | Revised normal | Assignment 2 exam | Revised exam |')
for k in D['a2-normal-singapore']['monthly_usd']:
    print(f'| {NAMES[k]} | {c("a2-normal-singapore",k):,.2f} | {c("a3-normal-singapore",k):,.2f} | {c("a2-exam-singapore",k):,.2f} | {c("a3-exam-singapore",k):,.2f} | year saving {year("a2",k)-year("a3",k):,.2f}')
print('\nREGION')
for k in D['a3-normal-singapore']['monthly_usd']:
    a, b = c('a3-normal-singapore', k), c('a3-normal-mumbai', k)
    if a != b: print(f'| {NAMES[k]} | {a:,.2f} | {b:,.2f} | {b-a:+,.2f} |')
print('total', total('a3-normal-singapore'), total('a3-normal-mumbai'), round(total('a3-normal-mumbai') - total('a3-normal-singapore'), 2))
for n in D: print(n, (E / f'{n}-link.txt').read_text().strip(), D[n]['failed'])
