# Mock inputs only. Replace the network and management address privately.
name           = "warren-private-dev"
zone           = "us-chi1"
cluster_plan   = "dev-md"
network_cidr   = "172.24.20.0/24"
operator_cidrs = ["192.0.2.10/32"]

worker_groups = {
  workers = { plan = "STARTER-4xCPU-16GB", min = 2, initial = 2, max = 2 }
}
