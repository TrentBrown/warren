# Synthetic addresses and UUID only. This file is a plan test, never a live profile.
mock_provider "upcloud" {
  mock_resource "upcloud_kubernetes_cluster" {
    defaults = { id = "00000000-0000-4000-8000-000000000010" }
  }
}

run "pilot_a" {
  command = plan
  variables {
    name           = "pilot-a-example"
    zone           = "us-chi1"
    cluster_plan   = "dev-md"
    network_cidr   = "172.25.90.0/24"
    operator_cidrs = ["192.0.2.10/32"]
    worker_groups = {
      workers = { plan = "STARTER-4xCPU-16GB", min = 2, initial = 2, max = 3 }
    }
  }
}
