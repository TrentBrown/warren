# From watched identity to the retained readbacks

Companion excerpts for the [sampling verdicts](uks-codex-sampling-evidence.md). The same observer was used on both probes and the assignment. A process stop affects the sampling clock only. Successful terminal status, deletion and matching pull and removal evidence remain separate requirements.

### lifecycle.py

File SHA-256 `477553c3fc64c549881271ca7fff0586bc89c2b02acf731274292e1f02d5bea2`

Lines 37–130

```python
    def event(self, kind, pod):
        with self.lock:
            try:
                require(not self.failed and not self.gone)
                require(
                    kind in ("ADDED", "MODIFIED", "DELETED")
                    and (self.last is None) == (kind == "ADDED")
                )
                m = pod["metadata"]
                require(m["resourceVersion"] and m["resourceVersion"] != self.last)
                removing = kind == "DELETED" or "deletionTimestamp" in m
                # Enforce the same transition rules as the driver, including
                # short-lived regressions visible only on the watch.
                # The ordered pump has consumed every earlier event here.
                if (
                    self.on_execution is not None
                    and self.worker is None
                    and not removing
                    and pod["status"]["phase"] == "Failed"
                    and not any(
                        e.get("containerID")
                        for e in pod["status"].get("containerStatuses", [])
                    )
                ):
                    from reconcile import failed_watch

                    failed_watch(self.job, self.uid, self.secret_uid, pod, record=True)
                    require(False)  # latch a failure, never execution credit
                self.history.observe(pod, self.expected, self.uid, deleting=removing)
                observed = self.history._last
                if observed.executor and observed.executor[0]:
                    if self.worker is None and self.on_execution is not None:
                        self.on_execution(self.job, self.uid, self.secret_uid)
                    identity = observed.node, observed.executor
                    require(self.worker is None or self.worker == identity)
                    self.worker = identity
                require(observed.result not in ("failed",))
                require(not self.worker or observed.node == self.worker[0])
                if self.exit_detail is not None:
                    require(observed.exit_detail == self.exit_detail)
                if observed.result == "exiting":
                    require(
                        self.worker
                        and observed.executor == self.worker[1]
                        and observed.exit_detail
                    )
                    # A watched process exit can end the sample interval. It
                    # cannot prove Pod success or authorize removal or delivery.
                    detail = json.loads(observed.exit_detail)
                    require(
                        detail["exitCode"] == 0
                        and detail.get("signal", 0) == 0
                        and detail.get("reason") == "Completed"
                        and detail.get("containerID", observed.executor[0])
                        == observed.executor[0]
                    )
                    self.exit_detail = observed.exit_detail
                if removing or self.finished:
                    require(observed.result == "succeeded")
                if observed.result == "succeeded":
                    require(
                        observed.terminal
                        and self.worker
                        and observed.executor == self.worker[1]
                    )
                    require(not self.finished or self.finished == observed.terminal)
                    self.finished = observed.terminal
                self.gone = kind == "DELETED"
                self.last = m["resourceVersion"]
            except BaseException:
                self.failed = True
                raise

    def terminated(self, ident):
        with self.lock:
            require(
                not self.failed
                and self.job == ident["job"]
                and ident["pod"] == self.uid
                and ident["image"] == IMAGE
            )
            require(self.worker and self.worker[0] == ident["node"])
            cid, image_id, image = self.worker[1]
            require(cid == ident["container"])
            check_runtime_image(image_id, image)
            return bool(self.finished)

    def process_stopped(self, ident):
        # Both states are latched by this UID's uninterrupted watch. Validate
        # the identity even on the intermediate Running/terminated event.
        self.terminated(ident)
        with self.lock:
            require(not self.failed)
            return bool(self.exit_detail or self.finished)
```

Lines 155–158

```python
    def removed(self, ident):
        require(self.terminated(ident) and self.gone)
        require(not self.api.listing(CORE + "pods"))
        require(self.api.listing(CORE + "secrets?includeObject=None", meta=True) == [])
```

Lines 239–261

```python
    def pod(self, kind, obj):
        if kind == "ADDED":
            prior = self.reads.lifecycle
            require(prior is None or (prior.gone and prior.job in self.seals))
            step, record, _ = self.read_receipt()
            require(step in ("submitting", "pod") and record["image"] == IMAGE)
            m = obj["metadata"]
            require(record["job"] == m["name"])
            if step == "pod":
                require(record["pod"] == m["uid"])
            self.reads.lifecycle = Receipt(
                self.reads.api, m["name"], m["uid"], record["secret"], self.on_execution
            )
        require(self.reads.lifecycle is not None)
        self.reads.lifecycle.event(kind, obj)
        super().pod(kind, obj)

    def admit(self, job, receipt):
        diagnostic.stage("pod-watch")
        diagnostic.check("watch-receipt")
        self.wait_event(job, receipt["pod"], False)
        require(receipt["secret"] == self.reads.lifecycle.secret_uid)
        super().admit(job, receipt)
```

