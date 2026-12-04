#!/usr/bin/env bash
# The status page's own small machine (Oracle Always Free E2.1.Micro "zivyaa-status", 130.210.110.47, Ubuntu 26.04 LTS),
# apart from Zivyaa's main machine so it keeps working when that one is down (Aman, 2026-12-04).
#   sudo bash setup.sh            (from a checkout of this repository; run again any time — it makes the same result)
#
# What it does today — the 5-minute checks. GitHub never ran this repository's scheduled workflows (0 scheduled runs
# since it was made from Upptime's template, 2026-12-03; GitHub's own docs: "the schedule event can be delayed during
# periods of high loads … may be dropped"). So this machine asks GitHub to run them, on the same clock Upptime's files
# name, through GitHub's documented "Create a workflow dispatch event" API:
#   Uptime CI every 5 minutes · Response Time CI 23:00 UTC · Summary CI 00:00 UTC · Graphs CI 00:05 UTC (the files' own
#   clock; Graphs five minutes after Summary, as the two share one queue — Upptime keeps one run waiting per group).
# A missed dispatch (GitHub down, the token expired) is written to the journal; `systemctl status zivyaa-status-*`.
#
# What it needs: /etc/zivyaa-status/github-token — a fine-grained GitHub token for this repository only, permission
# "Actions: read and write" and nothing else (Aman made it 2026-12-04, valid one year: renew by 2027-12-03). Owned by
# the account zvstatus, readable by it alone. If it is missing the timers still run and each run says so.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "run as root (sudo)" >&2; exit 1; }
here=$(cd "$(dirname "$0")" && pwd)

# Nothing listens that is not needed (CIS Ubuntu benchmark, "ensure rpcbind is not in use"): Oracle's image starts rpcbind
# for NFS, which this machine never uses. Its firewall already admits SSH only; security updates install themselves
# (unattended-upgrades, on in Ubuntu's image); SSH takes keys only.
systemctl disable --now rpcbind.socket rpcbind.service >/dev/null 2>&1 || true

id zvstatus >/dev/null 2>&1 || useradd --system --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin zvstatus
install -d -m 0750 -o root -g zvstatus /etc/zivyaa-status
[ -f /etc/zivyaa-status/github-token ] && { chown zvstatus:zvstatus /etc/zivyaa-status/github-token; chmod 0400 /etc/zivyaa-status/github-token; }
install -d -m 0755 /opt/zivyaa-status
install -m 0755 "$here/dispatch.sh" /opt/zivyaa-status/dispatch.sh

# One service, one timer per workflow. Persistent=false: a missed 5-minute tick is not run late in a burst.
unit() { # name workflow-file calendar
  cat > "/etc/systemd/system/zivyaa-status-$1.service" <<UNIT
[Unit]
Description=Ask GitHub to run $2 (Zivyaa status page)
Wants=network-online.target
After=network-online.target
[Service]
Type=oneshot
User=zvstatus
ExecStart=/opt/zivyaa-status/dispatch.sh $2
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
UNIT
  cat > "/etc/systemd/system/zivyaa-status-$1.timer" <<UNIT
[Unit]
Description=$2 on its clock (Zivyaa status page)
[Timer]
OnCalendar=$3
AccuracySec=10s
[Install]
WantedBy=timers.target
UNIT
}
unit uptime uptime.yml '*:0/5'
unit response-time response-time.yml '*-*-* 23:00:00 UTC'
unit summary summary.yml '*-*-* 00:00:00 UTC'
unit graphs graphs.yml '*-*-* 00:05:00 UTC'
systemctl daemon-reload
for t in uptime response-time summary graphs; do systemctl enable --now "zivyaa-status-$t.timer" >/dev/null; done
systemctl list-timers 'zivyaa-status-*' --no-pager
