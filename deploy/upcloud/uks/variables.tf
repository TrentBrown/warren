variable "name" {
  description = "Unique UKS cluster name, also used to name the network and router."
  type        = string
  nullable    = false

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]*[a-z0-9]$", var.name))
    error_message = "Use a lower-case cluster name starting with a letter and ending with a letter or digit."
  }
}

variable "zone" {
  description = "UpCloud zone for the cluster and its private network."
  type        = string
  nullable    = false

  validation {
    condition     = length(trimspace(var.zone)) > 0
    error_message = "Specify an UpCloud zone."
  }
}

variable "cluster_plan" {
  type     = string
  nullable = false

  validation {
    condition     = contains(["dev-md", "prod-md-ha"], var.cluster_plan)
    error_message = "Choose dev-md or prod-md-ha."
  }
}

variable "network_cidr" {
  description = "Canonical subnet entirely inside one RFC 1918 range."
  type        = string
  nullable    = false

  validation {
    condition = try(
      format("%s/%d", cidrhost(var.network_cidr, 0), tonumber(split("/", var.network_cidr)[1])) == var.network_cidr &&
      anytrue([for block in ["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"] :
        cidrcontains(block, cidrhost(var.network_cidr, 0)) &&
        cidrcontains(block, cidrhost(var.network_cidr, -1))
      ]), false
    )
    error_message = "Use a canonical private IPv4 network CIDR such as 172.24.20.0/24."
  }
}

variable "operator_cidrs" {
  description = "Operator egress IPv4 addresses with /32 prefixes."
  type        = set(string)
  nullable    = false

  validation {
    condition = length(var.operator_cidrs) > 0 && alltrue([
      for cidr in var.operator_cidrs :
      try(format("%s/32", cidrhost(cidr, 0)) == cidr && can(cidrnetmask(cidr)), false)
    ])
    error_message = "Supply at least one IPv4 operator address, each with a /32 prefix."
  }
}

variable "worker_groups" {
  description = "Named Cloud Native or STARTER-4xCPU-16GB node groups. Initial counts apply only at creation."
  type = map(object({
    plan    = string
    min     = number
    initial = number
    max     = number
  }))
  nullable = false

  validation {
    condition = length(var.worker_groups) > 0 && alltrue([
      for name, group in var.worker_groups : try(
        can(regex("^[a-z]([a-z0-9-]*[a-z0-9])?$", name)) &&
        (group.plan == "STARTER-4xCPU-16GB" || can(regex("^CLOUDNATIVE-[1-9][0-9]*xCPU-[1-9][0-9]*GB$", group.plan))) &&
        1 <= group.min && group.min <= group.initial && group.initial <= group.max &&
        alltrue([for n in [group.min, group.initial, group.max] : floor(n) == n]),
        false
      )
    ])
    error_message = "Define at least one lower-case group with a Cloud Native plan or STARTER-4xCPU-16GB and integer counts 1 <= min <= initial <= max."
  }
}
