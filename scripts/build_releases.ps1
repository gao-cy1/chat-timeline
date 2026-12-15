param(
    [string]$Version = '0.1.0'
)
$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$dist = Join-Path $root 'dist'
$stage = Join-Path $dist '_stage'

if (Test-Path $stage) { Remove-Item -Recurse -Force $stage }
New-Item -ItemType Directory -Force -Path $dist | Out-Null

# 1. Build Antigravity Plugin ZIP
$agyStage = Join-Path $stage 'antigravity-chat-timeline'
$agyLib = Join-Path $agyStage 'sidecars\timeline\lib'
New-Item -ItemType Directory -Force -Path $agyStage, (Join-Path $agyLib 'core'), (Join-Path $agyLib 'web') | Out-Null
Copy-Item -Path (Join-Path $root 'packages\antigravity-plugin\*') -Destination $agyStage -Recurse -Force
Copy-Item -Path (Join-Path $root 'core\*') -Destination (Join-Path $agyLib 'core') -Recurse -Force
Copy-Item -Path (Join-Path $root 'web\*') -Destination (Join-Path $agyLib 'web') -Recurse -Force

$agyZip = Join-Path $dist "antigravity-chat-timeline-v$Version.zip"
if (Test-Path $agyZip) { Remove-Item -Force $agyZip }
Compress-Archive -Path (Join-Path $agyStage '*') -DestinationPath $agyZip -Force

# 2. Build Codex Companion ZIP
$codexStage = Join-Path $stage 'codex-chat-timeline'
$codexLib = Join-Path $codexStage 'lib'
New-Item -ItemType Directory -Force -Path $codexStage, (Join-Path $codexLib 'core'), (Join-Path $codexLib 'web') | Out-Null
Copy-Item -Path (Join-Path $root 'packages\codex-companion\*') -Destination $codexStage -Recurse -Force
Copy-Item -Path (Join-Path $root 'core\*') -Destination (Join-Path $codexLib 'core') -Recurse -Force
Copy-Item -Path (Join-Path $root 'web\*') -Destination (Join-Path $codexLib 'web') -Recurse -Force

$codexZip = Join-Path $dist "codex-chat-timeline-v$Version.zip"
if (Test-Path $codexZip) { Remove-Item -Force $codexZip }
Compress-Archive -Path (Join-Path $codexStage '*') -DestinationPath $codexZip -Force

Remove-Item -Recurse -Force $stage
Write-Output "Built: $agyZip"
Write-Output "Built: $codexZip"
