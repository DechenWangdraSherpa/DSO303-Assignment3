#!/usr/bin/env bash
# Network latency from this machine to public AWS regional endpoints (no account needed).
# 20 fresh connections per region; median TCP connect (~1 round trip) and median TLS-complete time.
set -euo pipefail
date -u '+measured %Y-%m-%d %H:%M UTC, local offset '"$(date +%z)"
printf '%-16s %-14s %14s %16s %10s\n' region place 'tcp p50 (ms)' 'tls p50 (ms)' 'failed'
for r in ap-southeast-1:Singapore ap-south-1:Mumbai us-east-1:N.Virginia; do
  region=${r%%:*}; samples=""; failed=0
  for _ in $(seq 20); do
    s=$(curl -4 -s -o /dev/null -m 15 -w '%{time_namelookup} %{time_connect} %{time_appconnect}\n' "https://dynamodb.$region.amazonaws.com/ping") || { failed=$((failed+1)); continue; }
    samples+="$s"$'\n'
  done
  med() { awk -v c="$1" 'NF{print ((c=="tcp")?($2-$1):($3-$1))*1000}' <<<"$samples" | sort -n | awk '{a[NR]=$1} END{printf "%.0f", a[int((NR+1)/2)]}'; }
  printf '%-16s %-14s %14s %16s %10s\n' "$region" "${r##*:}" "$(med tcp)" "$(med tls)" "$failed/20"
done
