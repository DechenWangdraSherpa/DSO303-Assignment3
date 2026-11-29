#!/usr/bin/env python3
"""Draw the revised architecture:  python diagram.py  -> architecture.svg + architecture.png (needs playwright)."""
from html import escape
from pathlib import Path
here = Path(__file__).parent
W, H = 1700, 1175
S = []
def box(x, y, w, h, title, lines=(), fill='#fff', stroke='#475569', dash=False, title_size=13, rx=10):
    S.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{rx}" fill="{fill}" stroke="{stroke}" stroke-width="1.6"' + (' stroke-dasharray="7 5"' if dash else '') + '/>')
    n = len(lines); ty = y + h / 2 - (n * 15) / 2 + 3
    S.append(f'<text x="{x+w/2}" y="{ty}" text-anchor="middle" font-size="{title_size}" font-weight="700" fill="#0f172a">{escape(title)}</text>')
    for i, l in enumerate(lines):
        S.append(f'<text x="{x+w/2}" y="{ty+17+i*15}" text-anchor="middle" font-size="11.5" fill="#334155">{escape(l)}</text>')
def zone(x, y, w, h, title, colour, fill='none', dash=True, bottom=False):
    S.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="14" fill="{fill}" stroke="{colour}" stroke-width="1.6"' + (' stroke-dasharray="8 6"' if dash else '') + '/>')
    S.append(f'<text x="{x+12}" y="{y+h-9 if bottom else y+22}" font-size="14" font-weight="700" fill="{colour}">{escape(title)}</text>')
def arrow(pts, label='', colour='#334155', dash=False, at=None, anchor='middle'):
    d = 'M ' + ' L '.join(f'{x} {y}' for x, y in pts)
    S.append(f'<path d="{d}" fill="none" stroke="{colour}" stroke-width="1.8" marker-end="url(#h{colour[1:]})"' + (' stroke-dasharray="5 4"' if dash else '') + '/>')
    if label:
        lx, ly = at or ((pts[0][0] + pts[1][0]) / 2, (pts[0][1] + pts[1][1]) / 2 - 6)
        S.append(f'<text x="{lx}" y="{ly}" text-anchor="{anchor}" font-size="11" font-weight="700" fill="{colour}" stroke="#fff" stroke-width="3" paint-order="stroke">{escape(label)}</text>')
def spof(x, y, n, accepted):
    c = '#d97706' if accepted else '#15803d'
    S.append(f'<circle cx="{x}" cy="{y}" r="13" fill="{c}" stroke="#fff" stroke-width="2.5"/><text x="{x}" y="{y+4.5}" text-anchor="middle" font-size="12.5" font-weight="800" fill="#fff">{n}</text>')

S.append('<text x="20" y="34" font-size="22" font-weight="800" fill="#0f172a">Online Exams Platform - revised, cost-optimised architecture (Assignment 3)</text>')
S.append(f'<text x="{W-20}" y="34" text-anchor="end" font-size="13" fill="#64748b">ap-southeast-1 · two AZs · RPO 5 min · RTO 1 h · 5-year retention · budget USD 1,000/month</text>')

box(20, 430, 140, 90, 'Users (Bhutan)', ['8,000 students', '400 staff'], '#f8fafc')
zone(190, 90, 220, 520, 'Edge (global)', '#7c3aed')
box(205, 130, 190, 70, 'Route 53', ['alias record'], '#f3e8ff', '#7c3aed')
box(205, 390, 190, 110, 'CloudFront', ['TLS 1.2+, HTTP/3', '/* -> S3 SPA (cached)', '/api/* -> API (no cache)'], '#f3e8ff', '#7c3aed')
box(205, 525, 190, 70, 'AWS WAF', ['3 managed groups + rate rule'], '#fee2e2', '#dc2626')

zone(440, 70, 1240, 800, 'AWS Region ap-southeast-1 (Singapore)', '#1e3a8a', dash=False)
box(470, 110, 190, 70, 'S3 frontend', ['private, OAC'], '#dcfce7', '#15803d')
box(700, 110, 230, 70, 'API Gateway HTTP API', ['Cognito JWT authorizer, throttling'], '#fce7f3', '#db2777')
box(970, 110, 200, 70, 'Cognito', ['Students / Tutors / Admins', '4 h tokens'], '#fee2e2', '#dc2626')

