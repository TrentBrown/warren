#!/bin/sh
# Run as the dedicated non-root user. Only canonical private IPv4 literals
# may enter the two forwarding directives. Do not load ambient server config.
set -eu
umask 077
private_ip() {
  printf '%s\n' "$1" | LC_ALL=C awk -F '[.]' '
    NR != 1 || NF != 4 { exit 1 }
    {
      for (i = 1; i <= NF; i++)
        if ($i !~ /^(0|[1-9][0-9]?[0-9]?)$/ || $i > 255) exit 1
      if (!($1 == 10 || ($1 == 172 && $2 >= 16 && $2 <= 31) ||
            ($1 == 192 && $2 == 168))) exit 1
    }'
}
if [ "$#" -ne 0 ] || ! private_ip "${API_SERVICE_IP:-}" || ! private_ip "${POD_IP:-}" || [ "$API_SERVICE_IP" = "$POD_IP" ]; then
  echo 'Invalid relay addresses or arguments' >&2
  exit 1
fi

# Accept one plain key without options. Individual read-only mounts keep
# the authorized key below root-owned, non-writable image directories.
LC_ALL=C awk 'NR != 1 || NF != 2 || $1 != "ssh-ed25519" { exit 1 }
  END { if (NR != 1) exit 1 }' /etc/relay/authorized_key
ssh-keygen -l -f /etc/relay/authorized_key >/dev/null
cd /run/relay
mkdir -p private
chmod 700 private
cp /etc/relay/host private/host
chmod 600 private/host
cat > private/sshd_config <<CONFIG
ListenAddress 127.0.0.1:2222
HostKey /run/relay/private/host
PidFile none
AuthorizedKeysFile /etc/relay/authorized_key
AllowUsers relay
AuthenticationMethods publickey
PasswordAuthentication no
KbdInteractiveAuthentication no
UsePAM no
PermitRootLogin no
MaxSessions 0
AllowAgentForwarding no
AllowStreamLocalForwarding no
X11Forwarding no
PermitTunnel no
PermitTTY no
PermitUserRC no
ClientAliveInterval 15
ClientAliveCountMax 3
GatewayPorts clientspecified
PermitOpen $API_SERVICE_IP:443
PermitListen $POD_IP:8443
CONFIG
exec /usr/sbin/sshd -D -e -f /run/relay/private/sshd_config
