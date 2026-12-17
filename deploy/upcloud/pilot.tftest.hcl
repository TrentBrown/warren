# Only used in the disposable preview with scripts/uks/pilot-fixture.ts.
mock_provider "upcloud" {
  mock_resource "upcloud_kubernetes_cluster" {
    defaults = { id = "00000000-0000-4000-8000-000000000010" }
  }
}

run "pilot" {
  command = plan

  assert {
    condition = (
      upcloud_kubernetes_cluster.warren.name == "mock-pilot" &&
      upcloud_kubernetes_cluster.warren.zone == "us-chi1" &&
      upcloud_kubernetes_cluster.warren.plan == "dev-md" &&
      upcloud_network.uks.zone == "us-chi1" &&
      upcloud_network.uks.ip_network[0].address == "172.25.90.0/24" &&
      upcloud_kubernetes_cluster.warren.control_plane_ip_filter == toset(["172.25.90.0/24", "8.8.8.8/32"]) &&
      !upcloud_kubernetes_cluster.warren.fetch_kubeconfig &&
      length(upcloud_kubernetes_node_group.workers) == 1 &&
      upcloud_kubernetes_node_group.workers["workers"].plan == "STARTER-4xCPU-16GB" &&
      upcloud_kubernetes_node_group.workers["workers"].node_count == 2 &&
      output.addons.groups == { workers = { min = 2, max = 3 } }
    )
    error_message = "Expected the Chicago Starter pilot with two to three workers."
  }
}
