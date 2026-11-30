#Requires -Version 5.1
[CmdletBinding()]
param()
. (Join-Path $PSScriptRoot 'deployment.ps1')
if (!(Test-Path -LiteralPath $installRoot)) { return }
# Windows cannot delete a folder that is a working directory, including this script's own.
$temporary = [IO.Path]::GetTempPath()
$inside = { param($path) "$path\".StartsWith("$installRoot\", [StringComparison]::OrdinalIgnoreCase) }
if (& $inside (Get-Location).ProviderPath) { Set-Location -LiteralPath $temporary }
if (& $inside ([Environment]::CurrentDirectory)) { [Environment]::CurrentDirectory = $temporary }
Assert-PlainPath $installRoot
if (Test-EmptyDirectory $installRoot) {
    Remove-HostRegistration
    [IO.Directory]::Delete($installRoot, $false)
    return
}
Assert-InstallOwner
$busy = "Disconnect the extension, exit running MCP clients and close terminals open in $installRoot, then retry."
$lockPath = Join-Path $installRoot '.install-lock'
Assert-PlainPath $lockPath
$lock = [IO.File]::Open($lockPath, 'OpenOrCreate', 'ReadWrite', 'None')
try {
    $null = Get-HostRegistration
    $managedFiles = @($ownerFile, $lockPath, (Join-Path $installRoot 'agent.token'), (Join-Path $installRoot 'mcp-config.json'))
    # The chat host creates 'chat'. An unfinished install, update or uninstall leaves the others.
    $managedDirs = @()
    foreach ($entry in Get-ChildItem -LiteralPath $installRoot -Force) {
        Assert-PlainPath $entry.FullName
        if ($entry.PSIsContainer -and ($entry.Name -eq 'chat' -or $entry.Name -match $leftoverName)) {
            $null = Get-PayloadFiles $entry.FullName # Reject links before anything is removed.
            $managedDirs += $entry.FullName
        } elseif ($entry.FullName -ne $appPath -and $entry.FullName -notin $managedFiles) {
            throw "The installation contains an extra file or directory. Move it before uninstalling: $($entry.FullName)"
        }
    }
    # Check before changing anything. Windows locks the file of a running program.
    foreach ($directory in @($appPath) + $managedDirs) {
        if (!(Test-Path -LiteralPath $directory)) { continue }
        foreach ($program in Get-PayloadFiles $directory | Where-Object Extension -EQ '.exe') {
            try { [IO.File]::Open($program.FullName, 'Open', 'ReadWrite', 'None').Dispose() }
            catch { throw "$busy In use: $($program.FullName)" }
        }
    }
    if (Test-Path -LiteralPath $appPath) {
        Assert-OwnedApp $appPath
        $trash = Join-Path $installRoot ('.uninstall-' + [Guid]::NewGuid().ToString('N'))
        try { [IO.Directory]::Move($appPath, $trash) }
        catch { throw "$busy $_" }
        try { Remove-HostRegistration }
        catch { [IO.Directory]::Move($trash, $appPath); throw }
        $managedDirs += $trash
    } else { Remove-HostRegistration }
    foreach ($directory in $managedDirs) {
        try { Remove-DeploymentTree $installRoot $directory }
        catch { throw "$busy $_" }
    }
    foreach ($file in $managedFiles) {
        if ($file -ne $lockPath -and (Test-Path -LiteralPath $file)) { Remove-Item -LiteralPath $file }
    }
} finally { $lock.Dispose() }
Remove-Item -LiteralPath $lockPath
[IO.Directory]::Delete($installRoot, $false)
[Console]::Error.WriteLine('Removed the native host, MCP config, and local token. Remove Ewer Browser in chrome://extensions for each profile where you loaded it.')
