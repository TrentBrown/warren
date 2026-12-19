import { callbackPort } from "../../../src/runtime/remote/pod.ts";
import { parseClient, printOffline } from "./relay-input.ts";

// Return argv only. No shell expansion, automatic connection, or operator profile.
export function relayClient(input: string) {
	const { apiIp, callbackIp, peer, podIp } = parseClient(input);
	return [
		"/usr/bin/ssh",
		"-F",
		"/dev/null",
		"-nNT",
		"-4",
		"-i",
		"/etc/warren-relay/client",
		"-o",
		"UserKnownHostsFile=/etc/warren-relay/known_hosts",
		"-o",
		"GlobalKnownHostsFile=none",
		"-o",
		"StrictHostKeyChecking=yes",
		"-o",
		"UpdateHostKeys=no",
		"-o",
		"IdentityAgent=none",
		"-o",
		"IdentitiesOnly=yes",
		"-o",
		"BatchMode=yes",
		"-o",
		"ExitOnForwardFailure=yes",
		"-o",
		"ConnectTimeout=10",
		"-o",
		"ServerAliveInterval=15",
		"-o",
		"ServerAliveCountMax=3",
		"-p",
		"2222",
		"-L",
		`${apiIp}:16443:${apiIp}:443`,
		"-R",
		`${podIp}:${callbackPort}:${callbackIp}:${callbackPort}`,
		`relay@${peer}`,
	];
}
if (import.meta.main) await printOffline(relayClient);
