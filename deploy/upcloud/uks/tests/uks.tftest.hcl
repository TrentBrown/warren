# tofu test -var-file=example.tfvars. All runs use a mock provider and plan only.
mock_provider "upcloud" {
  mock_resource "upcloud_kubernetes_cluster" {
    defaults = { id = "00000000-0000-4000-8000-000000000010" }
  }
}

run "example" {
  command = plan

  assert {
    condition = (
      upcloud_kubernetes_cluster.warren.plan == "dev-md" &&
      upcloud_network.uks.router == upcloud_router.uks.id &&
      upcloud_kubernetes_cluster.warren.network == upcloud_network.uks.id &&
      upcloud_kubernetes_node_group.workers["workers"].cluster == upcloud_kubernetes_cluster.warren.id &&
      output.addons.cluster_id == "00000000-0000-4000-8000-000000000010" &&
      upcloud_kubernetes_cluster.warren.zone == upcloud_network.uks.zone &&
      upcloud_network.uks.ip_network[0].dhcp &&
      upcloud_network.uks.ip_network[0].address == "172.24.20.0/24" &&
      upcloud_kubernetes_cluster.warren.control_plane_ip_filter == toset(["172.24.20.0/24", "192.0.2.10/32"]) &&
      !upcloud_kubernetes_cluster.warren.fetch_kubeconfig
    )
    error_message = "Check development cluster, private network, API access and credential handling."
  }

  assert {
    condition = (
      length(upcloud_kubernetes_node_group.workers) == 1 &&
      upcloud_kubernetes_node_group.workers["workers"].plan == "CLOUDNATIVE-4xCPU-8GB" &&
      upcloud_kubernetes_node_group.workers["workers"].node_count == 2 &&
      output.addons.groups.workers == { min = 2, max = 10 }
    )
    error_message = "Expected two workers and a two-to-ten scaling range."
  }
}

run "production" {
  command = plan
  variables {
    cluster_plan   = "prod-md-ha"
    network_cidr   = "10.40.0.0/22"
    operator_cidrs = ["192.0.2.5/32", "192.0.2.5/32", "198.51.100.6/32"]
    worker_groups = {
      workers = { plan = "CLOUDNATIVE-4xCPU-8GB", min = 2, initial = 3, max = 5 }
      burst   = { plan = "CLOUDNATIVE-8xCPU-16GB", min = 1, initial = 1, max = 4 }
    }
  }

  assert {
    condition = (
      upcloud_kubernetes_cluster.warren.plan == "prod-md-ha" &&
      upcloud_network.uks.ip_network[0].address == "10.40.0.0/22" &&
      upcloud_kubernetes_cluster.warren.control_plane_ip_filter == toset(["10.40.0.0/22", "192.0.2.5/32", "198.51.100.6/32"]) &&
      upcloud_kubernetes_node_group.workers["workers"].node_count == 3 &&
      upcloud_kubernetes_node_group.workers["burst"].node_count == 1 &&
      output.addons.groups == { workers = { min = 2, max = 5 }, burst = { min = 1, max = 4 } }
    )
    error_message = "Expected the changed subnet, exact allowlist and both groups in the add-on handoff."
  }
}

run "public_network" {
  command = plan
  variables {
    network_cidr = "203.0.113.0/24"
  }
  expect_failures = [var.network_cidr]
}

run "crosses_private_range" {
  command = plan
  variables {
    network_cidr = "10.0.0.0/7"
  }
  expect_failures = [var.network_cidr]
}

run "host_bits" {
  command = plan
  variables {
    network_cidr = "192.168.1.2/24"
  }
  expect_failures = [var.network_cidr]
}

run "malformed" {
  command = plan
  variables {
    network_cidr = "10.0.0.0/33"
  }
  expect_failures = [var.network_cidr]
}

run "empty_operators" {
  command = plan
  variables {
    operator_cidrs = []
  }
  expect_failures = [var.operator_cidrs]
}

run "invalid_operator" {
  command = plan
  variables {
    operator_cidrs = ["300.0.0.1/32"]
  }
  expect_failures = [var.operator_cidrs]
}

run "open_api" {
  command = plan
  variables {
    operator_cidrs = ["0.0.0.0/0"]
  }
  expect_failures = [var.operator_cidrs]
}

run "operator_range" {
  command = plan
  variables {
    operator_cidrs = ["192.0.2.0/24"]
  }
  expect_failures = [var.operator_cidrs]
}

