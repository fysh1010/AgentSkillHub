# Preview by default. Close project processes and preserve release artifacts before applying.
[CmdletBinding(SupportsShouldProcess)]
param([switch]$Apply, [switch]$IncludeResearchCopies)
$ErrorActionPreference = 'Stop'
$taskRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$taskNames = @('src-tauri/target')
if ($IncludeResearchCopies) {
    $taskNames += @('_tmp/skills-manager', '_tmp/review-vercel-agent-skills', '_tmp/review-vercel-markers', '_tmp/ui-reference-review')
    # Keep original recovery bundles; only remove redundant clones and test sandboxes.
    foreach ($taskBackup in @('_tmp/git-largefile-repair-20261204/original-all-refs.bundle', '_tmp/git-overwrite-20261204/remote-before.bundle', '_tmp/git-overwrite-20261204/prepared-snapshot.bundle')) {
        if (-not (Test-Path -LiteralPath (Join-Path $taskRoot $taskBackup) -PathType Leaf)) { throw "Missing recovery bundle: $taskBackup" }
    }
    $taskNames += @('_tmp/git-largefile-repair-20261204/prepared.git', '_tmp/git-largefile-repair-20261204/sandbox-RHIs5c', '_tmp/git-overwrite-20261204/remote-before.git', '_tmp/git-overwrite-20261204/snapshot.git')
}
foreach ($taskName in $taskNames) {
    $taskPath = [IO.Path]::GetFullPath((Join-Path $taskRoot $taskName))
    if (-not $taskPath.StartsWith($taskRoot + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) { throw 'Target outside repository' }
    if (-not (Test-Path -LiteralPath $taskPath)) { continue }
    $taskItem = Get-Item -LiteralPath $taskPath -Force
    if ($taskItem.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Refusing linked root: $taskPath" }
    if (@(Get-ChildItem -LiteralPath $taskPath -Recurse -Force -Attributes ReparsePoint).Count) { throw "Target contains links; inspect manually: $taskPath" }
    $taskRunning = @(Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($taskPath + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase) })
    if ($Apply -and $taskRunning.Count) { throw "Close running project processes before cleanup: $($taskRunning.ProcessId -join ', ')" }
    $taskBytes = (Get-ChildItem -LiteralPath $taskPath -Recurse -File -Force | Measure-Object -Property Length -Sum).Sum
    [pscustomobject]@{ Path = $taskPath; GiB = [Math]::Round($taskBytes / 1GB, 3); Action = $(if ($Apply) { 'Remove' } else { 'Preview' }) }
    if ($Apply -and $PSCmdlet.ShouldProcess($taskPath, 'Delete generated cache or redundant research clone')) {
        Remove-Item -LiteralPath $taskPath -Recurse -Force
        if (Test-Path -LiteralPath $taskPath) { throw "Cleanup incomplete: $taskPath" }
    }
}
Write-Host 'Preserved: source, .git, node_modules, release, docs/images and recovery *.bundle files.'
