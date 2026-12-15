param(
    [string]$ShortcutName = 'Codex Chat Timeline'
)
$ErrorActionPreference = 'Stop'

$desktop = [Environment]::GetFolderPath('Desktop')
$lnk = Join-Path $desktop "$ShortcutName.lnk"
$vbs = Join-Path $PSScriptRoot 'launch.vbs'
$ico = Join-Path $PSScriptRoot 'assets\timeline.ico'

$ws = New-Object -ComObject WScript.Shell
$sc = $ws.CreateShortcut($lnk)
$sc.TargetPath = "$env:SystemRoot\System32\wscript.exe"
$sc.Arguments = "`"$vbs`""
$sc.WorkingDirectory = $PSScriptRoot
if (Test-Path $ico) { $sc.IconLocation = "$ico,0" }
$sc.Description = 'Launch Codex Chat Timeline silently'
$sc.Save()

Write-Output "Created shortcut: $lnk"
