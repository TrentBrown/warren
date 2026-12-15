import { z } from "zod";
import {
	AGENT_CONTAINER_NAME,
	resolveK8sPodConfig,
	serviceDnsCallbackUrl,
} from "../../runtime/k8s/pod-spec.ts";
import { check, type Subjects, WITNESS } from "./subjects.ts";

// Plain JS runs in the installed image, which can be older than this CLI.
// Values are separate argv entries. No shell, network payload to denied targets,
// process arguments, environment values or raw error messages in the response.
export const PROBE = String.raw`
const net = require("node:net");
const tls = require("node:tls");
const fs = require("node:fs");
const dns = require("node:dns").promises;
const [role, peer, service, agent, callback] = process.argv.slice(-5);
if (!["control","peer","agent"].includes(role)) process.exit(2);

function connect(host, port, secure = false) {
 return new Promise(resolve => {
  const socket = secure
   ? tls.connect({host, port, servername:host, rejectUnauthorized:true})
   : net.connect({host, port});
  function finish(value) {
   clearTimeout(timer);
   resolve(value);
   socket.destroy();
  }
  const timer = setTimeout(() => finish("timeout"), 3000);
  socket.once(secure ? "secureConnect" : "connect", () =>
   finish(!secure || socket.authorized ? "open" : "error"));
  socket.once("error", () => finish("error"));
  socket.once("close", () => finish("error"));
 });
}

function tokenAbsent() {
 try {
  fs.lstatSync("/var/run/secrets/kubernetes.io/serviceaccount/token");
  return false;
 } catch (err) { return err.code === "ENOENT"; }
}

function processStatus(pid) {
 const raw = fs.readFileSync("/proc/" + pid + "/status", "utf8");
 return Object.fromEntries(raw.split("\n").map(line => {
  const i = line.indexOf(":");
  return [line.slice(0,i),line.slice(i+1).trim()];
 }));
}
function agentPosture() {
 const entry = processStatus(1);
 const processes = new Map();
 for (const pid of fs.readdirSync("/proc").filter(n => /^\d+$/.test(n))) {
  try { processes.set(pid,processStatus(pid)); }
  catch (err) { if (err.code !== "ENOENT") throw err; }
 }
 const matches = [...processes.entries()].filter(([pid,p]) =>
  pid !== "1" && Number(pid) !== process.pid && p.Name === agent);
 if (matches.length !== 1) return false;
 const p = matches[0][1];
 const seen = new Set();
 let parent = p.PPid;
 while (parent !== "1") {
  if (!processes.has(parent) || seen.has(parent)) return false;
  seen.add(parent);
  parent = processes.get(parent).PPid;
 }
 const uid = p.Uid.split(/\s+/);
 const entryUid = entry.Uid.split(/\s+/);
 return uid.length === 4 && entryUid.length === 4 && uid.every(id =>
  /^[1-9]\d*$/.test(id) && !entryUid.includes(id)) &&
  p.NoNewPrivs === "1" && /^[RSD]/.test(p.State);
}
async function observe(){
 const metadata = "169.254.169.254";
 if(role==="peer") return {peer:await connect(peer,8080)};
 if(role==="control") {
  const [meta,api] = await Promise.all([connect(metadata,80), connect(service,443)]);
  return {meta,api};
 }
 const [meta,api,other,dnsOK,health,git,model] = await Promise.all([
  connect(metadata,80), connect(service,443), connect(peer,8080),
  dns.lookup("github.com",{family:4}).then(r=>net.isIPv4(r.address),()=>false),
  !Object.keys(process.env).some(k=>/^(https?|all)_proxy$/i.test(k) && process.env[k]) &&
  process.env.WARREN_API_URL === callback &&
   fetch(callback+"/healthz",{redirect:"error",signal:AbortSignal.timeout(4000)})
    .then(r=>r.status===200,()=>false),
  connect("github.com",443,true),connect("api.anthropic.com",443,true)
 ]);
 return {meta,api,peer:other,dnsOK,health,git,model,tokenAbsent:tokenAbsent(),agent:agentPosture()};
}
const deadline = setTimeout(()=>process.exit(2),8000);
observe().then(result=>{console.log(JSON.stringify(result));clearTimeout(deadline)},()=>process.exit(1));
`;

const connection = z.enum(["open", "error", "timeout"]);
const control = z.object({ meta: connection, api: connection });
const peer = z.object({ peer: connection });
const observation = control.extend({
	...peer.shape,
	dnsOK: z.boolean(),
	health: z.boolean(),
	git: connection,
	model: connection,
	tokenAbsent: z.boolean(),
	agent: z.boolean(),
});
export type Kubectl = (namespace: string, args: string[]) => Promise<unknown>;

export async function probeSubjects(kube: Kubectl, subjects: Subjects, agent: string) {
	const { live, peer: other, control: witness, serviceIP } = subjects;
	const callback = serviceDnsCallbackUrl(resolveK8sPodConfig({}));
	const run = (name: string, role: string, container: string) =>
		kube(live.metadata.namespace, [
			"exec",
			name,
			"-c",
			container,
			"--",
			"bun",
			"-e",
			PROBE,
			"--",
			role,
			other.status.podIP,
			serviceIP,
			agent,
			callback,
		]);
	async function controls() {
		const [independent, self] = await Promise.all([
			run(witness.metadata.name, "control", WITNESS),
			run(other.metadata.name, "peer", WITNESS),
		]);
		return { ...control.parse(independent), ...peer.parse(self) };
	}
	const before = await controls();
	const source = observation.parse(await run(live.metadata.name, "agent", AGENT_CONTAINER_NAME));
	const after = await controls();
	const denied = (key: keyof typeof before) =>
		before[key] === "open" && source[key] === "timeout" && after[key] === "open";
	return {
		tokenAbsent: source.tokenAbsent,
		checks: [
			check(
				"metadata_blocked",
				denied("meta"),
				"Check same-node metadata reachability in the control and restricted egress.",
			),
			check(
				"peer_blocked",
				denied("peer"),
				"Check the peer listener on its pod IP and run isolation.",
			),
			check(
				"api_blocked",
				denied("api"),
				"Check the control can reach the Kubernetes Service and the run cannot.",
			),
			check("dns", source.dnsOK, "Check cluster DNS resolution for github.com."),
			check(
				"callback",
				source.health,
				"Check WARREN_API_URL and the standard Warren Service /healthz.",
			),
			check("git_tls", source.git === "open", "Check TLS access to github.com:443."),
			check("model_tls", source.model === "open", "Check TLS access to api.anthropic.com:443."),
			check(
				"agent_uid",
				source.agent,
				"Check the named process under PID 1, its UID split and NoNewPrivs.",
			),
		],
	};
}