### collector.py

File SHA-256 `2ac4a6917e3bb3d5fd63e8a4b6e436c5ca30829c28223906c826d147fb4d466d`

Lines 111–127

```python
    def edge(self, ident, until):
        # All three fixed reads use the same pinned network agent. Check it
        # and the worker together on BOTH sides of each group, including
        # groups that end in teardown. No concurrent groups.
        with ThreadPoolExecutor(1) as pool:
            agent = pool.submit(self.io.agents.verify, ident["node"])
            pod = self.io.observation(ident, until)
            agent.result()
        return pod

    def prime(self, ident, until):
        self.boundary = None
        edge_started = time.monotonic()
        before = self.edge(ident, until)
        require(before is not None and time.monotonic() <= until)
        require(identify(before, ident["job"], ident["pod"]) == ident)
        self.boundary = (ident.copy(), before, edge_started)
```

Lines 132–225

```python
    def sample(self, ident, until):
        io = self.io
        if io.process_stopped(ident):
            return None
        job, uid, node = ident["job"], ident["pod"], ident["node"]
        diagnostic.check("sample-start")
        started = time.monotonic()
        # Consume the preceding end boundary once. A new assignment,
        # a delayed handoff or a pause requires new identity reads.
        prior, self.boundary = self.boundary, None
        if prior and prior[0] == ident and 0 <= started - prior[2] <= 0.5:
            before = prior[1]
        else:
            before = self.edge(ident, until)
        if before is None:
            return None
        require(identify(before, job, uid) == ident)
        from prepare_reads import prepare

        with prepare(io, ident, until) as ready:
            with ThreadPoolExecutor(5) as pool:
                calls = [
                    pool.submit(fn, *args)
                    for fn, args in [
                        (io.cep, (job,)),
                        (io.endpoints, (node,)),
                        (io.config, (node,)),
                        (io.health, (node,)),
                        (io.inventory, ()),
                    ]
                ]
                values = []
                for label, future in zip(
                    (
                        "endpoint-record",
                        "endpoint-list",
                        "agent-config",
                        "agent-health",
                        "host-inventory",
                    ),
                    calls,
                    strict=True,
                ):
                    diagnostic.check(label)
                    values.append(future.result())
            diagnostic.check("sample-end")
            edge_started = time.monotonic()
            after = Collector(ready()).edge(ident, until)
        if after is not None:
            require(
                identify(after, job, uid) == ident
                and before["status"]["podIPs"] == after["status"]["podIPs"]
            )
            require(before["status"]["podIP"] == after["status"]["podIP"])
        # Never convert an invalid endpoint, policy or health result into
        # an exit. Validate all parallel reads against the running identity.
        diagnostic.check("endpoint-join")
        cep, rows, config, health, pins = values
        try:
            if cep is None:
                diagnostic.check("endpoint-missing")
                require(isinstance(rows, list))
                for row in rows:
                    status = row["status"]
                    ext = status.get("external-identifiers", {})
                    require(
                        ext.get("pod-name") != NS + "/" + job
                        and ext.get("k8s-pod-uid") != uid
                    )
                    require(
                        not any(
                            a.get("ipv4") == before["status"]["podIP"]
                            for a in status.get("networking", {}).get("addressing", [])
                        )
                    )
                raise EndpointGone("CEP and endpoint removed")
            result = decode(before, *values[:4], ident, pins)
        except EndpointGone:
            # Disappearance alone earns no coverage. Require a prior sample,
            # unchanged host state and a matching exit inside the same gap.
            validate_host(config, health)
            diagnostic.check("endpoint-inventory")
            require(pins == self.io.inventory())
            diagnostic.check("endpoint-exit")
            while time.monotonic() < until:
                if io.process_stopped(ident):
                    return None
                time.sleep(0.01)
            raise TimeoutError("No watched exit for missing endpoint")
        diagnostic.check("sample-time")
        require(time.monotonic() - started <= 2)
        if after is not None:
            self.boundary = (ident.copy(), after, edge_started)
        return result
```

### campaign.py

File SHA-256 `81820f410ce1907e93d14426852207d37ae8d9d7161e59eceb48b04f1ac643f3`

Lines 11–40

