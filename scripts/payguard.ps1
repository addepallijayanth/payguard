<#
.SYNOPSIS
  PayGuard helper for Windows PowerShell (same commands as the Makefile).

.EXAMPLE
  .\scripts\payguard.ps1 up
  .\scripts\payguard.ps1 up-ai
  .\scripts\payguard.ps1 sim
  .\scripts\payguard.ps1 status
#>
param(
    [Parameter(Position = 0)]
    [ValidateSet('up', 'up-ai', 'down', 'clean', 'ps', 'logs', 'status', 'sim', 'test-java', 'test-python', 'test-web',
                 'smoke', 'load-test', 'k8s-up', 'k8s-down', 'help')]
    [string]$Command = 'help'
)

$ErrorActionPreference = 'Stop'
Set-Location (Split-Path -Parent $PSScriptRoot)
$allProfiles = @('--profile', 'ai', '--profile', 'sim', '--profile', 'ml', '--profile', 'cdc')

function Show-Urls {
    Write-Host ''
    Write-Host 'PayGuard is starting. First build can take 10-15 minutes.' -ForegroundColor Cyan
    Write-Host '  App (React)        http://localhost:3000'
    Write-Host '  API + Swagger      http://localhost:8080/swagger-ui.html'
    Write-Host '  Keycloak           http://localhost:8180'
    Write-Host '  Grafana            http://localhost:3001'
    Write-Host '  Kafka UI           http://localhost:8090'
    Write-Host '  Prometheus         http://localhost:9090'
    Write-Host 'Demo users and passwords: see README.md'
}

function Find-Bash {
    $candidates = @("$env:ProgramFiles\Git\bin\bash.exe", "${env:ProgramFiles(x86)}\Git\bin\bash.exe")
    foreach ($candidate in $candidates) { if (Test-Path $candidate) { return $candidate } }
    $bash = Get-Command bash -ErrorAction SilentlyContinue
    if ($bash) { return $bash.Source }
    throw 'Git Bash was not found. Install Git for Windows (free) or run this from WSL.'
}

switch ($Command) {
    'up'          { docker compose up -d --build; Show-Urls }
    'up-ai'       { docker compose --profile ai up -d --build; Show-Urls }
    'down'        { docker compose @allProfiles down }
    'clean'       { docker compose @allProfiles down -v }
    'ps'          { docker compose ps }
    'status'      { docker compose ps --format 'table {{.Service}}\t{{.State}}\t{{.Health}}' }
    'logs'        { docker compose logs -f payment-service account-service case-service fraud-service api-gateway }
    'sim'         { docker compose --profile sim run --rm simulator }
    'test-java'   { mvn -B -ntp verify }
    'test-python' {
        Push-Location services/fraud-service; uv sync; uv run pytest; Pop-Location
        Push-Location tools/simulator; uv sync; uv run pytest; Pop-Location
    }
    'test-web'    { Push-Location web; npm install; npm run lint; npm run test -- --run; npm run build; Pop-Location }
    'smoke'       { k6 run perf/k6/smoke.js }
    'load-test'   { k6 run perf/k6/payment-load.js }
    'k8s-up'      { & (Find-Bash) deploy/k8s/bootstrap.sh }
    'k8s-down'    { & (Find-Bash) deploy/k8s/teardown.sh }
    default {
        Write-Host 'Usage: .\scripts\payguard.ps1 <command>'
        Write-Host 'Commands: up, up-ai, down, clean, ps, status, logs, sim, test-java, test-python, test-web,'
        Write-Host '          smoke, load-test, k8s-up, k8s-down'
    }
}
