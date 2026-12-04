param(
    [Parameter(Mandatory = $true)]
    [string]$ExePath,
    [string]$OutputDirectory = "release"
)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
$projectRoot = Split-Path -Parent $PSScriptRoot
$version = (Get-Content -LiteralPath (Join-Path $projectRoot "package.json") -Raw -Encoding utf8 | ConvertFrom-Json).version
$tauriVersion = (Get-Content -LiteralPath (Join-Path $projectRoot "src-tauri/tauri.conf.json") -Raw -Encoding utf8 | ConvertFrom-Json).version
if ($version -ne $tauriVersion) { throw "package.json and Tauri versions differ" }
if ($env:GITHUB_REF_TYPE -eq "tag" -and $env:GITHUB_REF_NAME -ne "v$version") { throw "Release tag and project version differ" }

$program = Get-Item -LiteralPath $ExePath
if ($program.PSIsContainer -or $program.Extension -ne ".exe") { throw "A built EXE is required" }
$binaryVersion = $program.VersionInfo.FileVersion
if ($binaryVersion -ne $version -and -not $binaryVersion.StartsWith("$version.")) { throw "EXE version differs from project version: $binaryVersion" }

New-Item -ItemType Directory -Path $OutputDirectory -Force | Out-Null
$zipPath = Join-Path ([System.IO.Path]::GetFullPath($OutputDirectory)) "AgentSkillHub-v$version-portable.zip"
if (Test-Path -LiteralPath $zipPath) { throw "Archive already exists: $zipPath" }

# Preserve third-party notices beside the executable in portable distributions.
$licenseFiles = Get-Content -LiteralPath (Join-Path $projectRoot "license-files.json") -Raw -Encoding utf8 | ConvertFrom-Json
$archiveFiles = @{ "AgentSkillHub.exe" = $program.FullName }
foreach ($license in $licenseFiles.PSObject.Properties) {
    $licenseSource = Join-Path $projectRoot $license.Value
    if (-not (Test-Path -LiteralPath $licenseSource -PathType Leaf)) { throw "Missing license source: $($license.Value)" }
    $archiveFiles["licenses/$($license.Name)"] = $licenseSource
}
$archive = [System.IO.Compression.ZipFile]::Open($zipPath, [System.IO.Compression.ZipArchiveMode]::Create)
try {
    foreach ($name in ($archiveFiles.Keys | Sort-Object)) {
        [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $archiveFiles[$name], $name, [System.IO.Compression.CompressionLevel]::Optimal) | Out-Null
    }
} finally { $archive.Dispose() }

$sourceHash = (Get-FileHash -LiteralPath $program.FullName -Algorithm SHA256).Hash
$archive = [System.IO.Compression.ZipFile]::OpenRead($zipPath)
try {
    if ($archive.Entries.Count -ne $archiveFiles.Count) { throw "Unexpected archive contents" }
    foreach ($entry in $archive.Entries) {
        if (-not $archiveFiles.ContainsKey($entry.FullName)) { throw "Unexpected archive entry: $($entry.FullName)" }
        $stream = $entry.Open()
        $hasher = [System.Security.Cryptography.SHA256]::Create()
        try {
            $entryHash = [BitConverter]::ToString($hasher.ComputeHash($stream)).Replace("-", "")
            $expectedHash = (Get-FileHash -LiteralPath $archiveFiles[$entry.FullName] -Algorithm SHA256).Hash
            if ($entryHash -ne $expectedHash) { throw "Archive SHA-256 verification failed: $($entry.FullName)" }
        } finally { $stream.Dispose(); $hasher.Dispose() }
    }
} finally { $archive.Dispose() }

[PSCustomObject]@{ Path = $zipPath; Bytes = (Get-Item -LiteralPath $zipPath).Length; ExecutableSHA256 = $sourceHash }
