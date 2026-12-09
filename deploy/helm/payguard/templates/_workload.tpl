{{/* =================================================================================================
     Workload renderers shared by every entry of .Values.services (see templates/services.yaml).
     Input for each: dict "root" $ "name" <service name> "cfg" <effective config from payguard.serviceConfig>
     ================================================================================================= */}}

{{/* ---------------------------------------------------------------------------------------- Deployment */}}
{{- define "payguard.deployment" -}}
{{- $root := .root -}}
{{- $name := .name -}}
{{- $cfg := .cfg -}}
{{- $image := include "payguard.image" (dict "root" $root "name" $name "image" $cfg.image) -}}
{{- $pullPolicy := dig "image" "pullPolicy" $root.Values.global.image.pullPolicy $cfg -}}
{{- $containerSC := include "payguard.containerSecurityContext" (dict "root" $root "override" $cfg.containerSecurityContext) -}}
{{- $probes := $cfg.probes | default dict -}}
apiVersion: apps/v1
kind: Deployment
metadata:
  name: {{ $name }}
  labels:
    {{- include "payguard.labels" (dict "root" $root "name" $name "component" "app") | nindent 4 }}
  annotations:
    {{- include "payguard.syncWave" "0" | nindent 4 }}
spec:
  {{- if ne (include "payguard.isAutoscaled" (dict "root" $root "name" $name "cfg" $cfg)) "true" }}
  replicas: {{ int ($cfg.replicas | default 1) }}
  {{- end }}
  revisionHistoryLimit: 3
  selector:
    matchLabels:
      {{- include "payguard.selectorLabels" (dict "root" $root "name" $name) | nindent 6 }}
  strategy:
    type: RollingUpdate
    rollingUpdate:
      maxSurge: 1
      maxUnavailable: 0
  template:
    metadata:
      labels:
        {{- include "payguard.labels" (dict "root" $root "name" $name "component" "app") | nindent 8 }}
        payguard.io/egress: restricted
      annotations:
        checksum/env: {{ include (print $root.Template.BasePath "/configmap-env.yaml") $root | sha256sum }}
        checksum/secret: {{ include (print $root.Template.BasePath "/secret.yaml") $root | sha256sum }}
    spec:
      serviceAccountName: payguard
      automountServiceAccountToken: false
      enableServiceLinks: false
      terminationGracePeriodSeconds: {{ int ($cfg.terminationGracePeriodSeconds | default 30) }}
      {{- include "payguard.imagePullSecrets" $root | nindent 6 }}
      securityContext:
        {{- include "payguard.podSecurityContext" (dict "root" $root "override" $cfg.podSecurityContext) | nindent 8 }}
      {{- if $root.Values.global.topologySpread }}
      topologySpreadConstraints:
        - maxSkew: 1
          topologyKey: kubernetes.io/hostname
          whenUnsatisfiable: ScheduleAnyway
          labelSelector:
            matchLabels:
              {{- include "payguard.selectorLabels" (dict "root" $root "name" $name) | nindent 14 }}
      {{- end }}
      {{- $waitFor := $cfg.waitFor | default list }}
      {{- $shell := $cfg.waitForShell | default "" }}
      {{- $copies := $cfg.writableCopies | default list }}
      {{- if or $copies (and $waitFor $shell) }}
      initContainers:
        {{- if $copies }}
        # The image writes into these paths at start (e.g. nginx regenerates config.js): copy the image content
        # into emptyDirs so the root filesystem can stay read-only.
        - name: prepare-writable-dirs
          image: {{ $image }}
          imagePullPolicy: {{ $pullPolicy }}
          command: ["sh", "-c"]
          args:
            - |
              set -e
              {{- range $i, $path := $copies }}
              cp -R {{ $path }}/. /writable-copy/{{ $i }}/
              {{- end }}
          securityContext:
            {{- $containerSC | nindent 12 }}
          resources:
            requests: { cpu: 10m, memory: 16Mi }
            limits: { memory: 64Mi }
          volumeMounts:
            {{- range $i, $path := $copies }}
            - name: copy-{{ $i }}
              mountPath: /writable-copy/{{ $i }}
            {{- end }}
        {{- end }}
        {{- if and $waitFor $shell }}
        # Waits until dependencies accept TCP connections, so the app starts once instead of crash-looping
        # (CrashLoopBackOff back-off can delay readiness by minutes after the dependency is already up).
        - name: wait-for-dependencies
          image: {{ $image }}
          imagePullPolicy: {{ $pullPolicy }}
          {{- if eq $shell "python" }}
          command:
            - python
            - -c
            - |
              import socket, sys, time
              for target in sys.argv[1:]:
                  host, port = target.rsplit(":", 1)
                  while True:
                      try:
                          socket.create_connection((host, int(port)), timeout=2).close()
                          print(target, "is reachable", flush=True)
                          break
                      except OSError:
                          print("waiting for", target, flush=True)
                          time.sleep(2)
          {{- else }}
          command:
            - bash
            - -c
            - |
              for target in "$@"; do
                host="${target%:*}"; port="${target##*:}"
                until (exec 3<>"/dev/tcp/${host}/${port}") 2>/dev/null; do
                  echo "waiting for ${target}"; sleep 2
                done
                echo "${target} is reachable"
              done
            - wait-for
          {{- end }}
          args:
            {{- range $waitFor }}
            - {{ tpl (toString .) $root | quote }}
            {{- end }}
          securityContext:
            {{- $containerSC | nindent 12 }}
          resources:
            requests: { cpu: 10m, memory: 16Mi }
            limits: { memory: 64Mi }
        {{- end }}
      {{- end }}
      containers:
        - name: {{ $name }}
          image: {{ $image }}
          imagePullPolicy: {{ $pullPolicy }}
          ports:
            - name: http
              containerPort: {{ int $cfg.port }}
              protocol: TCP
          envFrom:
            - configMapRef:
                name: payguard-env
          env:
            - name: POD_NAME
              valueFrom:
                fieldRef:
                  fieldPath: metadata.name
            - name: POD_NAMESPACE
              valueFrom:
                fieldRef:
                  fieldPath: metadata.namespace
            {{- with $cfg.datasource }}
            {{- $db := get $root.Values.postgres.databases . }}
            - name: SPRING_DATASOURCE_URL
              value: {{ printf "jdbc:postgresql://%s:5432/%s" (include "payguard.postgresHost" $root) $db.name | quote }}
            - name: SPRING_DATASOURCE_USERNAME
              valueFrom:
                secretKeyRef:
                  name: {{ printf "%s-%s" $root.Values.postgres.name . }}
                  key: username
            - name: SPRING_DATASOURCE_PASSWORD
              valueFrom:
                secretKeyRef:
                  name: {{ printf "%s-%s" $root.Values.postgres.name . }}
                  key: password
            {{- end }}
            {{- range $key, $value := $cfg.env }}
            - name: {{ $key }}
              value: {{ tpl (toString $value) $root | quote }}
            {{- end }}
            {{- range $key, $secretKey := $cfg.secretEnv }}
            - name: {{ $key }}
              valueFrom:
                secretKeyRef:
                  name: {{ include "payguard.secretName" $root }}
                  key: {{ $secretKey }}
            {{- end }}
          {{- with $probes.startup }}
          startupProbe:
            httpGet:
              path: {{ .path }}
              port: http
            periodSeconds: {{ int (.periodSeconds | default 5) }}
            failureThreshold: {{ int (.failureThreshold | default 30) }}
            timeoutSeconds: {{ int (.timeoutSeconds | default 3) }}
          {{- end }}
          {{- with $probes.liveness }}
          livenessProbe:
            httpGet:
              path: {{ .path }}
              port: http
            periodSeconds: {{ int (.periodSeconds | default 10) }}
            failureThreshold: {{ int (.failureThreshold | default 3) }}
            timeoutSeconds: {{ int (.timeoutSeconds | default 3) }}
          {{- end }}
          {{- with $probes.readiness }}
          readinessProbe:
            httpGet:
              path: {{ .path }}
              port: http
            periodSeconds: {{ int (.periodSeconds | default 5) }}
            failureThreshold: {{ int (.failureThreshold | default 3) }}
            timeoutSeconds: {{ int (.timeoutSeconds | default 3) }}
          {{- end }}
          {{- with $cfg.resources }}
          resources:
            {{- toYaml . | nindent 12 }}
          {{- end }}
          securityContext:
            {{- $containerSC | nindent 12 }}
          {{- if $cfg.preStopSleepSeconds }}
          lifecycle:
            preStop:
              # Give endpoints/Traefik time to stop routing here before graceful shutdown starts.
              sleep:
                seconds: {{ int $cfg.preStopSleepSeconds }}
          {{- end }}
          volumeMounts:
            {{- range $i, $path := ($cfg.writablePaths | default list) }}
            - name: writable-{{ $i }}
              mountPath: {{ $path }}
            {{- end }}
            {{- range $i, $path := $copies }}
            - name: copy-{{ $i }}
              mountPath: {{ $path }}
            {{- end }}
      volumes:
        {{- range $i, $path := ($cfg.writablePaths | default list) }}
        - name: writable-{{ $i }}
          emptyDir:
            sizeLimit: 256Mi
        {{- end }}
        {{- range $i, $path := $copies }}
        - name: copy-{{ $i }}
          emptyDir:
            sizeLimit: 128Mi
        {{- end }}
{{- end -}}