zone(470, 215, 560, 300, 'AWS Lambda - NOT attached to the VPC (runs across 3 AZs)', '#ea580c', '#fff7ed', bottom=True)
box(495, 255, 245, 105, 'exam-api', ['512 MB arm64', '25 provisioned, exam days only', 'retries + jitter in the browser'], '#ffedd5', '#ea580c')
box(765, 255, 240, 105, 'marker', ['SQS batch of 10 in parallel', 'max 10 environments', 'exam paper cached 60 s'], '#ffedd5', '#ea580c')
box(495, 390, 245, 100, 'upload-processor', ['records S3 uploads,', 'queues the tutor email'], '#ffedd5', '#ea580c')
box(765, 390, 240, 100, 'notifier', ['tutor + result emails'], '#ffedd5', '#ea580c')

zone(1070, 215, 590, 300, 'Data (regional, replicated across 3 AZs)', '#c026d3', bottom=True)
box(1090, 255, 265, 115, 'DynamoDB on-demand', ['exams, attempts (autosaves)', 'PITR 35 days', 'deletion protection'], '#fae8ff', '#c026d3')
box(1375, 255, 265, 115, 'S3 submissions', ['SSE-KMS, versioned', 'Std -> IA 30 d -> Glacier IR 180 d', '-> Deep Archive 1 y -> delete 5 y'], '#dcfce7', '#15803d')
box(1090, 395, 265, 95, 'SQS marking', ['+ dead-letter queue'], '#fce7f3', '#db2777')
box(1375, 395, 125, 95, 'SQS upload', ['events + DLQ'], '#fce7f3', '#db2777')
box(1515, 395, 125, 95, 'SQS notify', ['+ DLQ'], '#fce7f3', '#db2777')

zone(470, 545, 900, 300, 'VPC 10.30.0.0/16 - isolated data subnets only (no internet gateway, no NAT gateway)', '#7c3aed', '#faf5ff')
zone(495, 580, 420, 245, 'Availability Zone A', '#1e40af')
zone(940, 580, 405, 245, 'Availability Zone B', '#1e40af')
box(545, 635, 320, 105, 'Aurora PostgreSQL Serverless v2', ['WRITER  0.5 - 4 ACU', 'results, submissions, tutors', '35-day continuous backup'], '#fae8ff', '#c026d3')
box(985, 635, 320, 105, 'Aurora PostgreSQL Serverless v2', ['READER  0.5 - 4 ACU', 'promoted if AZ A fails'], '#fae8ff', '#c026d3')
arrow([(868, 687), (982, 687)], 'replicate / failover', '#c026d3', True)
box(1395, 560, 245, 60, 'Amazon SES', ['tutor + result emails'], '#fce7f3', '#db2777')
box(1395, 640, 245, 60, 'KMS key (1)', ['all data stores'], '#fee2e2', '#dc2626')
box(1395, 720, 245, 60, 'AWS Backup vault', ['monthly copies, 5 years'], '#dcfce7', '#15803d')
box(1395, 795, 245, 60, 'Secrets Manager', ['database credentials'], '#fee2e2', '#dc2626')

box(470, 885, 1210, 55, 'Operations: CloudWatch logs (30 days), alarms (5xx, throttles, concurrency, DLQs, Aurora CPU), dashboard · SNS ops alerts · CloudTrail (5 years) · X-Ray · IAM least privilege', [], '#f1f5f9', title_size=12)
box(20, 885, 420, 55, 'CI/CD (as Assignment 2): GitHub Actions -> CloudFormation', [], '#f1f5f9', title_size=12)

