#!/usr/bin/env python3
"""Build one estimate in the real AWS Pricing Calculator (calculator.aws) from workload.json,
then save screenshots, CSV/PDF/JSON exports and the public share link.

    python build_estimate.py <name> <design: a3|a2> <profile: normal|exam> "<region>" <outdir>
Needs:  pip install playwright && playwright install chromium
"""
import json, re, sys
from pathlib import Path
from playwright.sync_api import sync_playwright

name, design, profile, region, outdir = sys.argv[1:6]
only = sys.argv[6:]                                   # optional: limit to some services (debugging)
W = json.loads((Path(__file__).parent / 'workload.json').read_text())
u = {**W['common'], **W[profile]}
out = Path(outdir); out.mkdir(parents=True, exist_ok=True)

TAG = """() => { let section = '', n = 0; const found = [];
  document.querySelectorAll('h1,h2,h3,h4,input').forEach(e => {
    if (!e.offsetParent) return;
    if (e.tagName !== 'INPUT') { section = e.innerText.split('\\n')[0].trim(); return; }
    if (!['text','number'].includes(e.type)) return;
    const by = e.getAttribute('aria-labelledby');
    const label = [e.getAttribute('aria-label') || '', ...(by ? by.split(' ').map(i => document.getElementById(i)?.innerText || '') : [])].join(' ');
    e.setAttribute('data-a3', n); found.push([n++, section, label.replace(/\\s+/g, ' ').trim()]);
  }); return found; }"""

class Form:
    def __init__(self, pg): self.pg = pg
    def expand(self):
        """Open every collapsed section so that all inputs are visible."""
        for h in self.pg.locator('[aria-expanded="false"]:not([aria-haspopup])').all()[:25]:
            try:
                if h.is_visible(): h.click(timeout=1500); self.pg.wait_for_timeout(150)
            except Exception: pass
    def fill(self, label, value, section='', nth=0):
        hits = [i for i, s, l in self.pg.evaluate(TAG) if re.search(section, s, re.I) and re.search(label, l, re.I)]
        if len(hits) <= nth:
            raise RuntimeError(f'no input section~{section!r} label~{label!r} [{nth}]')
        box = self.pg.locator(f'input[data-a3="{hits[nth]}"]')
        box.fill(str(value)); box.press('Tab'); self.pg.wait_for_timeout(150)
    def radio(self, value):
        self.pg.locator(f'input[value="{value}"]').click(force=True); self.pg.wait_for_timeout(3000); self.expand()
    def check(self, title, want=True):
        box = self.pg.get_by_role('checkbox', name=title, exact=True)
        if box.is_checked() != want: box.click(force=True); self.pg.wait_for_timeout(900)
    def select(self, current, option):
        self.pg.locator('button[aria-haspopup]:visible').filter(has_text=current).first.click()
        self.pg.wait_for_timeout(700)
        self.pg.get_by_role('option', name=option).first.click(); self.pg.wait_for_timeout(700)

def apigw(f):
    f.fill('Requests Value', u['api_requests_millions'], 'HTTP APIs'); f.fill('Average size of each request', 4, 'HTTP APIs')
def lambda_(f):
    f.radio('lambdaWithoutFreeTier')
    # the on-demand and provisioned concurrency sections each have their own architecture selector
    while f.pg.locator('button[aria-haspopup]:visible').filter(has_text=re.compile('^x86$')).count():
        f.select('x86', 'Arm')
    # in a normal month the Assignment 2 schedule served about 4 M of the requests from provisioned capacity
    on_demand = u['lambda_requests'] - (4000000 if design == 'a2' and not u['pc_requests'] else 0)
    f.fill('Number of requests Value', on_demand, 'Service settings')
    f.fill('Duration of each request', u['lambda_ms'], 'Service settings')
    f.fill('Amount of memory allocated', u['lambda_mb'], 'Service settings')
    conc, hours, reqs = (u['a2_pc_concurrency'], u['a2_pc_hours'], max(u['pc_requests'], 4000000)) if design == 'a2' else (u['pc_concurrency'], u['pc_hours'], u['pc_requests'])
    if hours:
        f.fill('Concurrency', conc, 'Provisioned Concurrency')
        f.fill('Time for which Provisioned Concurrency', hours, 'Provisioned Concurrency')
        f.fill('Number of requests for Provisioned', reqs, 'Provisioned Concurrency')
        f.fill('Duration of each provisioned', u['lambda_ms'], 'Provisioned Concurrency')
        f.fill('Amount of memory allocated', u['lambda_mb'], 'Provisioned Concurrency')
