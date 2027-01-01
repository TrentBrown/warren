# How the UKS operator enforced the two-second bound

This assessment joins the original [readbacks](uks-codex-qualification-records.md) with the code that issued each seal. The two verdict columns below are deductions from each verified seal under operator `a88528b4f6855b658cd55e3e1d99b59b01cd428c1011dfe11ae31f30ffad994b`. They were derived offline after the trial. The operator never exported a maximum observed latency or a timestamp for every read.

| Attempt | SHA-256 of Pod UID | Node | Samples | Identity and consecutive checks ≤ 2 s | Last sample start to watched stop ≤ 2 s | Seal UTC | Close UTC |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | `5dcd6c6f3acdf48a0edf4f3d108ea2fc1c36c031b0ae94790ab400b31b01c6a5` | 2 | 7 | Pass | Pass | 21:31:27.986728 | 21:32:16.754261 |
| 1 | `a446fb0cfebe10dde8712fbf646249b621a9702ea1c52dc0969b73c4d80b2c9e` | 1 | 5 | Pass | Pass | 21:32:48.809988 | 21:33:54.419987 |
| 2 | `2444ec44115abe517a605e068a1daad8e50d4e22288d23ce6a3d772d84cc8043` | 2 | 27 | Pass | Pass | 21:34:45.210332 | 21:36:20.415324 |

## What a pass means

1. The application could start only after matching the watched Pod and container and passing two endpoint checks. Initial identity setup had its own deadline. The observer started the sampling clock after that setup. Each sample checked the worker, agent, endpoint, host inventory and policy. From sample two onward, validation had to finish within two seconds of the **previous sample's start**. This bounds the gap between the reads even when their durations vary.
2. A clean process exit from the same watch ended sampling. A sample crossing that exit could never advance the clock. The seal required a healthy watch and checked the final interval again. Waiting for final Pod success, deletion and the watch barrier could take longer. Those waits earned no extra sample credit.
3. For each row, the saved timeline records identity, both samples, acknowledgment, retirement, removal and closure. The placement reader compared the closure's digest to the seal and matched the Pod to the removal record. The ledger reader printed its UID hash. A separate readback in `verify.log` confirmed each count and removal. The [assignment](uks-codex-qualification-result.json) includes the third seal's digest. The two probe digests were checked on the controller and stayed there.
4. An empty gap list alone could never establish the bound. The observer constructs that list only after the conditions below. This argument relies on the reviewed operator, its protected journal and the saved audit results. It cannot independently replay individual reads, prove enforcement between samples or measure latency before the worker was admitted.

## Source of the verdict

These are exact excerpts of the one-use operator. Each SHA-256 refers to the entire source file in its release manifest. The [watch and release excerpts](uks-codex-watch-evidence.md) show how the same identity reached the seal and how the saved placement output was checked.

### observer.py

File SHA-256 `569ea9650cb0d5ea75204f043c182f96743249436840d1a2781b4926bdfda597`

Lines 18–18

```python
MAX_INTERVAL = 2.0
```

Lines 34–49

```python
def verify_sample(row, expected, pins):
    require(row["identity"] == expected and row["hostPins"] == pins)
    require(row["audit"] is False and row["localhost"] == "always")
    require(row["recording"] == "unverified" and row["mutation"] is False)
    require(row["realized"] == row["desired"])
    policy = row["realized"]
    require(
        set(policy) == {"revision", "enabled", "ingress", "egress", "cidrs", "ports"}
    )
    require(
        type(policy["revision"]) is int
        and policy["revision"] > 0
        and policy["enabled"] == "both"
    )
    require(policy["ingress"] == ["local-host"] and policy["egress"] == [])
    require(policy["cidrs"] == [] and policy["ports"] == [])
```

Lines 427–463

```python
    def background_failure(self, check, exc, started, previous=None):
        try:
            if check in diagnostic.CHECKS:
                now = time.monotonic()
                self.background.setdefault(
                    "first",
                    dict(
                        check=check,
                        outcome=diagnostic.category(exc),
                        read_ms=max(0, int((now - started) * 1000)),
                        gap_ms=None
                        if previous is None
                        else max(0, int((now - previous) * 1000)),
                    ),
                )
        finally:
            self.failure.set()

    def check_streams(self):
        if self.failure.is_set():
            diagnostic.check("watch-monitor")
            diagnostic.background(getattr(self, "background", {}).get("first"))
            require(False)
        require(len(self.streams) == 6 + len(getattr(self, "frozen", [])))
        for stream in self.streams:
            try:
                stream.check()
            except Exception:
                path = getattr(stream, "path", None)
                diagnostic.check(
                    "watch-pod"
                    if path == PODS
                    else "watch-node"
                    if path == NODES
                    else "watch-other"
                )
                raise
```

Lines 516–681