g, p, o = '#334155', '#c026d3', '#ea580c'
arrow([(90, 430), (90, 165), (202, 165)], 'DNS', g, at=(140, 158))
arrow([(160, 465), (202, 445)], 'HTTPS', g, at=(176, 440))
arrow([(300, 500), (300, 522)], '', g, True)
arrow([(395, 420), (425, 420), (425, 145), (467, 145)], '/*', g, at=(416, 300), anchor='end')
arrow([(395, 465), (455, 465), (455, 200), (815, 200), (815, 183)], '/api/*', g, at=(640, 194))
arrow([(930, 145), (967, 145)], '', g, True)
arrow([(760, 180), (760, 236), (617, 236), (617, 252)], 'invoke', g, at=(690, 231))
arrow([(90, 520), (90, 960), (1665, 960), (1665, 312), (1643, 312)], 'presigned POST: files up to 50 MB go straight to S3', '#15803d', at=(800, 975))
arrow([(740, 275), (752, 275), (752, 243), (1220, 243), (1220, 252)], 'autosave / read paper', p, at=(1065, 238))
arrow([(1030, 443), (1087, 443)], '', '#db2777')
arrow([(700, 515), (700, 632)], 'RDS Data API (HTTPS)', o, at=(708, 535), anchor='start')
arrow([(1508, 370), (1508, 385), (1437, 385), (1437, 392)], '', '#db2777')
arrow([(1578, 490), (1578, 557)], 'email', '#db2777', at=(1586, 535), anchor='start')

# single points of failure: green = removed, amber = accepted with controls
for x, y, n, acc in [(865, 637, 1, False), (868, 216, 2, False), (740, 257, 3, False), (1003, 257, 4, False), (1353, 257, 5, False), (1638, 257, 6, False),
                     (1679, 71, 7, True), (1169, 111, 8, True), (1638, 641, 9, True), (394, 526, 10, True), (1638, 561, 11, True), (439, 886, 12, True)]:
    spof(x, y, n, acc)

S.append('<text x="20" y="1012" font-size="14" font-weight="800" fill="#0f172a">Single points of failure</text>')
S.append('<circle cx="215" cy="1007" r="8" fill="#15803d"/><text x="228" y="1012" font-size="12" fill="#0f172a">removed</text><circle cx="300" cy="1007" r="8" fill="#d97706"/><text x="313" y="1012" font-size="12" fill="#0f172a">accepted, with a control</text>')
rows = ['1 Database writer -> reader in AZ B, automatic failover', '2 Compute and outbound path of one AZ -> Lambda spans 3 AZs; no NAT to lose', '3 Concurrency ceiling (found by load test) -> warm capacity, quota alarm, retries',
        '4 Marking worker -> SQS keeps every submission, DLQ', '5 Faulty write / delete of answers -> PITR, deletion protection', '6 Deleted submission file -> S3 versioning',
        '7 One Region -> accepted: 99.9 % target; rebuild from code + backups', '8 One Cognito user pool -> accepted: 4 h tokens outlast an exam', '9 One KMS key -> accepted: deletion window, least privilege',
        '10 One WAF web ACL (a bad rule blocks all) -> accepted: count mode first', '11 SES sender in one Region -> accepted: queued and retried', '12 One CI runner -> accepted: deploy.sh runs from any machine']
for i, r in enumerate(rows):
    col, row = divmod(i, 6)
    S.append(f'<text x="{20 + col*640}" y="{1040 + row*23}" font-size="12" fill="#1f2937">{escape(r)}</text>')

colours = ['334155', 'c026d3', 'ea580c', '15803d', 'db2777']
defs = ''.join(f'<marker id="h{c}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0 L10 5 L0 10 z" fill="#{c}"/></marker>' for c in colours)
svg = f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}" font-family="DejaVu Sans, Arial, sans-serif"><defs>{defs}</defs><rect width="{W}" height="{H}" fill="#ffffff"/>{"".join(S)}</svg>'
(here / 'architecture.svg').write_text(svg)
from playwright.sync_api import sync_playwright
with sync_playwright() as pw:
    b = pw.chromium.launch(); pg = b.new_page(viewport={'width': W, 'height': H})
    pg.set_content(f'<body style="margin:0">{svg}</body>'); pg.screenshot(path=str(here / 'architecture.png')); b.close()
print('written')
