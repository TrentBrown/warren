resource "upcloud_router" "uks" {
  name = "${var.name}-router"
}

resource "upcloud_network" "uks" {
  name   = "${var.name}-network"
  zone   = var.zone
  router = upcloud_router.uks.id

  ip_network {
    family             = "IPv4"
    address            = var.network_cidr
    dhcp               = true
    dhcp_default_route = false
  }
}

resource "upcloud_kubernetes_cluster" "warren" {
  name    = var.name
  zone    = var.zone
  network = upcloud_network.uks.id
  plan    = var.cluster_plan

  # New nodes join from the private subnet, including on scale-up.
  control_plane_ip_filter = setunion(var.operator_cidrs, toset([var.network_cidr]))
  fetch_kubeconfig        = false
}

resource "upcloud_kubernetes_node_group" "workers" {
  for_each = var.worker_groups

  cluster    = upcloud_kubernetes_cluster.warren.id
  name       = each.key
  plan       = each.value.plan
  node_count = each.value.initial

  # The autoscaler owns subsequent resizes, even during unrelated updates.
  lifecycle {
    ignore_changes = [node_count]
  }
}

output "addons" {
  description = "Non-secret input for the local Kustomize renderer."
  value = {
    cluster_id = upcloud_kubernetes_cluster.warren.id
    groups     = { for name, group in var.worker_groups : name => { min = group.min, max = group.max } }
  }
}