{{/* ---------------------------------------------------------------------------------------- Service */}}
{{- define "payguard.service" -}}
{{- $cfg := .cfg -}}
apiVersion: v1
kind: Service
metadata:
  name: {{ .name }}
  labels:
    {{- include "payguard.labels" (dict "root" .root "name" .name "component" "app") | nindent 4 }}
  annotations:
    {{- include "payguard.syncWave" "0" | nindent 4 }}
spec:
  type: ClusterIP
  selector:
    {{- include "payguard.selectorLabels" (dict "root" .root "name" .name) | nindent 4 }}
  ports:
    # No appProtocol on purpose: Traefik's Gateway provider rejects values other than kubernetes.io/ws(s).
    - name: http
      port: {{ int ($cfg.servicePort | default $cfg.port) }}
      targetPort: http
      protocol: TCP
{{- end -}}

{{/* ---------------------------------------------------------------------------------------- HPA */}}
{{- define "payguard.hpa" -}}
{{- $hpa := .cfg.hpa -}}
apiVersion: autoscaling/v2
kind: HorizontalPodAutoscaler
metadata:
  name: {{ .name }}
  labels:
    {{- include "payguard.labels" (dict "root" .root "name" .name "component" "app") | nindent 4 }}
  annotations:
    {{- include "payguard.syncWave" "1" | nindent 4 }}
spec:
  scaleTargetRef:
    apiVersion: apps/v1
    kind: Deployment
    name: {{ .name }}
  minReplicas: {{ int ($hpa.minReplicas | default 1) }}
  maxReplicas: {{ int ($hpa.maxReplicas | default 3) }}
  metrics:
    - type: Resource
      resource:
        name: cpu
        target:
          type: Utilization
          averageUtilization: {{ int ($hpa.cpuUtilization | default 70) }}
{{- end -}}

{{/* ---------------------------------------------------------------------------------------- PDB */}}
{{/* maxUnavailable (not minAvailable) so a single-replica service never blocks a node drain or upgrade. */}}
{{- define "payguard.pdb" -}}
apiVersion: policy/v1
kind: PodDisruptionBudget
metadata:
  name: {{ .name }}
  labels:
    {{- include "payguard.labels" (dict "root" .root "name" .name "component" "app") | nindent 4 }}
  annotations:
    {{- include "payguard.syncWave" "0" | nindent 4 }}
spec:
  maxUnavailable: {{ dig "pdb" "maxUnavailable" 1 .cfg }}
  selector:
    matchLabels:
      {{- include "payguard.selectorLabels" (dict "root" .root "name" .name) | nindent 6 }}
{{- end -}}
