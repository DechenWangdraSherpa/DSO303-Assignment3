#!/usr/bin/env bash
# Build every estimate used in docs/cost-report.md.  PYTHON=<venv python with playwright> ./build_all.sh
set -u
cd "$(dirname "$0")/../.."
PYTHON="${PYTHON:-python3}"; OUT=evidence/calculator
b() { "$PYTHON" infra/cost/build_estimate.py "$1" "$2" "$3" "$4" "$OUT" | tee "$OUT/$1-build.log"; }
mkdir -p "$OUT"
b a3-normal-singapore a3 normal "Asia Pacific (Singapore)"
b a3-exam-singapore   a3 exam   "Asia Pacific (Singapore)"
b a2-normal-singapore a2 normal "Asia Pacific (Singapore)"
b a2-exam-singapore   a2 exam   "Asia Pacific (Singapore)"
b a3-normal-mumbai    a3 normal "Asia Pacific (Mumbai)"
