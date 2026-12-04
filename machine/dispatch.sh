#!/usr/bin/env bash
# Asks GitHub to run one of this repository's workflows now (setup.sh's timers call it). GitHub's REST API,
# "Create a workflow dispatch event": POST /repos/{owner}/{repo}/actions/workflows/{file}/dispatches → 204.
set -uo pipefail
wf=${1:?usage: dispatch.sh <workflow file>}
tok=/etc/zivyaa-status/github-token
[ -r "$tok" ] || { echo "no token at $tok — nothing asked" >&2; exit 1; }
code=$(curl -s -m 20 -o /tmp/dispatch.out -w '%{http_code}' -X POST \
  -H "Authorization: Bearer $(cat "$tok")" -H 'Accept: application/vnd.github+json' -H 'X-GitHub-Api-Version: 2022-11-28' \
  -H 'User-Agent: zivyaa-status-machine' \
  "https://api.github.com/repos/Aman0907/zivyaa-status/actions/workflows/$wf/dispatches" -d '{"ref":"master"}')
[ "$code" = 204 ] && { echo "$wf: asked"; exit 0; }
echo "$wf: GitHub answered $code: $(head -c 300 /tmp/dispatch.out)" >&2; exit 1