def ddb(f):
    f.check('DynamoDB on-demand capacity'); f.check('DynamoDB Backup and restore'); f.check('DynamoDB provisioned capacity', False)
    f.expand()
    f.fill('Data storage size', u['ddb_storage_gb']); f.fill('Average item size', u['ddb_item_kb'])
    f.fill('Number of writes', u['ddb_writes_millions'])
    f.fill('Strongly consistent percentage', 30, 'read'); f.fill('Eventually consistent percentage', 70, 'read')
    f.fill('Number of reads', u['ddb_reads_millions'])
    f.fill('Point-In-Time Recovery', u['ddb_storage_gb'])
def aurora(f):
    if design == 'a2':
        f.radio('AuroraPostgreSQLCompatibleDB'); f.fill('^Quantity', 2)
        f.select('Yes', 'No')                                   # RDS Proxy (not in either design)
        f.fill('Storage amount', u['aurora_storage_gb'], 'Database Storage')
        for _ in range(2):                                      # Database Insights, Extended Support: off
            f.select('Yes', 'No')
    else:
        f.radio('auroraServerlessPostgreSQLv2')
        # the form defaults to Serverless v1 pricing (half the v2 rate): choose v2 explicitly
        f.pg.locator('button[aria-haspopup]:visible').filter(has_text=re.compile(r'^Serverless$')).first.click(); f.pg.wait_for_timeout(700)
        f.pg.get_by_role('option', name='ServerlessV2').first.click(); f.pg.wait_for_timeout(1500); f.expand()
        f.fill('Capacity Units', u['acu'])
        f.fill('Storage amount', u['aurora_storage_gb'], 'Database Storage')
        while f.pg.locator('button[aria-haspopup]:visible').filter(has_text=re.compile('^Yes$')).count():
            f.select('Yes', 'No')                               # Database Insights: off
    f.fill('Baseline IO rate', u['io_base']); f.fill('Peak IO rate', u['io_peak']); f.fill('Duration of peak IO', u['io_peak_hours'])
    f.fill('Additional backup storage', u['aurora_backup_extra_gb'])
