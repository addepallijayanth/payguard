variable "subscription_id" {
  description = "Azure subscription ID. Leave null to use the ARM_SUBSCRIPTION_ID environment variable (az account show --query id -o tsv)."
  type        = string
  default     = null
}

variable "prefix" {
  description = "Name prefix for every resource."
  type        = string
  default     = "payguard"

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{1,20}$", var.prefix))
    error_message = "prefix must be 2-21 lower-case letters, digits or dashes, starting with a letter."
  }
}

variable "environment" {
  description = "Environment name used in resource names and tags."
  type        = string
  default     = "dev"
}

variable "location" {
  description = "Azure region. Central India is close to Indian users and cheaper for AMD sizes than East US; Azure for Students subscriptions may only allow a few regions (check Policy -> Assignments)."
  type        = string
  default     = "centralindia"
}

variable "kubernetes_version" {
  description = "AKS Kubernetes version (for example \"1.34\"). null = the default version AKS offers at creation; patch upgrades are automatic."
  type        = string
  default     = null
}

variable "node_vm_size" {
  description = "VM size of the single node pool. Must have >= 2 vCPU and >= 4 GB RAM and must not be B-series (AKS system pool rules). Standard_D2ads_v5 = 2 vCPU / 8 GB with a 75 GB local disk for the ephemeral OS disk."
  type        = string
  default     = "Standard_D2ads_v5"
}

variable "node_count" {
  description = "Number of nodes. 1 keeps the cost minimal; 2 if pods stay Pending (doubles the compute cost)."
  type        = number
  default     = 1

  validation {
    condition     = var.node_count >= 1 && var.node_count <= 3
    error_message = "node_count must be between 1 and 3 for this sandbox."
  }
}

variable "os_disk_size_gb" {
  description = "Ephemeral OS disk size; must fit in the VM's local (temp) disk (75 GB for Standard_D2ads_v5)."
  type        = number
  default     = 64
}

variable "api_server_authorized_ip_ranges" {
  description = "CIDRs allowed to reach the Kubernetes API (your public IP as x.x.x.x/32). Empty = reachable from anywhere (authentication still required)."
  type        = list(string)
  default     = []
}

variable "budget_enabled" {
  description = "Create a monthly Cost Management budget with e-mail alerts. Set false on Azure for Students (unsupported offer)."
  type        = bool
  default     = true
}

variable "monthly_budget" {
  description = "Monthly budget amount in the subscription's billing currency (for example 20 for USD 20, or 1700 for INR 1,700)."
  type        = number
  default     = 20

  validation {
    condition     = var.monthly_budget >= 1
    error_message = "monthly_budget must be at least 1."
  }
}

variable "budget_alert_email" {
  description = "E-mail address for budget alerts. The budget is only created when this is set."
  type        = string
  default     = ""
}

variable "tags" {
  description = "Extra tags for every resource."
  type        = map(string)
  default     = {}
}
