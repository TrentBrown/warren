import { expect, test } from "bun:test";

if (process.platform === "linux") {
	for (const suite of [
		"test_codex_fences",
		"test_assignment",
		"test_supervised",
		"test_supervised_boundaries",
		"test_supervised_validation",
		"test_supervised_duration",
		"test_supervised_events",
		"test_supervised_order",
		"test_supervised_payload",
		"test_supervised_notices",
		"test_supervised_contract",
		"test_supervised_release",
		"test_supervised_transport",
		"test_supervised_native",
		"test_assignment_errors",
		"test_codex_admission",
		"test_codex_protocol",
		"qualification/test_qualification",
		"qualification/test_outputs",
		"qualification/test_item_events",
		"qualification/test_worker",
		"qualification/test_transport",
		"qualification/test_remote_delivery",
		"qualification/test_shutdown",
		"qualification/test_delivery",
		"qualification/test_browser",
		"qualification/test_release",
		"qualification/test_observations",
		"qualification/test_status_contract",
		"qualification/test_pod_topology",
		"qualification/test_deletion_receipts",
		"qualification/test_pod_lifecycle",
		"qualification/test_status_matrix",
		"qualification/test_removal_delivery",
		"qualification/test_teardown",
		"qualification/test_startup_readiness",
		"qualification/test_early_exit",
		"qualification/test_pod_receipt",
		"qualification/test_pod_tls",
		"qualification/test_check_transitions",
		"qualification/test_stop_readiness",
		"qualification/test_uks_profile",
		"qualification/test_pull_admission",
		"qualification/test_pull_trial",
		"qualification/test_inventory",
		"qualification/test_restricted",
		"qualification/test_owner_http",
		"qualification/test_lab_http",
		"qualification/test_closeout",
		"qualification/test_lab_pods",
		"qualification/test_pull_recovery",
		"qualification/test_pull_records",
		"qualification/test_uks_lifecycle",
		"test_codex_lifecycle",
	]) {
		test(`Warren Codex controller: ${suite}`, () => {
			const result = Bun.spawnSync(["python3", "-IB", `scripts/uks/agents/${suite}.py`], {
				timeout: 25000,
			});
			if (result.exitCode !== 0) throw Error(result.stderr.toString());
			expect(result.stderr.toString()).toContain("OK");
		}, 30000);
	}
}
