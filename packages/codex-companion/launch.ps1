param([ValidateRange(1, 65535)][int]$Port = 17381)
$ErrorActionPreference = 'Stop'
$base = "http://127.0.0.1:$Port"

function Test-Timeline {
    try {
        return (Invoke-RestMethod "$base/api/health" -TimeoutSec 1).service -eq 'chat-timeline'
    } catch {
        return $false
    }
}

if (-not (Test-Timeline)) {
    if (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue) {
        throw "Port $Port is already in use."
    }
    $node = (Get-Command node.exe).Source
    $server = Join-Path $PSScriptRoot 'server.mjs'
    $cmdLine = "`"$node`" `"$server`" --port $Port"
    $startup = New-CimInstance -ClassName Win32_ProcessStartup -Namespace root/cimv2 -ClientOnly -Property @{ ShowWindow = [uint16]0 }
    $null = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $cmdLine; ProcessStartupInformation = $startup }
    for ($attempt = 0; $attempt -lt 30 -and -not (Test-Timeline); $attempt++) {
        Start-Sleep -Milliseconds 200
    }
    if (-not (Test-Timeline)) { throw "Timeline service did not start on port $Port." }
}

$url = "$base/?source=codex&lock=1"
$edge = (Get-Command msedge.exe -ErrorAction SilentlyContinue).Source
if (-not $edge) {
    $edge = @(${env:ProgramFiles(x86)}, $env:ProgramFiles, $env:LOCALAPPDATA) |
        Where-Object { $_ } | ForEach-Object { Join-Path $_ 'Microsoft\Edge\Application\msedge.exe' } |
        Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
}
if ($edge) { Start-Process $edge -ArgumentList "--app=$url", '--window-size=420,900' }
else { Start-Process $url }
