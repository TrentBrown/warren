terraform {
  required_version = ">= 1.13.0, < 2.0.0"

  required_providers {
    upcloud = {
      source  = "UpCloudLtd/upcloud"
      version = "= 5.50.1"
    }
  }
}

provider "upcloud" {}
