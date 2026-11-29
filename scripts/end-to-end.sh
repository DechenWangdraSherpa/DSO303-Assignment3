#!/usr/bin/env bash
# End-to-end check of the revised design: no VPC on the functions, no NAT, Aurora via Data API.
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"; source "$ROOT/scripts/lib-env.sh"
EXAM=DSO303-MIDTERM; ATTEMPTS=$(out AttemptsTable); fail=0
aws dynamodb delete-item --table-name "$ATTEMPTS" --key "{\"studentId\":{\"S\":\"student2\"},\"examId\":{\"S\":\"$EXAM\"}}"
S=$(signin student2); T=$(signin tutor1)

step "Network: what is left in the VPC"
echo "  NAT gateways: $(aws ec2 describe-nat-gateways --query 'length(NatGateways[?State!=`deleted`])' --output text)"
echo "  exam-api VPC subnets: $(aws lambda get-function-configuration --function-name $STACK-exam-api --query 'length(VpcConfig.SubnetIds || `[]`)' --output text)"
aws rds describe-db-instances --query 'DBInstances[].[DBInstanceIdentifier,DBInstanceClass,AvailabilityZone]' --output text | sed 's/^/  /'

step "Open exam, autosave, submit"
call GET /exams/$EXAM "$S" >/dev/null
call PUT /exams/$EXAM/autosave "$S" '{"answers":{"q1":"B","q5":"two AZs"}}'
call POST /exams/$EXAM/submit "$S"
step "Auto-marking (SQS -> marker -> Aurora via Data API)"
for i in $(seq 1 30); do r=$(call GET /exams/$EXAM/results "$T" 2>/dev/null); echo "$r" | grep -q student2 && break; sleep 2; done
echo "$r" | pj 600; echo "$r" | grep -q student2 || fail=1

step "Upload a 5 MB PDF with a presigned POST, tutor gets an email"
f=$(mktemp); { printf '%%PDF-1.4\n'; head -c 5242880 /dev/urandom; } > "$f"
p=$(call POST /uploads "$S" '{"fileName":"a3-report.pdf","contentType":"application/pdf","size":5242889}' 2>/dev/null)
args=$(echo "$p" | python3 -c 'import json,sys,shlex; d=json.load(sys.stdin); print(" ".join("-F "+shlex.quote(f"{k}={v}") for k,v in d["fields"].items()))')
url=$(echo "$p" | python3 -c 'import json,sys; print(json.load(sys.stdin)["url"])')
eval "curl -s -o /dev/null -w '  S3 POST -> HTTP %{http_code}\n' $args -F file=@$f $url"; rm -f "$f"
for i in $(seq 1 45); do r=$(call GET /submissions "$T" 2>/dev/null); echo "$r" | grep -q '"tutor_notified_at":"' && break; sleep 2; done
echo "$r" | pj 500; echo "$r" | grep -q '"tutor_notified_at":"' || fail=1

step "Release results (tutor)"
call POST /exams/$EXAM/release "$T"
[ $fail = 0 ] && ok "all flows work on the revised architecture" || { bad "a flow failed"; exit 1; }
