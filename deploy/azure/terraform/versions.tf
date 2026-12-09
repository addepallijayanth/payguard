# Terraform and provider versions. CI runs `terraform fmt -check`, `terraform init -backend=false` and
# `terraform validate` only: nothing here is ever applied automatically (see README.md for costs).
terraform {
  required_version = ">= 1.9.0"

  required_providers {
    azurerm = {
      source = "hashicorp/azurerm"
      # 4.81 is the last 4.x release (5.0 shipped in July 2026). Moving to 5.x is a deliberate upgrade:
      # https://registry.terraform.io/providers/hashicorp/azurerm/latest/docs/guides/5.0-upgrade-guide
      version = "~> 4.81"
    }
  }

  # Local state by default (a personal sandbox). For a team, store state in Azure Storage:
  # backend "azurerm" {
  #   resource_group_name  = "rg-tfstate"
  #   storage_account_name = "<unique name>"
  #   container_name       = "tfstate"
  #   key                  = "payguard.tfstate"
  # }
}

provider "azurerm" {
  features {
    resource_group {
      # `terraform destroy` must always be able to remove everything (stopping spend matters more than safety
      # nets in a sandbox).
      prevent_deletion_if_contains_resources = false
    }
  }

  # Required for plan/apply since azurerm 4.0: set var.subscription_id or export ARM_SUBSCRIPTION_ID.
  subscription_id = var.subscription_id
}
