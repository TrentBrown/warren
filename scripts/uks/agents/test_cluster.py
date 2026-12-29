"""Exercise the real kubectl transport against an offline executable."""

import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
from session_fixtures import CONFIG, SessionFixture

import supervisor as op

FAKE = r"""
import hashlib,json,sys
from pathlib import Path
base=Path(__file__).parent
record=base/'pod'
calls=base/'calls'
packet=base/'packet'
def log(action):
    with calls.open('a') as out:
        print(action,file=out)
assert sys.argv[2] in ('offline', str(base/'offline'))
assert sys.argv[1:7]==['--kubeconfig',sys.argv[2],'--context','test','--namespace','warren-supervised']
args=sys.argv[7:]
if args[0]=='--request-timeout=20s': args=args[1:]
cmd=args[0]
uid='12345678-0000-0000-0000-000000000000'
if cmd=='create':
    data=json.load(sys.stdin)
    data['metadata']['uid']=uid
    data['status']={'phase':'Running','containerStatuses':[
        {'name':name,'ready':True,'restartCount':0,'state':{'running':{}}}
        for name in ('agent','checks')]}
    record.write_text(json.dumps(data))
    log(cmd)
    print(record.read_text())
elif cmd=='get':
    if record.exists():
        assert args[2]==json.loads(record.read_text())['metadata']['name']
        print(record.read_text())
    else:
        log('absent')
elif cmd=='delete':
    job=json.loads(record.read_text())['metadata']['name']
    assert args[1:]==['--raw','/api/v1/namespaces/warren-supervised/pods/'+job,'-f','-']
    assert json.load(sys.stdin)['preconditions']=={'uid':uid}
    record.unlink()
    log(cmd)
else:
    assert cmd=='exec'
    obj=json.loads(record.read_text())
    assert args[args.index('-c')-1]==obj['metadata']['name']
    if 'checks' in args:
        assert args[-2:]==[uid,'/usr/bin/true']
        assert 'cp -R /workspace/.' in args[-4]
        log('tests')
    else:
        assert args[-1]==uid and 'agent' in args
        action=args[-2]
        log(action)
        if action=='load':
            print('READY',uid,flush=True)
            raw=sys.stdin.buffer.read()
            assert hashlib.sha256(raw).hexdigest()==obj['spec']['containers'][0]['env'][-1]['value']
            packet.write_bytes(raw.split(b'\0',1)[1])
        elif action=='save':
            raw=packet.read_bytes()
            sys.stdout.buffer.write(hashlib.sha256(raw).digest()+raw)
        elif action=='open':
            assert args[1]=='-it'
            if (base/'hold').exists():
                import tty,signal
                tty.setraw(0)
                print('RAW SESSION',flush=True)
                signal.pause()
        else:
            assert action=='logout'
"""


class Transport(SessionFixture):
    def setUp(self):
        super().setUp()
        fake = self.root / "kubectl"
        fake.write_text("#!" + sys.executable + " -IB\n" + FAKE)
        fake.chmod(0o700)
        self.enterContext(patch.object(op, "confirm", return_value=True))

    def controller(self, job):
        s = op.Supervisor(self.store, job, CONFIG)
        s.cluster.env["PATH"] = str(self.root)
        return s

    def actions(self):
        return (self.root / "calls").read_text().splitlines()

    def test_full_transport(self):
        job = self.job()
        self.controller(job).start()
        self.assertEqual(
            self.actions(), ["create", "load", "open", "tests", "save", "delete", "absent"]
        )
        self.assertEqual(self.store.result(job)["commit"], self.base)

    def test_recovery_after_transient_probe_failure(self):
        job = self.job()
        s = self.controller(job)
        with (
            patch.object(s.cluster, "remove", side_effect=TimeoutError),
            self.assertRaises(TimeoutError),
        ):
            s.start()
        recovery = self.controller(job)
        read = recovery.cluster.get
        calls = 0

        def transient():
            nonlocal calls
            calls += 1
            if calls == 1:
                raise TimeoutError
            return read()

        recovery.cluster.get = transient
        recovery.reconcile()
        self.assertEqual(self.actions()[-2:], ["delete", "absent"])
        self.assertFalse(self.store.get(job)["reserved"])

    def test_reconcile_reachable_login(self):
        job = self.job()
        s = self.controller(job)
        with (
            patch.object(s.cluster, "remove", side_effect=TimeoutError),
            self.assertRaises(TimeoutError),
        ):
            s.start()
        self.store.phase(job, "interactive")
        # The checks container exited while the native session was still up.
        import json

        path = self.root / "pod"
        data = json.loads(path.read_text())
        data["status"]["containerStatuses"][1].update(ready=False, state={"terminated": {}})
        path.write_text(json.dumps(data))
        self.controller(job).reconcile()
        self.assertEqual(self.actions()[-3:], ["logout", "delete", "absent"])
        self.assertEqual(self.store.status(job)["state"], "failed")


if __name__ == "__main__":
    unittest.main()
