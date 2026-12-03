#!/usr/bin/env bash
# Render deploy/k8s/overlays/upcloud with the real kustomize (kubectl kustomize)
# and assert the TrentBrown/warren#1 contract on the actual output. Also check
# that the live overlay directory is gitignored. Needs kubectl and bun.
# Exits non-zero on the first failed assertion.
set -euo pipefail
REPO=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
cd "$REPO"

echo "kubectl $(kubectl version --client -o json | jq -r .clientVersion.gitVersion)"
kubectl kustomize deploy/k8s/overlays/upcloud | bun -e '
import { loadAll } from "js-yaml";
const docs = loadAll(await Bun.stdin.text()).filter(Boolean);
const fail = (msg) => { console.error(`FAIL: ${msg}`); process.exit(1); };
const ok = (msg) => console.log(`ok: ${msg}`);
const kinds = docs.map((d) => d.kind);
console.log(`rendered ${docs.length} objects: ${[...new Set(kinds)].sort().join(", ")}`);
for (const k of ["Secret", "Ingress"]) {
  if (kinds.includes(k)) fail(`render contains a ${k}`);
  ok(`no ${k}`);
}
if (docs.some((d) => d.kind === "Service" && d.spec?.type === "LoadBalancer")) fail("LoadBalancer Service");
ok("no LoadBalancer Service");
if (JSON.stringify(docs).includes("REPLACE_ME")) fail("REPLACE_ME placeholder rendered");
ok("no REPLACE_ME");
const pg = docs.find((d) => d.kind === "StatefulSet" && d.metadata?.name === "postgres");
if (!pg) fail("postgres StatefulSet missing");
ok("postgres StatefulSet present");
for (const n of ["postgres-backup", "postgres-backup-config"]) {
  if (docs.some((d) => d.metadata?.name === n)) fail(`GKE backup object ${n} rendered`);
}
ok("GKE backup layer absent");
const dep = docs.find((d) => d.kind === "Deployment" && d.metadata?.name === "warren");
const c = dep?.spec?.template?.spec?.containers?.[0];
if (!c) fail("warren Deployment container missing");
if (!String(c.image).startsWith("ghcr.io/OWNER/warren:")) fail(`control-plane image ${c.image}`);
ok(`control-plane image ${c.image}`);
const env = Object.fromEntries((c.env ?? []).map((e) => [e.name, e]));
if (!String(env.WARREN_K8S_AGENT_IMAGE?.value).startsWith("ghcr.io/OWNER/warren-agent:")) fail("agent image env");
if (!String(env.WARREN_K8S_INIT_IMAGE?.value).startsWith("ghcr.io/OWNER/warren-workspace-init:")) fail("init image env");
ok("agent and init image env point at GHCR placeholders");
if (env.WARREN_K8S_MAX_PROJECT_CONCURRENCY?.value !== "3") fail("concurrency cap is not 3");
ok("WARREN_K8S_MAX_PROJECT_CONCURRENCY=3");
const ref = env.CLAUDE_CODE_OAUTH_TOKEN?.valueFrom?.secretKeyRef;
if (!(ref?.name === "warren-secrets" && ref?.key === "claude-code-oauth-token" && ref?.optional === true)) fail("optional OAuth ref");
ok("CLAUDE_CODE_OAUTH_TOKEN <- warren-secrets/claude-code-oauth-token (optional)");
if (env.ANTHROPIC_API_KEY) fail("control plane still has ANTHROPIC_API_KEY");
ok("no ANTHROPIC_API_KEY on the control plane");
const sa = docs.find((d) => d.kind === "ServiceAccount" && d.metadata?.name === "warren");
if (!sa?.imagePullSecrets?.some((s) => s.name === "ghcr-pull")) fail("warren ServiceAccount lacks ghcr-pull");
ok("warren ServiceAccount carries ghcr-pull");
'
git check-ignore -v deploy/k8s/overlays/upcloud-live/kustomization.yaml
echo "ok: deploy/k8s/overlays/upcloud-live/ is gitignored"
