#!/usr/bin/env bash
# The status page's own small machine (Oracle Always Free E2.1.Micro "zivyaa-status", 130.210.110.47, Ubuntu 26.04 LTS),
# apart from Zivyaa's main machine so it keeps working when that one is down (Aman, 2026-12-04).
#   sudo bash setup.sh            (from a checkout of this repository; run again any time — it makes the same result)
#
# What it does: (1) the 5-minute checks; (2) the subscriptions and (3) the watcher of the machines' heartbeats
# (subscribers/heartbeats.mjs: Works' main machine — Works deploy/README.md row 52 — posts to
# https://status-api.zivyaa.co.in/heartbeat/<HEARTBEAT_TOKEN>, the platform's staging machine to
# .../heartbeat/<HEARTBEAT_TOKEN_PLATFORM_STAGING>; each silent 10 minutes = its own alarm mail to ALARM_TO). (2) is the API at https://status-api.zivyaa.co.in and the
# watcher that mails subscribers (machine/subscribers; needs /etc/zivyaa-status/mail.env, copied from the main
# machine's /etc/zivyaa/status-mail.env: Oracle Email Delivery's credential for status@ and STATUS_LINK_SECRET).
#
# (1) The 5-minute checks. GitHub never ran this repository's scheduled workflows (0 scheduled runs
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

# ── Subscriptions (machine/subscribers): the API behind https://status-api.zivyaa.co.in and the watcher that mails ─────
# Swap: 1 GB of memory is tight for apt and Node together; 2 GB of swap keeps a big package update from killing anything.
if ! swapon --show | grep -q /swapfile; then
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi
# Node from Ubuntu (22.x: its own SQLite, node:sqlite); Caddy from Caddy's own repository, as on the main machine (Works
# deploy/scripts/vm-base.sh) — Ubuntu's copy is years old.
export DEBIAN_FRONTEND=noninteractive
command -v node >/dev/null && command -v npm >/dev/null || apt-get install -y -qq nodejs npm >/dev/null
if ! command -v caddy >/dev/null; then
  apt-get install -y -qq curl gpg debian-keyring debian-archive-keyring apt-transport-https >/dev/null
  curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/gpg.key | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -qq && apt-get install -y -qq caddy >/dev/null
fi
# The firewall admits web traffic (80 for the certificate's check and the redirect, 443 for the API), kept over reboots
# in Oracle's own rule file. Oracle's network (the subnet's security list) already lets 80/443 in.
for port in 443 80; do
  iptables -C INPUT -p tcp -m state --state NEW --dport $port -j ACCEPT 2>/dev/null || iptables -I INPUT 5 -p tcp -m state --state NEW --dport $port -j ACCEPT
done
command -v netfilter-persistent >/dev/null && netfilter-persistent save >/dev/null 2>&1 || iptables-save > /etc/iptables/rules.v4

install -d -m 0700 -o zvstatus -g zvstatus /var/lib/zivyaa-status
# The heartbeat's secret (made once, kept) and who is told when the main machine goes quiet. ALARM_TO starts as the alarm
# list the main machine uses; it should be an address that does not itself depend on the main machine (BACHA-KAAM).
if [ -f /etc/zivyaa-status/mail.env ]; then
  # One secret per watched row (subscribers/heartbeats.mjs): Works' main machine, the platform's staging machine, and the
  # platform's CI queue and nightly run.
  for k in HEARTBEAT_TOKEN HEARTBEAT_TOKEN_PLATFORM_STAGING HEARTBEAT_TOKEN_PLATFORM_CI_QUEUE HEARTBEAT_TOKEN_PLATFORM_CI_NIGHTLY; do
    grep -q "^$k=" /etc/zivyaa-status/mail.env || printf '%s=%s\n' "$k" "$(openssl rand -hex 24)" >> /etc/zivyaa-status/mail.env
  done
  grep -q '^ALARM_TO=' /etc/zivyaa-status/mail.env || printf 'ALARM_TO=hello@zivyaa.co.in
' >> /etc/zivyaa-status/mail.env
fi
[ -f /etc/zivyaa-status/mail.env ] && { chown zvstatus:zvstatus /etc/zivyaa-status/mail.env; chmod 0400 /etc/zivyaa-status/mail.env; }
(cd "$here/subscribers" && npm ci --omit=dev --no-audit --no-fund --ignore-scripts >/dev/null)

cat > /etc/systemd/system/zivyaa-status-api.service <<UNIT
[Unit]
Description=Status page subscriptions API (127.0.0.1:8090, behind Caddy)
After=network-online.target
Wants=network-online.target
[Service]
User=zvstatus
WorkingDirectory=$here/subscribers
ExecStart=/usr/bin/node --disable-warning=ExperimentalWarning server.mjs
Restart=always
RestartSec=3
MemoryMax=256M
NoNewPrivileges=yes
ProtectSystem=strict
ReadWritePaths=/var/lib/zivyaa-status
ProtectHome=yes
PrivateTmp=yes
[Install]
WantedBy=multi-user.target
UNIT
cat > /etc/systemd/system/zivyaa-status-watch.service <<UNIT
[Unit]
Description=Mail status subscribers what is new on the status page
After=network-online.target
Wants=network-online.target
[Service]
Type=oneshot
User=zvstatus
WorkingDirectory=$here/subscribers
ExecStart=/usr/bin/node --disable-warning=ExperimentalWarning watch.mjs
MemoryMax=256M
NoNewPrivileges=yes
ProtectSystem=strict
ReadWritePaths=/var/lib/zivyaa-status
ProtectHome=yes
PrivateTmp=yes
UNIT
cat > /etc/systemd/system/zivyaa-status-watch.timer <<UNIT
[Unit]
Description=Status subscribers' mails, every minute
[Timer]
OnCalendar=*:*:30
AccuracySec=5s
[Install]
WantedBy=timers.target
UNIT
cat > /etc/caddy/Caddyfile <<'CADDY'
# Written by machine/setup.sh (zivyaa-status repository) — change it there.
status-api.zivyaa.co.in {
	encode gzip
	header {
		Strict-Transport-Security "max-age=31536000"
		X-Content-Type-Options nosniff
		Referrer-Policy no-referrer
		-Server
	}
	request_body {
		max_size 8KB
	}
	reverse_proxy 127.0.0.1:8090 {
		header_up X-Real-IP {remote_host}
	}
}
CADDY
caddy validate --config /etc/caddy/Caddyfile >/dev/null && systemctl reload-or-restart caddy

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
systemctl enable --now zivyaa-status-api.service zivyaa-status-watch.timer >/dev/null
systemctl restart zivyaa-status-api.service
systemctl list-timers 'zivyaa-status-*' --no-pager
