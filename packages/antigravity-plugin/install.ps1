param(
    [string]$TargetDir = $(Join-Path $env:USERPROFILE '.gemini\config\plugins\chat-timeline')
)
$ErrorActionPreference = 'Stop'

$pluginRoot = $PSScriptRoot
$libTarget = Join-Path $TargetDir 'sidecars\timeline\lib'

foreach ($dir in @($TargetDir, (Join-Path $libTarget 'core'), (Join-Path $libTarget 'web'))) {
    New-Item -ItemType Directory -Path $dir -Force | Out-Null
}

# Copy plugin manifest, assets, and sidecar files (exclude install.ps1 itself)
Get-ChildItem -Path $pluginRoot -Force | Where-Object { $_.Name -ne 'install.ps1' } | ForEach-Object {
    Copy-Item -Path $_.FullName -Destination $TargetDir -Recurse -Force
}

# Support both standalone Release ZIP (./sidecars/timeline/lib) and repo checkout (../../core, ../../web)
$packagedLib = Join-Path $pluginRoot 'sidecars\timeline\lib'
$repoRoot = Split-Path -Parent (Split-Path -Parent $pluginRoot)
$coreSrc = if (Test-Path (Join-Path $packagedLib 'core\timeline_service.mjs')) { Join-Path $packagedLib 'core' } else { Join-Path $repoRoot 'core' }
$webSrc = if (Test-Path (Join-Path $packagedLib 'web\index.html')) { Join-Path $packagedLib 'web' } else { Join-Path $repoRoot 'web' }

Copy-Item -Path (Join-Path $coreSrc '*') -Destination (Join-Path $libTarget 'core') -Recurse -Force
Copy-Item -Path (Join-Path $webSrc '*') -Destination (Join-Path $libTarget 'web') -Recurse -Force

Write-Output "Installed chat-timeline to $TargetDir"
