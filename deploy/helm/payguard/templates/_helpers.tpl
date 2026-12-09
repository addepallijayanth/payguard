{{/* =================================================================================================
     Shared helpers for the PayGuard chart.
     ================================================================================================= */}}

{{/* Chart label value: name-version */}}
{{- define "payguard.chart" -}}
{{- printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{/* Selector labels. Input: dict "root" $ "name" <component name> */}}
{{- define "payguard.selectorLabels" -}}
app.kubernetes.io/name: {{ .name }}
app.kubernetes.io/instance: {{ .root.Release.Name }}
{{- end -}}

{{/* Full labels. Input: dict "root" $ "name" <name> "component" <app|infra|job|platform> */}}
{{- define "payguard.labels" -}}
{{ include "payguard.selectorLabels" . }}
app.kubernetes.io/part-of: payguard
app.kubernetes.io/component: {{ .component | default "app" }}
app.kubernetes.io/version: {{ .root.Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .root.Release.Service }}
helm.sh/chart: {{ include "payguard.chart" .root }}
{{- end -}}

{{/* Labels for resources that are not a named workload (ConfigMaps, Secrets, policies...). Input: $ */}}
{{- define "payguard.commonLabels" -}}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/part-of: payguard
app.kubernetes.io/managed-by: {{ .Release.Service }}
helm.sh/chart: {{ include "payguard.chart" . }}
{{- end -}}

{{/* Argo CD sync wave annotation (ignored by plain Helm). Input: wave as string */}}
{{- define "payguard.syncWave" -}}
argocd.argoproj.io/sync-wave: {{ . | quote }}
{{- end -}}

{{/* ---------------------------------------------------------------------------------------- URLs */}}
{{/* Public origin, e.g. http://localhost */}}
{{- define "payguard.appUrl" -}}
{{- .Values.global.publicUrl | trimSuffix "/" -}}
{{- end -}}

{{/* Keycloak path prefix, e.g. /auth ("" when Keycloak is served at the root) */}}
{{- define "payguard.authPath" -}}
{{- .Values.global.authPath | default "" | trimSuffix "/" -}}
{{- end -}}

{{/* Public Keycloak URL, e.g. http://localhost/auth */}}
{{- define "payguard.authUrl" -}}
{{- printf "%s%s" (include "payguard.appUrl" .) (include "payguard.authPath" .) -}}
{{- end -}}

{{/* Public token issuer, e.g. http://localhost/auth/realms/payguard (the "iss" every service validates) */}}
{{- define "payguard.issuer" -}}
{{- printf "%s/realms/%s" (include "payguard.authUrl" .) .Values.global.realm -}}
{{- end -}}

{{/* Same realm over the cluster network, e.g. http://keycloak:8080/auth/realms/payguard (JWKS, token endpoint) */}}
{{- define "payguard.internalIssuer" -}}
{{- printf "http://keycloak:8080%s/realms/%s" (include "payguard.authPath" .) .Values.global.realm -}}
{{- end -}}

{{/* Host part of the public URL, e.g. localhost */}}
{{- define "payguard.publicHost" -}}
{{- regexReplaceAll "^[a-z]+://([^/:]+).*$" (include "payguard.appUrl" .) "${1}" -}}
{{- end -}}

{{- define "payguard.kafkaBootstrap" -}}
{{- printf "%s-kafka-bootstrap:9092" .Values.kafka.name -}}
{{- end -}}

{{- define "payguard.postgresHost" -}}
{{- printf "%s-rw" .Values.postgres.name -}}
{{- end -}}

{{- define "payguard.secretName" -}}
{{- .Values.secrets.name | default "payguard-secrets" -}}
{{- end -}}

{{/* ---------------------------------------------------------------------------------------- images */}}
{{/* Input: dict "root" $ "name" <service> "image" <service image map or nil> */}}
{{- define "payguard.image" -}}
{{- $img := .image | default dict -}}
{{- $repo := $img.repository | default (printf "%s%s" .root.Values.global.image.repositoryPrefix .name) -}}
{{- $tag := $img.tag | default .root.Values.global.image.tag -}}
{{- printf "%s:%s" $repo (toString $tag) -}}
{{- end -}}

{{- define "payguard.imagePullSecrets" -}}
{{- with .Values.global.image.pullSecrets }}
imagePullSecrets:
  {{- toYaml . | nindent 2 }}
{{- end }}
{{- end -}}

{{/* ---------------------------------------------------------------------------------------- services */}}
{{/* Effective configuration of one service: runtimeDefaults.<runtime> deep-merged with the service entry
     (the service wins). Returned as YAML; callers use: include ... | fromYaml.
     Input: dict "root" $ "svc" <service map> */}}
{{- /* Merge with "set", not sprig's merge/mergeOverwrite: those treat false/0/"" as empty and silently
       drop overrides such as pdb.enabled=false. Top-level keys of the service replace the runtime default;
       "probes" merges per probe (a service can override only its liveness probe, say). */ -}}
{{- define "payguard.serviceConfig" -}}
{{- $runtime := .svc.runtime | default "java" -}}
{{- $merged := deepCopy (get .root.Values.runtimeDefaults $runtime | default dict) -}}
{{- range $key, $value := .svc -}}
{{- if and (eq $key "probes") (kindIs "map" $value) (kindIs "map" (get $merged "probes")) -}}
{{- $probes := get $merged "probes" -}}
{{- range $probe, $spec := $value -}}
{{- $_ := set $probes $probe $spec -}}
{{- end -}}
{{- else -}}
{{- $_ := set $merged $key $value -}}
{{- end -}}
{{- end -}}
{{- toYaml $merged -}}
{{- end -}}

{{/* "true" when the service is deployed in this release. Input: dict "root" $ "name" <name> "svc" <map> */}}
{{- define "payguard.serviceEnabled" -}}
{{- $enabled := and .root.Values.apps.enabled .svc.enabled -}}
{{- if eq (.svc.requires | default "") "ai" -}}
{{- $enabled = and $enabled .root.Values.ai.enabled -}}
{{- end -}}
{{- if $enabled -}}true{{- else -}}false{{- end -}}
{{- end -}}

{{/* "true" when something other than the Deployment owns the replica count (KEDA or an HPA), so the
     Deployment must not set spec.replicas (Helm upgrades would otherwise fight the autoscaler).
     Input: dict "root" $ "name" <name> "cfg" <effective config> */}}
{{- define "payguard.isAutoscaled" -}}
{{- if and .root.Values.keda.enabled (hasKey .root.Values.keda.scaledObjects .name) -}}true
{{- else if dig "hpa" "enabled" false .cfg -}}true
{{- else -}}false
{{- end -}}
{{- end -}}

{{/* Pod / container security contexts: global defaults with the service's overrides applied key by key
     ("set" keeps explicit false values, e.g. readOnlyRootFilesystem: false for Keycloak).
     Input: dict "root" $ "override" <map or nil> */}}
{{- define "payguard.podSecurityContext" -}}
{{- $sc := deepCopy .root.Values.global.podSecurityContext -}}
{{- range $key, $value := (.override | default dict) -}}
{{- $_ := set $sc $key $value -}}
{{- end -}}
{{- toYaml $sc -}}
{{- end -}}

{{- define "payguard.containerSecurityContext" -}}
{{- $sc := deepCopy .root.Values.global.containerSecurityContext -}}
{{- range $key, $value := (.override | default dict) -}}
{{- $_ := set $sc $key $value -}}
{{- end -}}
{{- toYaml $sc -}}
{{- end -}}
