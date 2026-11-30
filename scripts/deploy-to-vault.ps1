param(
    [string]$VaultPath = "D:\Obsidian\Study Vault"
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$PluginId = "xnotes-studio"
$TargetDir = Join-Path $VaultPath ".obsidian\plugins\$PluginId"

if (-not (Test-Path $VaultPath)) {
    throw "Vault path not found: $VaultPath"
}

$files = @("main.js", "manifest.json", "styles.css")
foreach ($f in $files) {
    $src = Join-Path $RepoRoot $f
    if (-not (Test-Path $src)) {
        throw "Missing build output: $src. Run 'npm run build' first."
    }
}

New-Item -ItemType Directory -Force -Path $TargetDir | Out-Null
foreach ($f in $files) {
    Copy-Item -Force (Join-Path $RepoRoot $f) (Join-Path $TargetDir $f)
}

# Enable xnotes-studio in community-plugins.json without losing existing plugins
$cpFile = Join-Path $VaultPath ".obsidian\community-plugins.json"
$enabled = @()
if (Test-Path $cpFile) {
    $raw = Get-Content -Raw $cpFile
    if ($raw.Trim().Length -gt 0) {
        $parsed = $raw | ConvertFrom-Json
        if ($parsed -is [System.Array]) {
            $enabled = @($parsed)
        }
    }
}
if ($enabled -notcontains $PluginId) {
    $enabled += $PluginId
    $json = ConvertTo-Json -InputObject @($enabled)
    [System.IO.File]::WriteAllText($cpFile, $json, [System.Text.UTF8Encoding]::new($false))
}

Write-Output "Deployed $PluginId to: $TargetDir"
Write-Output "Enabled plugins: $($enabled -join ', ')"