```python
def validate_trace(owner, trace, nodes):
    require(owner["job"] == trace["job"])
    require(re.fullmatch("agent-[a-f0-9]{32}", owner["job"]))
    require(trace["namespace"] == NS and trace["node"] in nodes)
    require(trace["image"] == owner["image"] == IMAGE)
    require(
        trace["pull"] == "Pulled" and trace["exit"] == 0 and type(trace["exit"]) is int
    )
    require(
        trace["container"]
        and re.fullmatch("containerd://[0-9a-f]{64}", trace["container"])
    )
    from observer import check_policy

    check_policy(trace)
    require(trace["gaps"] == [])
    require(trace["lifecycle"] == ["created", "ready", "completed", "absent"])
    require(
        trace["initialVersion"]
        and trace["finalVersion"]
        and trace["initialVersion"] != trace["finalVersion"]
    )
    require(
        trace["secret"] == owner["secret"]
        and trace["pod"] == owner["pod"]
        and owner["secret"] != owner["pod"]
    )
    for t in ["secret", "pod"]:
        require(re.fullmatch(UID, trace[t]))
    require(trace["secretAbsent"] is True)
```

Lines 121–186

```python
                placements = set()
                observed = set()
                for index in range(3):
                    probe = index < 2
                    if not probe:
                        require(placements == nodes)
                    budget.require((3 - index) * 600)
                    host.empty()
                    host.verify_policies()
                    watch.guard()
                    tag = "attempt-" + str(index)
                    log.write(tag, dict(probe=probe, start=time.time()))

                    def before_release(job, receipt):
                        budget.require(1)
                        watch.guard()
                        trace = watch.closed(job)
                        require(job == receipt["job"])
                        validate_trace(receipt, trace, nodes)
                        require(
                            trace["pod"] not in observed
                            and trace["secret"] not in observed
                        )
                        if probe:
                            require(trace["node"] not in placements)

                        log.write(tag + "-sealed", trace)
                        watch.guard()
                        budget.require(1)

                    def recheck(receipt):
                        budget.require(1)
                        trace = log.read(tag + "-sealed")
                        require(
                            trace is not None and trace == watch.closed(receipt["job"])
                        )
                        validate_trace(receipt, trace, nodes)
                        watch.barrier()
                        budget.require(1)
                        watch.check_streams()

                    before_release.recheck = recheck
                    before_release.admit = watch.admit
                    with bounded_worker(budget), diagnostic.attempt(log, index):
                        report, receipt = host.run(probe, before_release)
                    trace = log.read(tag + "-sealed")
                    require(trace is not None and report.get("probe", False) is probe)
                    node = verified_coverage(report, receipt, trace, nodes)
                    require(trace == watch.closed(receipt["job"]))
                    observed.update([receipt["pod"], receipt["secret"]])
                    if probe:
                        placements.add(node)
                    else:
                        host.verify_git(report)
                    watch.guard()
                    host.empty()
                    budget.require(1)
                    log.write(
                        tag + "-closed",
                        dict(
                            job=report["job"],
                            node=node,
                            nonce=receipt["nonce"],
                            trace=digest(trace),
                        ),
                    )
```

## Placement reader

This independent readback produced the [placement rows](uks-codex-qualification-records.md#placementlog). The excerpt omits private host names, job identifiers and journal paths. The reader ran after restoration and did not change the exercise.

placement-read.py lines 22–46

```python
for i in range(3):
    key=f"attempt-{i}"
    if not read(key):
        print("Step",i+1,"not attempted")
        continue
    assert read(key)["probe"] is (i<2)
    sealed=read(key+"-sealed")
    closed=read(key+"-closed")
    if not closed:
        print("Step",i+1,"incomplete, sealed",bool(sealed))
        assert not read("local-complete")
        continue
    assert closed["trace"]==hashlib.sha256(json.dumps(sealed,sort_keys=True,separators=(",",":"),allow_nan=False).encode()).hexdigest()
    job=closed["job"]
    node=closed["node"]
    assert job==sealed["job"] and node==sealed["node"] and node in targets.values()
    assert (job in targets) is (i==1)
    if i==1:assert targets[job]==node and node not in seen and len(seen)==1
    if i==2:assert seen==set(targets.values())
    removed=read("removed-"+job)
    assert all(removed[k]==sealed[k] for k in ("job","pod","secret","image"))
    assert sealed["secretAbsent"] and sealed["exit"]==0 and sealed["pull"]=="Pulled" and sealed["gaps"]==[]
    print("Step",i+1,"verified node",sorted(targets.values()).index(node)+1,"targeted",job in targets,"policy samples",int(sealed["samples"]))
    seen.add(node)
print("Distinct verified nodes",len(seen),"local completion",bool(read("local-complete")))
```

verify.py lines 46–55

```python
    for i in range(3):
        tag=f"attempt-{i}"
        closed=log.read(tag+"-closed")
        if closed:
            tr=log.read(tag+"-sealed")
            assert closed["trace"]==digest_record(tr) and closed["node"]==tr["node"]
            assert tr["secretAbsent"] and tr["exit"]==0 and tr["pull"]=="Pulled" and tr["gaps"]==[]
            assert log.read("removed-"+tr["job"])["pod"]==tr["pod"]
            print("Completed",i,"samples",int(tr["samples"]),"verified removal")
            if i<2:nodes.add(tr["node"])
```
