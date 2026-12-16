#!/usr/bin/env bash
# Deploy the test Warren into the current UKS cluster (TrentBrown/warren#1).
# Secrets come from 0600 files in $WARREN_UKS_SECRETS: ghcr-pat, repo-pat,
# postgres-password, warren-api-token, claude-oauth-token. Real image refs and the
# git identity come from the gitignored deploy/k8s/overlays/upcloud-live overlay.
# Settings come from the environment:
#   WARREN_UKS_SECRETS  directory of 0600 credential files (default ~/.config/warren-uks-spike)
#   GHCR_OWNER          lower-case GHCR namespace that holds the three images (required)
#   GHCR_USER           GitHub login for the GHCR pull secret (deploy.sh only)
#   IMAGE_TAG           image tag (default: the short commit SHA of this checkout)

set -euo pipefail
C=${WARREN_UKS_SECRETS:-~/.config/warren-uks-spike}; REPO=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
: "${GHCR_USER:?set GHCR_USER to the GitHub login that owns the GHCR token}"
# Use the caller's KUBECONFIG or the original spike path.
export KUBECONFIG="${KUBECONFIG:-$HOME/.kube/uks.yaml}"
[ -r "$KUBECONFIG" ] || { echo "kubeconfig $KUBECONFIG not readable (set KUBECONFIG)" >&2; exit 2; }
cd "$REPO"
GHCR="$(tr -d '\n\r ' < "$C/ghcr-pat")"
PAT="$(tr -d '\n\r ' < "$C/repo-pat")"
# Command substitution removes LF. Also accept a single CRLF terminator.
PGPW="$(cat "$C/postgres-password")"
PGPW=${PGPW%$'\r'}
# Only the connection URI needs escaping. Keep the database Secret literal.
PGPW_URI="$(printf '%s' "$PGPW" | jq -sRr @uri)"
API="$(cat "$C/warren-api-token")"
API=${API%$'\r'}
OAT="$(tr -d '\n\r ' < "$C/claude-oauth-token")"
kubectl apply -f deploy/k8s/base/namespaces.yaml
for ns in warren warren-runs; do
  kubectl -n $ns create secret docker-registry ghcr-pull --docker-server=ghcr.io --docker-username="$GHCR_USER" --docker-password="$GHCR" --dry-run=client -o yaml | kubectl apply -f - >/dev/null
  kubectl -n $ns patch serviceaccount default -p '{"imagePullSecrets":[{"name":"ghcr-pull"}]}' >/dev/null
done
kubectl -n warren create secret generic postgres-credentials --from-literal=postgres-user=warren --from-literal=postgres-password="$PGPW" --from-literal=postgres-db=warren --dry-run=client -o yaml | kubectl apply -f - >/dev/null
kubectl -n warren create secret generic warren-secrets --from-literal=warren-api-token="$API" --from-literal=warren-db-url="postgres://warren:${PGPW_URI}@postgres.warren.svc:5432/warren" --from-literal=github-token="$PAT" --from-literal=claude-code-oauth-token="$OAT" --dry-run=client -o yaml | kubectl apply -f - >/dev/null
kubectl -n warren-runs create secret generic warren-git-token --from-literal=token="$PAT" --dry-run=client -o yaml | kubectl apply -f - >/dev/null
kubectl -n warren-runs create secret generic warren-anthropic-key --from-literal=oauth-token="$OAT" --dry-run=client -o yaml | kubectl apply -f - >/dev/null
kubectl apply -k deploy/k8s/overlays/upcloud-live
kubectl -n warren rollout status statefulset/postgres --timeout=300s
kubectl -n warren rollout status deploy/warren --timeout=420s