run "unsupported_cluster" {
  command = plan
  variables {
    cluster_plan = "other"
  }
  expect_failures = [var.cluster_plan]
}

run "empty_groups" {
  command = plan
  variables {
    worker_groups = {}
  }
  expect_failures = [var.worker_groups]
}

run "zero" {
  command = plan
  variables {
    worker_groups = { workers = { plan = "CLOUDNATIVE-4xCPU-8GB", min = 0, initial = 1, max = 3 } }
  }
  expect_failures = [var.worker_groups]
}

run "fractional" {
  command = plan
  variables {
    worker_groups = { workers = { plan = "CLOUDNATIVE-4xCPU-8GB", min = 1, initial = 1.5, max = 3 } }
  }
  expect_failures = [var.worker_groups]
}

run "inverted" {
  command = plan
  variables {
    worker_groups = { workers = { plan = "CLOUDNATIVE-4xCPU-8GB", min = 3, initial = 2, max = 1 } }
  }
  expect_failures = [var.worker_groups]
}

run "below_min" {
  command = plan
  variables {
    worker_groups = { workers = { plan = "CLOUDNATIVE-4xCPU-8GB", min = 2, initial = 1, max = 3 } }
  }
  expect_failures = [var.worker_groups]
}

run "above_max" {
  command = plan
  variables {
    worker_groups = { workers = { plan = "CLOUDNATIVE-4xCPU-8GB", min = 1, initial = 4, max = 3 } }
  }
  expect_failures = [var.worker_groups]
}

run "smaller_starter" {
  command = plan
  variables {
    worker_groups = { workers = { plan = "STARTER-2xCPU-4GB", min = 2, initial = 2, max = 3 } }
  }
  expect_failures = [var.worker_groups]
}

run "old_starter" {
  command = plan
  variables {
    worker_groups = { workers = { plan = "STARTER-4xCPU-8GB", min = 2, initial = 2, max = 3 } }
  }
  expect_failures = [var.worker_groups]
}

run "two_core_starter" {
  command = plan
  variables {
    worker_groups = { workers = { plan = "STARTER-2xCPU-16GB", min = 2, initial = 2, max = 3 } }
  }
  expect_failures = [var.worker_groups]
}

run "suffixed_starter" {
  command = plan
  variables {
    worker_groups = { workers = { plan = "STARTER-4xCPU-16GB-extra", min = 2, initial = 2, max = 3 } }
  }
  expect_failures = [var.worker_groups]
}

run "lowercase_starter" {
  command = plan
  variables {
    worker_groups = { workers = { plan = "starter-4xcpu-16gb", min = 2, initial = 2, max = 3 } }
  }
  expect_failures = [var.worker_groups]
}

run "malformed_starter" {
  command = plan
  variables {
    worker_groups = { workers = { plan = "STARTER-4xCPU16GB", min = 2, initial = 2, max = 3 } }
  }
  expect_failures = [var.worker_groups]
}

run "starter_zero" {
  command = plan
  variables {
    worker_groups = { workers = { plan = "STARTER-4xCPU-16GB", min = 0, initial = 2, max = 3 } }
  }
  expect_failures = [var.worker_groups]
}

run "starter_fractional" {
  command = plan
  variables {
    worker_groups = { workers = { plan = "STARTER-4xCPU-16GB", min = 2, initial = 2.5, max = 3 } }
  }
  expect_failures = [var.worker_groups]
}

run "starter_inverted" {
  command = plan
  variables {
    worker_groups = { workers = { plan = "STARTER-4xCPU-16GB", min = 2, initial = 3, max = 2 } }
  }
  expect_failures = [var.worker_groups]
}

run "burst" {
  command = plan

  variables {
    worker_groups = {
      workers = { plan = "STARTER-4xCPU-16GB", min = 2, initial = 2, max = 20 }
    }
  }

  assert {
    condition = (
      upcloud_kubernetes_cluster.warren.zone == "us-chi1" &&
      upcloud_kubernetes_cluster.warren.plan == "dev-md" &&
      !upcloud_kubernetes_cluster.warren.fetch_kubeconfig &&
      length(upcloud_kubernetes_node_group.workers) == 1 &&
      upcloud_kubernetes_node_group.workers["workers"].plan == "STARTER-4xCPU-16GB" &&
      upcloud_kubernetes_node_group.workers["workers"].node_count == 2 &&
      output.addons.groups == { workers = { min = 2, max = 20 } }
    )
    error_message = "Expected the separate Chicago Starter burst rehearsal with two to twenty workers."
  }
}
