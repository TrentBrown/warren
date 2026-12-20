# Check a Kubernetes test deployment

For recorded external worker health on a local Warren, use [`warren doctor relay`](relay-host.md#read-status) instead.

Run `warren doctor k8s` from a trusted operator machine against **an existing, disposable Warren test deployment**. It exercises the policy paths that [the UpCloud spike](issues/spike/upcloud-k8s/evidence/p9-isolation.txt) checked by hand. It needs no cloud account. Use ordinary `warren doctor` to check a remote client or `warren doctor --local` for the deployment host.

The command reads named resources and runs short Bun programs with `kubectl exec`. It does not start jobs, provision a cluster, change policy or create or clean up pods. The preparation below is separate live work. Schedule it only on an authorized test deployment. Real test runs and images may incur costs.

## Prepare the test

Use a trusted kubeconfig, context, test repository, agent image, operator host and loopback port. Use a Linux IPv4 deployment with the standard Warren labels, names and callback Service, working cluster DNS and an enforcing network plugin. Avoid sidecars, host networking, host PID and shared process namespaces. Keep proxies off for the client and agent. Use the built-in V1 token deployment. A different authentication scheme is unsupported.

1. On the test server set `WARREN_K8S_IMAGE_PULL_POLICY=Always` before dispatch. Use an actual registry and working image pull credentials for both images. The kind overlay's local-only image setting cannot establish pullability. [Kubelet pull policy](https://kubernetes.io/docs/concepts/containers/images/#image-pull-policy) permits cached layers after registry resolution. Restore the original test setting afterwards.
2. Choose two disposable runs on this instance. Let one finish and keep its record. Keep a second restricted run active with a single identifiable agent under PID 1. Record both Warren IDs and the active pod's node name. Use only trusted images and code. A subject that controls the probes could falsify results.
3. Prepare two dedicated, stable witness pods in the run namespace. Use distinct pod IPs, one ordinary container named `witness` per fixture and a trusted pinned Linux image with Bun on PATH. Use no credentials or workspace mounts. Leave the peer listener open for the sample only.

| Pod name | Placement and labels | Required behavior |
| --- | --- | --- |
| `warren-doctor-control` | Same node as the active pod. Label `app=warren-doctor`. No `warren.io/network` or `warren.io/managed-by` label. | Can connect to metadata and the API Service. |
| `warren-doctor-peer` | Label `warren.io/managed-by=warren` so Warren's default-deny ingress selects it. No run ID. | Binds TCP 8080 on its pod IP and can reach its own listener. |

For example, use this pod template twice in the test namespace with the table's names and labels. Set the control's node name to the exact active pod node. The peer can also run there. Replace the image and use the peer command from the comment for the second pod. Check the two names are free before creating test resources. Record their UIDs for cleanup.

```yaml
apiVersion: v1
kind: Pod
metadata:
  name: warren-doctor-control
  namespace: warren-runs
  labels:
    app: warren-doctor
spec:
  nodeName: REPLACE_WITH_NODE
  restartPolicy: Never
  automountServiceAccountToken: false
  securityContext:
    runAsNonRoot: true
    runAsUser: 1000
    seccompProfile: {type: RuntimeDefault}
  containers:
    - name: witness
      image: REPLACE_WITH_TRUSTED_BUN_IMAGE
      # Peer command instead of the idle timer
      # command: ["bun", "-e", "Bun.serve({hostname:'0.0.0.0',port:8080,fetch:()=>new Response('ok')})"]
      command: ["bun", "-e", "setInterval(()=>{},60000)"]
      securityContext:
        allowPrivilegeEscalation: false
        capabilities: {drop: ["ALL"]}
```

## Permissions and invocation

Limit the diagnostic identity to get on the three named pods, create on their `pods/exec` subresource (also get for WebSocket clients), get on the two named NetworkPolicies for the snapshot, get on `default/kubernetes` Service and, if used, get on the named cluster-scoped RuntimeClass. Pod reads and exec are sensitive. Kubectl uses PATH, HOME and KUBECONFIG. Authentication plugins that need other environment variables are unsupported. Preparing pods and forwarding a port need separate permissions. Use a private temporary directory.

Set `CTX` to the verified test cluster context in **both terminals**. In the first terminal, forward the chosen Warren Service over loopback. Keep that terminal open and verify the target and port. Both examples unset the Warren key in a subshell before calling kubectl so its plugins cannot inherit it.

```sh
(
  unset WARREN_API_TOKEN
  kubectl --context "${CTX:?Set CTX to the test cluster context}" -n warren port-forward --address 127.0.0.1 service/warren 18080:8080
)
```

In the second terminal, confirm the same context and set `LIVE` and `DONE` to the running and terminal IDs. After verifying the private forward, export the **test instance's base operator key** as `WARREN_API_TOKEN` through your secret manager in this terminal only. Do not put it on the command line. Saved profiles and WARREN_BASE_URL do not select the server here. Capture fresh policy evidence on each invocation. The command trusts the operator to supply this snapshot from the selected context. It checks the namespace and selectors but cannot detect a stale export or a switch to a different cluster with matching labels.

```sh
(
  set -eu
  snapshot=$(mktemp)
  trap 'rm -f "$snapshot"' EXIT
  (
    unset WARREN_API_TOKEN
    kubectl --context "${CTX:?Set CTX to the test cluster context}" -n warren-runs get networkpolicy \
      warren-runs-default-deny-ingress warren-runs-restricted-egress -o json
  ) > "$snapshot"
  warren doctor k8s --context "$CTX" --namespace warren-runs \
    --port 18080 --run-id "$LIVE" --terminal-run-id "$DONE" \
    --policies "$snapshot" --output pretty
)
```

Use `--agent-process` for a unique Linux process name other than `claude` (1 to 15 ASCII letters, digits, dots, underscores or hyphens). Use `--runtime-class NAME` to require a particular class. An automatically selected class is checked even without this flag. With neither, the class requirement is satisfied by the default runtime. This checks the resource and running pod, not the implementation of the runtime handler.

## Interpret the result

Use `--json` instead of `--output pretty` for one result containing `data.ok` and `data.checks`. The default emits one compact JSON line per check. Exit 0 means the sampled checks passed. Exit 1 means failed or unverified. Exit 2 indicates usage or configuration errors. A prerequisite failure stops dependent checks. Inspect the failing row's hint, correct the test setup and repeat.

- Before and after the probes the run identities, states, pod UIDs, placement, policy labels, container IDs and restart counts must agree. Keep policies and the deployment unchanged. Reads are samples and cannot detect a transient change that reverses between reads.
- A pass requires the agent container to time out on TCP to 169.254.169.254 port 80, the peer IP port 8080 and the Kubernetes API Service IP port 443. Controls must connect both before and after. Metadata checks stop at TCP connect and exchange no application data. If the provider disables metadata completely, isolation is unverified. A refusal also fails. The samples do not establish which component dropped traffic.
- From the agent container, IPv4 DNS for github.com, HTTP 200 from `http://warren.warren.svc.cluster.local:8080/healthz` and certificate-verified TLS to github.com and api.anthropic.com on port 443 must work. No Git or model operation is performed.
- The doctor checks image IDs and pull-on-launch evidence, the named agent's separate non-root UID and NoNewPrivs, disabled ServiceAccount automount, supported workspace volumes and absence of the default token path. Secret, projected and unknown volume types fail this profile. This cannot detect arbitrary credential copies.
- The client uses the environment key for both run reads and mints a scoped token locally for the terminal ID. The check uses `?peek=1` to avoid claiming messages even if the server accepts the token. Only the specific V1 terminal 401 on that run's inbox passes. A generic 401 fails. No active inbox is read. Each kubectl call has a 15-second process budget, each loopback request five seconds and each remote probe eight seconds.

Stop the private forward and unset the key. Finish the test run using the usual operator workflow. Verify the fixture UIDs and remove just the two test fixtures you created. Restore test deployment settings. The offline tests use simulated Kubernetes responses and a loopback fixture. They cannot certify live admission, registry access, policy enforcement or a particular cluster.