```python
    def guard(self):
        self.check_streams()
        try:
            require(self.source.inventory() == self.pins)
        except Exception:
            diagnostic.check("host-inventory")
            raise
        self.check_streams()

    def wait_event(self, job, uid, deleted):
        end = time.monotonic() + 6
        while time.monotonic() < end:
            self.guard()
            with self.lock:
                event = self.events.get(job)
                if event:
                    require(event["uid"] == uid)
                    if bool(event["end"]) == deleted:
                        return event.copy()
                    require(deleted)
            time.sleep(0.02)
        raise TimeoutError("Pod watch did not confirm transition")

    def admit(self, job, receipt):
        require(
            self.current is None and job == receipt["job"] and job not in self.seals
        )
        self.wait_event(job, receipt["pod"], False)
        ident = self.source.identify(job, receipt["pod"])
        require(
            ident["node"] in self.nodes
            and ident["job"] == job
            and ident["pod"] == receipt["pod"]
        )
        require(
            ident["image"] == IMAGE
            and re.fullmatch("containerd://[0-9a-f]{64}", ident["container"])
        )
        self.current = ident
        self.samples = 0
        self.revision = None
        self.last = None
        self.ended = None
        self.finished.clear()
        diagnostic.stage("sample-one")
        # Establish the first joint identity boundary before collecting policy.
        self.source.collector.prime(ident, time.monotonic() + MAX_INTERVAL)
        require(self.sample())
        diagnostic.stage("sample-two")
        require(self.sample())
        sampled_at = self.last
        diagnostic.stage("driver-ack")
        self.worker = threading.Thread(target=self.monitor, daemon=True)
        self.worker.start()

        # Returning from admit permits the supervisor to send SAVED pod.
        # Include diagnostic persistence and monitor startup in the gap.
        # A later monitor sample must not refresh the original admission time.
        diagnostic.check("watch-monitor")
        require(self.worker.is_alive() and not self.source.process_stopped(ident))
        self.check_streams()
        diagnostic.check("sample-time")
        require(0 <= time.monotonic() - sampled_at <= MAX_INTERVAL)
        diagnostic.check("begin")

    def end_sampling(self):
        # Read the clock *after* observing the stop. The thread may have
        # paused since obtaining the final row, while execution continued.
        ended = time.monotonic()
        diagnostic.check("sample-time")
        require(self.last is not None and 0 <= ended - self.last <= MAX_INTERVAL)
        self.ended = ended
        return False

    def sample(self):
        # The collector reads inventory alongside the endpoint. Check its pins
        # below and keep the separate inventory guard at every other boundary.
        self.check_streams()
        # The interval from the preceding acquisition START through
        # this observation bounds the gap between any two underlying reads.
        # No time spent reading or validating can move that anchor forward.
        started = time.monotonic()
        anchor = self.last if self.last is not None else started
        until = anchor + MAX_INTERVAL
        row = self.source.sample(self.current, until)
        self.check_streams()
        diagnostic.check("sample-time")
        require(anchor <= started <= time.monotonic() <= until)
        if row is None:
            diagnostic.check("sample-exit")
            require(self.source.process_stopped(self.current))
            self.end_sampling()
            self.guard()
            return False
        diagnostic.check("sample-validate")
        verify_sample(row, self.current, self.pins)
        diagnostic.check("sample-continuity")
        revision = (row["link"], row["endpoint"], row["realized"]["revision"])
        if self.revision is not None:
            require(revision == self.revision)
        if self.source.process_stopped(self.current):
            # A sample overlapping termination is validated but not counted.
            return self.end_sampling()
        diagnostic.check("sample-time")
        require(started <= time.monotonic() <= until)
        self.revision = revision
        self.last = started
        self.samples += 1
        return True

    def monitor(self):
        started = time.monotonic()
        with diagnostic.sampling() as local:
            try:
                delay = max(0.0, 0.2 - (time.monotonic() - self.last))
                while not self.finished.wait(delay):
                    started = time.monotonic()
                    local.check = "sample-start"
                    if not self.sample():
                        return
                    # Space starts by at least 200 ms without adding 200 ms
                    # of dead time to a slow read. No overlapping samples.
                    delay = max(0.0, 0.2 - (time.monotonic() - started))
            except BaseException as exc:
                self.background_failure(local.check, exc, started, self.last)

    def closed(self, job):
        self.guard()
        if job in self.seals:
            return self.seals[job].copy()
        ident = self.current
        require(ident["job"] == job)
        event = self.wait_event(job, ident["pod"], True)
        self.finished.set()
        self.worker.join(3)
        require(not self.worker.is_alive() and self.source.terminated(ident))
        end = self.source.removed(ident)
        require(
            end["secretAbsent"] is True and end["exit"] == 0 and end["pull"] == "Pulled"
        )
        require(0 <= (self.ended or time.monotonic()) - self.last <= MAX_INTERVAL)
        self.guard()
        trace = dict(
            **ident,
            namespace=NS,
            secret=end["secret"],
            secretAbsent=True,
            pull=end["pull"],
            exit=end["exit"],
            initialVersion=event["start"],
            finalVersion=event["end"],
            samples=self.samples,
            ingress="node-local-only",
            egress="deny-all",
            observed=["created", "absent"],
            scope="scripted-fixture",
            exceptions=["local-host"],
            execRecording="unverified",
            mutation=False,
            gaps=[],
            lifecycle=["created", "ready", "completed", "absent"],
        )
        check_policy(trace)
        self.seals[job] = trace
        self.current = None
        return trace.copy()
```
