#Requires -Version 5.1
[CmdletBinding()]
param()
. (Join-Path $PSScriptRoot 'deployment.ps1')
if (!(Test-Path -LiteralPath $installRoot)) { return }
Assert-InstallOwner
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
        if ($entry.PSIsContainer -and $entry.Name -match '\A(chat|\.(stage|previous|uninstall)-[0-9a-f]{32})\z') {
            $null = Get-PayloadFiles $entry.FullName # Reject links before anything is removed.
            $managedDirs += $entry.FullName
        } elseif ($entry.FullName -ne $appPath -and $entry.FullName -notin $managedFiles) {
            throw "The installation contains an extra file or directory. Move it before uninstalling: $($entry.FullName)"
        }
    }
    if (Test-Path -LiteralPath $appPath) {
        Assert-OwnedApp $appPath
        $trash = Join-Path $installRoot ('.uninstall-' + [Guid]::NewGuid().ToString('N'))
        try { [IO.Directory]::Move($appPath, $trash) }
        catch { throw "Disconnect the extension and exit running MCP clients, then retry. $_" }
        try { Remove-HostRegistration }
        catch { [IO.Directory]::Move($trash, $appPath); throw }
        Remove-DeploymentTree $installRoot $trash
    } else { Remove-HostRegistration }
    foreach ($directory in $managedDirs) {
        try { Remove-DeploymentTree $installRoot $directory }
        catch { throw "Disconnect the extension and exit running MCP clients, then retry. $_" }
    }
    foreach ($file in $managedFiles) {
        if ($file -ne $lockPath -and (Test-Path -LiteralPath $file)) { Remove-Item -LiteralPath $file }
    }
} finally { $lock.Dispose() }
Remove-Item -LiteralPath $lockPath
[IO.Directory]::Delete($installRoot, $false)
[Console]::Error.WriteLine('Removed the native host, MCP config, and local token. Remove Ewer Browser in chrome://extensions for each profile where you loaded it.')
