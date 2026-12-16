# Documentation address. Replace it with your own egress /32 before a live plan.
name           = "warren-uks"
zone           = "us-chi1"
cluster_plan   = "dev-md"
network_cidr   = "172.24.20.0/24"
operator_cidrs = ["192.0.2.10/32"]

worker_groups = {
  workers = { plan = "CLOUDNATIVE-4xCPU-8GB", min = 2, initial = 2, max = 10 }
}
