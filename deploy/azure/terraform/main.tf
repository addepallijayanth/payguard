locals {
  name = "${var.prefix}-${var.environment}"

  tags = merge(
    {
      project     = "payguard"
      environment = var.environment
      managed_by  = "terraform"
      purpose     = "demo"
    },
    var.tags,
  )
}

resource "azurerm_resource_group" "this" {
  name     = "rg-${local.name}"
  location = var.location
  tags     = local.tags
}

# -------------------------------------------------------------------------------------------------- AKS
# Smallest sensible cluster: Free control plane (no SLA) and ONE system node pool that also runs the workloads.
# B-series sizes are not allowed for AKS system pools, so the default is a 2 vCPU / 8 GB AMD size with an
# ephemeral OS disk (no separate managed OS disk to pay for).
resource "azurerm_kubernetes_cluster" "this" {
  name                = "aks-${local.name}"
  location            = azurerm_resource_group.this.location
  resource_group_name = azurerm_resource_group.this.name
  dns_prefix          = local.name
  node_resource_group = "rg-${local.name}-nodes"
  kubernetes_version  = var.kubernetes_version
  sku_tier            = "Free"

  role_based_access_control_enabled = true
  oidc_issuer_enabled               = true # Workload Identity (e.g. External Secrets -> Key Vault without secrets)
  workload_identity_enabled         = true
  automatic_upgrade_channel         = "patch"
  node_os_upgrade_channel           = "NodeImage"
  image_cleaner_enabled             = true
  image_cleaner_interval_hours      = 48
  azure_policy_enabled              = false # add-on uses node resources; enable for policy-as-code demos

  default_node_pool {
    name                        = "system"
    vm_size                     = var.node_vm_size
    node_count                  = var.node_count
    auto_scaling_enabled        = false
    os_disk_type                = "Ephemeral"
    os_disk_size_gb             = var.os_disk_size_gb
    temporary_name_for_rotation = "systemtmp"
    tags                        = local.tags

    upgrade_settings {
      max_surge                     = "10%"
      drain_timeout_in_minutes      = 30
      node_soak_duration_in_minutes = 0
    }
  }

  identity {
    type = "SystemAssigned"
  }

  # Azure CNI Overlay powered by Cilium: pod IPs outside the VNet and NetworkPolicy enforcement for the chart's
  # default-deny policies (kubenet retires in 2028).
  network_profile {
    network_plugin      = "azure"
    network_plugin_mode = "overlay"
    network_data_plane  = "cilium"
    network_policy      = "cilium"
    load_balancer_sku   = "standard"
    outbound_type       = "loadBalancer"
    pod_cidr            = "10.244.0.0/16"
  }

  # Restrict the Kubernetes API to your IP(s) when set (recommended): ["203.0.113.10/32"].
  dynamic "api_server_access_profile" {
    for_each = length(var.api_server_authorized_ip_ranges) > 0 ? [1] : []
    content {
      authorized_ip_ranges = var.api_server_authorized_ip_ranges
    }
  }

  tags = local.tags
}

# -------------------------------------------------------------------------------------------------- budget
# E-mail alerts at 50% and 80% of actual spend and at 100% of forecast spend. Budgets only ALERT; they never stop
# resources. Azure for Students subscriptions do not support Cost Management budgets: set budget_enabled = false
# there (the credit itself is the hard cap, see README.md).
resource "azurerm_consumption_budget_resource_group" "this" {
  count = var.budget_enabled && var.budget_alert_email != "" ? 1 : 0

  name              = "budget-${local.name}"
  resource_group_id = azurerm_resource_group.this.id
  amount            = var.monthly_budget
  time_grain        = "Monthly"

  time_period {
    # Must be the first day of the current month; ignored after creation (see lifecycle).
    start_date = formatdate("YYYY-MM-01'T'00:00:00'Z'", timestamp())
  }

  notification {
    enabled        = true
    threshold      = 50
    operator       = "GreaterThanOrEqualTo"
    threshold_type = "Actual"
    contact_emails = [var.budget_alert_email]
  }

  notification {
    enabled        = true
    threshold      = 80
    operator       = "GreaterThanOrEqualTo"
    threshold_type = "Actual"
    contact_emails = [var.budget_alert_email]
  }

  notification {
    enabled        = true
    threshold      = 100
    operator       = "GreaterThanOrEqualTo"
    threshold_type = "Forecasted"
    contact_emails = [var.budget_alert_email]
  }

  lifecycle {
    ignore_changes = [time_period]
  }
}
