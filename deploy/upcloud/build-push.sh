#!/usr/bin/env bash
# Build each warren image, scan it for credential files, push it to GHCR (new
# packages are private; deploy.sh creates the pull secret),
# then delete it locally and prune the build cache before the next one
# (keeps a small build host from filling its disk).
# Log in first: docker login ghcr.io (a token with write:packages).
# Settings come from the environment:
#   WARREN_UKS_SECRETS  directory of 0600 credential files (default ~/.config/warren-uks-spike)
#   GHCR_OWNER          lower-case GHCR namespace that holds the three images (required)
#   GHCR_USER           GitHub login for the GHCR pull secret (deploy.sh only)
#   IMAGE_TAG           image tag (default: the short commit SHA of this checkout)

set -euo pipefail
REPO=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
SHA=${IMAGE_TAG:-$(git -C "$REPO" rev-parse --short=12 HEAD)}
: "${GHCR_OWNER:?set GHCR_OWNER to the lower-case GHCR namespace}"
cd "$REPO"
for spec in ${ONLY_SPECS:-"warren:Dockerfile" "warren-agent:deploy/docker/Dockerfile.agent" "warren-workspace-init:deploy/docker/Dockerfile.workspace-init"}; do
  name=${spec%%:*}; file=${spec#*:}; ref="ghcr.io/${GHCR_OWNER}/${name}:${SHA}"
  echo "==> $(date -u +%T) build $ref"
  sudo docker build --platform linux/amd64 -f "$file" -t "$ref" . 
  echo "==> $(date -u +%T) scan $ref for credential files"
  found=$(sudo docker run --rm --entrypoint sh "$ref" -c 'find / -xdev \( -name ".env" -o \( -name ".env.*" -not -name "*.example" \) -o -name ".credentials.json" -o -name "auth.json" -o -name "*.pem" -o -name "id_rsa*" -o -name "id_ed25519*" -o -name ".npmrc" -o -name ".netrc" -o -name "upctl.yaml" \) -not -path "/proc/*" -not -path "/usr/share/*" -not -path "/usr/lib/ssl/*" -not -path "/etc/ssl/*" -not -path "*/node_modules/*" -not -path "*/dist-packages/*" -not -path "*/site-packages/*" 2>/dev/null' || true)
  echo "credential-like files: ${found:-none}"
  if [ -n "$found" ]; then echo "STOP: review before pushing"; exit 3; fi
  echo "==> $(date -u +%T) push $ref"
  sudo docker push "$ref" | tail -1
  sudo docker image inspect "$ref" --format "size={{.Size}}"
  sudo docker rmi "$ref" >/dev/null
  sudo docker builder prune -af >/dev/null
  sudo docker image prune -af >/dev/null
  df -h / | tail -1
done
echo "==> done $(date -u +%T)"