def s3(f):
    for t in ['S3 Standard', 'S3 Standard - Infrequent Access', 'S3 Glacier Instant Retrieval', 'S3 Glacier Deep Archive', 'Data Transfer']: f.check(t)
    f.expand()
    f.fill('S3 Standard storage', u['s3_standard_gb'])
    f.fill('PUT, COPY, POST, LIST requests to S3 Standard$|PUT, COPY, POST, LIST requests to S3 Standard Enter', u['s3_put'])
    f.fill('GET, SELECT, and all other requests from S3 Standard Enter', u['s3_get'])
    f.fill('S3 Standard-IA storage', u['s3_ia_gb']); f.fill('Lifecycle Transition requests', u['s3_put'] // 2, 'Infrequent')
    f.fill('Glacier Instant Retrieval storage', u['s3_gir_gb']); f.fill('Lifecycle Transition requests', u['s3_put'] // 2, 'Instant')
    f.fill('Deep Archive storage', u['s3_deep_gb']); f.fill('Deep Archive Average Object Size', 5)
    f.fill('Lifecycle Transitions into S3 Glacier Deep Archive', u['s3_put'] // 2)
    f.pg.locator('button[aria-haspopup]').filter(has_text='Data transfer to').first.click(); f.pg.wait_for_timeout(600)
    f.pg.get_by_role('option', name=re.compile('^Internet')).first.click(); f.pg.wait_for_timeout(600)
    f.pg.locator('button[aria-haspopup]:visible').filter(has_text='TB per month').last.click(); f.pg.wait_for_timeout(600)
    f.pg.get_by_role('option', name=re.compile('^GB per month')).first.click(); f.pg.wait_for_timeout(600)
    f.fill('Enter Amount', round(u['s3_dto_tb'] * 1000), 'Data Transfer', 1)
def cloudfront(f):
    f.radio('CDN')                                              # pay-as-you-go; Bhutan is served by the Indian edges
    f.fill('Data transfer out to internet', u['cf_dto_gb'], 'India'); f.fill('Data transfer out to origin', u['cf_origin_gb'], 'India')
    f.fill('Number of requests', u['cf_requests'], 'India')
def waf(f):
    f.fill('Web Access Control Lists', 1); f.fill('Number of Rules added', 1); f.fill('Managed Rule Groups', 3)
    f.fill('web requests received', u['waf_requests_millions'])
def route53(f):
    f.fill('^Hosted Zones', 1); f.fill('Standard queries', u['dns_millions'])
def cognito(f):
    f.radio('CognitoEssentials'); f.fill('monthly active users \\(MAU\\) Enter', u['mau'])
def sqs(f): f.fill('Standard queue requests', u['sqs_millions'])
def ses(f):
    f.radio('sesAlaCarte')
    f.fill('sent from email client|Email messages sent|Outbound email', u['emails'])
def cloudwatch(f):
    f.fill('Number of Metrics', 20, 'Metrics'); f.fill('other API requests', u['cw_api'])
    f.pg.locator('h3:visible').filter(has_text=re.compile(r'^Logs\s*$')).first.click(); f.pg.wait_for_timeout(1500); f.expand()
    f.fill('Standard Logs.*Ingested', u['logs_gb'])
    f.fill('Number of Dashboards', 1); f.fill('Standard Resolution Alarm', 7)
def kms(f):
    f.fill('customer managed', 1); f.fill('symmetric requests', u['kms_requests'])
def secrets(f):
    f.fill('Number of secrets', 1); f.fill('Number of API calls', u['secret_calls'])
def backup(f):
    f.check('Aurora Backup'); f.check('DynamoDB Backup'); f.check('EFS Backup', False)
    f.expand()
    sections = [s for _, s, l in f.pg.evaluate(TAG) if re.search('primary data|table size|database size|to be backed up', l, re.I)]
    for k, sec in enumerate(dict.fromkeys(sections)):
        size = u['aurora_storage_gb'] if re.search('aurora', sec, re.I) else u['ddb_storage_gb']
        f.fill('primary data|table size|database size|to be backed up', size, f'^{re.escape(sec)}$')
    # The calculator prices the first year only and rejects more than 365 days of retention.
    # Assignment 2 kept daily AWS Backup copies; the revised design relies on the native 35-day
    # point-in-time recovery for that and keeps only the monthly copies.
    rules = [('Monthly backups warm', 3), ('Monthly backups cold', 9), ('Estimated daily change', 1)]
    if design == 'a2': rules += [('Daily backups warm', 35)]
    for label, value in rules:
        n = len([1 for _, s, l in f.pg.evaluate(TAG) if re.search(label, l, re.I)])
        for i in range(n): f.fill(label, value, '', i)
def nat(f):
    f.check('Network Address Translation (NAT) Gateway'); f.check('VPN Connection', False)
    f.expand()
    # The form requires the Regional NAT section. One regional gateway active in two AZs is billed
    # per AZ-hour like Assignment 2's two zonal gateways, so the zonal fields stay empty.
    f.fill('Number of Regional NAT', 1); f.fill('Availability Zones Regional', 2)
    f.fill('processed per Regional NAT', u['nat_gb'])

SERVICES = [('apigateway', 'amazonApiGateway', apigw), ('lambda', 'aWSLambda', lambda_), ('dynamodb', 'amazonDynamoDb', ddb),
    ('aurora', 'amazonRDSAuroraPostgreSQLCompatibleDB', aurora), ('s3', 'amazonSimpleStorageServiceGroup', s3),
    ('cloudfront', 'amazonCloudFront', cloudfront), ('waf', 'awsWebApplicationFirewall', waf), ('route53', 'amazonRoute53', route53),
    ('cognito', 'amazonCognito', cognito), ('sqs', 'amazonSimpleQueueService', sqs), ('ses', 'amazonSimpleEmailService', ses),
    ('cloudwatch', 'amazonCloudWatch', cloudwatch), ('kms', 'awsKeyManagementService', kms), ('secrets', 'awsSecretsManager', secrets),
    ('backup', 'awsBackup', backup)] + ([('nat', 'amazonVirtualPrivateCloud', nat)] if design == 'a2' else [])

costs, failed = {}, {}
with sync_playwright() as p:
    browser = p.chromium.launch()
    ctx = browser.new_context(viewport={'width': 1400, 'height': 1000}, accept_downloads=True)
    pg = ctx.new_page()
    pg.goto('https://calculator.aws/#/addService', timeout=120000); pg.wait_for_timeout(8000)
    for key, code, fn in SERVICES:
        if only and key not in only: continue
        try:
            pg.evaluate(f"location.hash = '#/addService'"); pg.wait_for_timeout(1200)
            pg.evaluate(f"location.hash = '#/createCalculator/{code}'")
            pg.get_by_role('button', name='Save and add service').wait_for(timeout=60000); pg.wait_for_timeout(3500)
            regions = pg.locator('button[aria-haspopup]').filter(has_text=re.compile(r'^(US|Asia Pacific|Europe)'))
            if regions.count() and region not in regions.first.inner_text():
                regions.first.click(); pg.wait_for_timeout(800)
                pg.get_by_role('option', name=region).first.click(); pg.wait_for_timeout(3500)
            form = Form(pg); form.expand(); fn(form)
            pg.wait_for_timeout(2500)
            for c in pg.get_by_text('Show calculations', exact=True).all()[:30]:
                try:
                    if c.is_visible(): c.click(timeout=1000)
                except Exception: pass
            pg.wait_for_timeout(800)
            (out / 'calculations').mkdir(exist_ok=True)
            (out / 'calculations' / f'{name}-{key}.txt').write_text(pg.inner_text('body'))
            if key == 'cloudwatch' and only: print(pg.evaluate(TAG))
            m = re.search(r'Total Monthly cost:\s*([\d,]+\.\d+)', pg.inner_text('body'))
            costs[key] = float(m.group(1).replace(',', '')) if m else None
            pg.get_by_role('button', name='Save and add service').click(); pg.wait_for_timeout(3000)
            if 'createCalculator' in pg.url:
                errors = re.findall(r'^error\s+(.+)$', pg.inner_text('body'), re.M)
                costs.pop(key)
                raise RuntimeError(f'not saved: {errors or "unknown validation error"}')
            print(f'{key:12s} {costs[key]}', flush=True)
        except Exception as e:
            failed[key] = str(e).split('\n')[0][:200]
            pg.screenshot(path=str(out / f'{name}-FAILED-{key}.png'), full_page=True)
            print(f'{key:12s} FAILED {failed[key]}', flush=True)
    if not only and not failed:
        pg.evaluate("location.hash = '#/estimate'"); pg.wait_for_timeout(6000)
        pg.set_viewport_size({'width': 1400, 'height': 900})
        pg.screenshot(path=str(out / f'{name}-summary.png'), full_page=True)
        shown = re.search(r'Monthly cost\s*([\d,]+\.\d+)', pg.inner_text('body'))
        print('calculator summary shows monthly', shown.group(1) if shown else '?', '| sum of services', round(sum(costs.values()), 2))
        (out / f'{name}-summary.txt').write_text(pg.inner_text('body'))
        for item, ext in [('CSV', 'csv'), ('PDF', 'pdf'), ('JSON', 'json')]:
            try:
                pg.get_by_role('button', name=re.compile('^Export')).first.click(); pg.wait_for_timeout(900)
                with pg.expect_download(timeout=60000) as d:
                    pg.get_by_role('menuitem', name=re.compile(item)).first.click(); pg.wait_for_timeout(1500)
                    ok = pg.get_by_role('button', name=re.compile('^(OK|Export|Download|Continue)$'))
                    if ok.count() and ok.last.is_visible(): ok.last.click()
                d.value.save_as(str(out / f'{name}.{ext}')); print('exported', ext)
            except Exception as e:
                print('export', ext, 'FAILED', str(e).split('\n')[0][:150]); pg.screenshot(path=str(out / f'{name}-FAILED-export.png'))
                pg.keyboard.press('Escape')
        try:
            pg.get_by_role('button', name='Share').first.click(); pg.wait_for_timeout(2000)
            agree = pg.get_by_role('button', name=re.compile('Agree and continue'))
            if agree.count(): agree.first.click(); pg.wait_for_timeout(5000)
            link = next(v for v in pg.eval_on_selector_all('input', 'els => els.map(e => e.value)') if v.startswith('https://calculator.aws/#/estimate?id='))
            (out / f'{name}-link.txt').write_text(link + '\n'); print('link', link)
        except Exception as e:
            print('share FAILED', str(e).split('\n')[0][:150]); pg.screenshot(path=str(out / f'{name}-FAILED-share.png'))
    browser.close()
(out / f'{name}-costs.json').write_text(json.dumps({'name': name, 'design': design, 'profile': profile, 'region': region,
    'monthly_usd': costs, 'total_usd': round(sum(v for v in costs.values() if v), 2), 'failed': failed}, indent=2))
print('TOTAL', round(sum(v for v in costs.values() if v), 2), 'failed:', list(failed))
