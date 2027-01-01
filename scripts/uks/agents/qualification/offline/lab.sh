test "$PWD" = /tmp && test "${KUBECONFIG:-}" = /tmp/own && test "$0" = /agents/qualification/offline/lab.sh || exit 2
set -euo pipefail
umask 077
test "$(ip -o link show|wc -l)" = 1 && test -z "$(ip route)" || exit 2
trap 'for x in ${pids:-};do kill "$x" 2>/dev/null || true;done' EXIT
openssl genrsa -out sa.key 2048 2>/dev/null
openssl req -new -x509 -key sa.key -days 1 -subj '/CN=lab' -addext 'keyUsage=critical,keyCertSign,cRLSign' -out lab.crt
openssl req -new -newkey rsa:2048 -nodes -keyout client.key -subj '/CN=trial/O=system:masters' -out client.req 2>/dev/null
openssl x509 -req -in client.req -CA lab.crt -CAkey sa.key -CAcreateserial -days 1 -out client.crt 2>/dev/null
openssl req -new -newkey rsa:2048 -nodes -keyout server.key -subj '/CN=localhost' -out server.req 2>/dev/null
echo "subjectAltName=IP:127.0.0.1" >ext
openssl x509 -req -in server.req -CA lab.crt -CAkey sa.key -CAcreateserial -days 1 -out server.crt -extfile ext 2>/dev/null
kubectl config set-cluster lab --server=https://127.0.0.1:6443 --certificate-authority=/tmp/lab.crt
kubectl config set-credentials me --client-certificate=/tmp/client.crt --client-key=/tmp/client.key
kubectl config set-context lab --user=me --cluster=lab
kubectl config use-context lab
etcd \
    --data-dir=/tmp/etcd \
    --listen-client-urls=http://127.0.0.1:2379 \
    --advertise-client-urls=http://127.0.0.1:2379 \
    --listen-peer-urls=http://127.0.0.1:2380 >etcd.log 2>&1 &
pids=$!
kube-apiserver \
    --bind-address=127.0.0.1 \
    --advertise-address=127.0.0.1 \
    --etcd-servers=http://127.0.0.1:2379 \
    --service-cluster-ip-range=10.0.0.0/24 \
    --authorization-mode=RBAC \
    --client-ca-file=lab.crt \
    --tls-cert-file=server.crt \
    --tls-private-key-file=server.key \
    --service-account-key-file=sa.key \
    --service-account-signing-key-file=sa.key \
    --service-account-issuer=https://kubernetes.default.svc \
    --anonymous-auth=false >api.log 2>&1 &
pid=$!
pids+=" $pid"
for i in {1..60}; do
    if kubectl get --raw /readyz >/dev/null 2>&1; then break; fi
    kill -0 "$pid" || exit 1
    sleep .25
done
kubectl get --raw /readyz >/dev/null
kube-controller-manager \
    --bind-address=127.0.0.1 \
    --kubeconfig=/tmp/own \
    --authentication-kubeconfig=/tmp/own \
    --authorization-kubeconfig=/tmp/own \
    --leader-elect=false \
    --controllers=validatingadmissionpolicy-status-controller,serviceaccount \
    --service-account-private-key-file=sa.key \
    --root-ca-file=lab.crt \
    --cert-dir=/tmp/certs >cm.log 2>&1 &
pid=$!
pids+=" $pid"
python3 -IB /agents/qualification/offline/check.py
