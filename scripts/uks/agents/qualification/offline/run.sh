#!/usr/bin/env bash
# Only pre-provisioned test binaries. No host home, credentials or network.
set -euo pipefail
cd "$(dirname "$0")"
exec timeout 100 bwrap --unshare-all --die-with-parent --new-session \
  --ro-bind /usr /usr --symlink usr/bin /bin --symlink usr/sbin /sbin \
  --symlink usr/lib /lib --symlink usr/lib64 /lib64 \
  --ro-bind /etc/ssl/openssl.cnf /etc/ssl/openssl.cnf \
  --ro-bind "$1/kube-apiserver" /lab/kube-apiserver \
  --ro-bind "$1/kube-controller-manager" /lab/kube-controller-manager \
  --ro-bind "$1/etcd" /lab/etcd --ro-bind "$2" /lab/kubectl \
  --ro-bind "$(realpath ../..)" /agents --dev /dev --proc /proc --tmpfs /tmp \
  --chdir /tmp --clearenv --setenv PATH /lab:/usr/sbin:/usr/bin \
  --setenv HOME /tmp --setenv KUBECONFIG /tmp/own --setenv GOMAXPROCS 3 \
  -- /usr/bin/bash /agents/qualification/offline/lab.sh
