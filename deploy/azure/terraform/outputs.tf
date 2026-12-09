output "resource_group_name" {
  description = "Resource group holding the cluster (and the budget)."
  value       = azurerm_resource_group.this.name
}

output "cluster_name" {
  description = "AKS cluster name."
  value       = azurerm_kubernetes_cluster.this.name
}

output "node_resource_group" {
  description = "Resource group AKS manages for nodes, load balancer, public IPs and disks."
  value       = azurerm_kubernetes_cluster.this.node_resource_group
}

output "kubernetes_version" {
  description = "Kubernetes version running on the cluster."
  value       = azurerm_kubernetes_cluster.this.current_kubernetes_version
}

output "oidc_issuer_url" {
  description = "OIDC issuer for Workload Identity federation."
  value       = azurerm_kubernetes_cluster.this.oidc_issuer_url
}

output "get_credentials_command" {
  description = "Merge the cluster credentials into ~/.kube/config."
  value       = "az aks get-credentials --resource-group ${azurerm_resource_group.this.name} --name ${azurerm_kubernetes_cluster.this.name}"
}

output "stop_command" {
  description = "Stop the cluster (VMs stop billing; load balancer, public IPs and disks keep billing)."
  value       = "az aks stop --resource-group ${azurerm_resource_group.this.name} --name ${azurerm_kubernetes_cluster.this.name}"
}

output "start_command" {
  description = "Start the cluster again."
  value       = "az aks start --resource-group ${azurerm_resource_group.this.name} --name ${azurerm_kubernetes_cluster.this.name}"
}

output "budget_created" {
  description = "Whether a Cost Management budget was created (needs budget_enabled and budget_alert_email)."
  value       = length(azurerm_consumption_budget_resource_group.this) > 0
}
