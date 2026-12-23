import { inputJson, scope, serviceLink } from "../../../src/runtime/remote/profile.ts";
import { relayClient } from "./relay-client.ts";
import { printOffline } from "./relay-input.ts";

const identities = { forwarder: 61031, api: 61032, callback: 61033 };
type Role = keyof typeof identities;

function unit(role: Role, command: string) {
	const socket = role === "forwarder" ? "" : `/run/warren-${role}`;
	const bind = role === "forwarder" ? 16443 : role === "callback" ? 8443 : undefined;
	return [
		"[Unit]",
		`Description=Warren isolated ${role}`,
		"Requires=warren-relay-policy.service",
		"After=warren-relay-policy.service",
		"PartOf=warren-relay-policy.service",
		"[Service]",
		`User=${identities[role]}`,
		`Group=${identities[role]}`,
		"UMask=0077",
		`RootDirectory=/var/lib/warren-relay/${role}`,
		"NetworkNamespacePath=/run/netns/warren-relay",
		"PrivateDevices=yes",
		"PrivateTmp=yes",
		"ProtectHome=yes",
		"ProtectSystem=strict",
		"ProtectProc=invisible",
		"ProcSubset=pid",
		"ProtectKernelTunables=yes",
		"ProtectKernelModules=yes",
		"ProtectControlGroups=yes",
		"ProtectClock=yes",
		"ProtectHostname=yes",
		"NoNewPrivileges=yes",
		"CapabilityBoundingSet=",
		"AmbientCapabilities=",
		"RestrictNamespaces=yes",
		"RestrictSUIDSGID=yes",
		"LockPersonality=yes",
		"RestrictAddressFamilies=AF_INET AF_UNIX",
		"SystemCallFilter=~@mount @reboot @swap @module @raw-io @debug @obsolete",
		"SocketBindDeny=any",
		...(bind ? [`SocketBindAllow=ipv4:tcp:${bind}`] : []),
		...(socket
			? [
					`${role === "api" ? "BindPaths" : "BindReadOnlyPaths"}=${socket}`,
					...(role === "api" ? [`ReadWritePaths=${socket}`] : []),
				]
			: []),
		"StandardInput=null",
		"StandardOutput=null",
		"StandardError=null",
		"LimitCORE=0",
		"TasksMax=64",
		"MemoryMax=512M",
		"Restart=no",
		`ExecStart=${command}`,
		"",
	].join("\n");
}

// This table belongs in the empty, purpose-built network namespace only.
// Even loopback is default-deny. Only the two service-to-service connects
// can reach the aliases. The overlay must independently enforce the peer.
export function hostLayout(input: string) {
	const link = serviceLink.parse(inputJson(input));
	const {
		apiIp,
		peer,
		podIp,
		contract: { callbackIp },
	} = link;
	const ssh = relayClient(JSON.stringify({ apiIp, peer, podIp, callbackIp }));
	const files: Record<string, string> = {};
	for (const role of Object.keys(identities) as Role[]) {
		files[`warren-relay-${role}.service`] = unit(
			role,
			role === "forwarder" ? ssh.join(" ") : `/usr/bin/bun --no-env-file /service.js ${role}`,
		);
	}
	files["warren-relay-policy.service"] = `[Unit]
Description=Install Warren policy inside a fresh relay namespace
[Service]
Type=oneshot
RemainAfterExit=yes
NetworkNamespacePath=/run/netns/warren-relay
CapabilityBoundingSet=CAP_NET_ADMIN
NoNewPrivileges=yes
ExecStart=/usr/sbin/nft -f /etc/warren-relay/relay.nft
`;
	files["relay.nft"] = `table inet warren_relay {
 chain input {
  type filter hook input priority filter; policy drop;
  ct state established accept
  iifname "lo" ip daddr ${apiIp} tcp dport 16443 accept
  iifname "lo" ip daddr ${callbackIp} tcp dport 8443 accept
 }
 chain forward { type filter hook forward priority filter; policy drop; }
 chain output {
  type filter hook output priority filter; policy drop;
  ct state established accept
  meta skuid ${identities.forwarder} ip daddr ${peer} tcp dport 2222 accept
  meta skuid ${identities.forwarder} oifname "lo" ip daddr ${callbackIp} tcp dport 8443 accept
  meta skuid ${identities.api} oifname "lo" ip daddr ${apiIp} tcp dport 16443 accept
 }
}
`;
	return { scope: scope(link), files };
}
if (import.meta.main) await printOffline(hostLayout);
