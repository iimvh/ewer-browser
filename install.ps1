#Requires -Version 5.1
[CmdletBinding()]
param()
. (Join-Path $PSScriptRoot 'deployment.ps1')

$binary = Join-Path $PSScriptRoot 'browser-kernel.exe'
if (!(Test-Path -LiteralPath $binary -PathType Leaf)) {
    if (!(Test-Path -LiteralPath (Join-Path $PSScriptRoot 'Cargo.toml'))) { throw 'Extract the complete release ZIP first.' }
    Push-Location $PSScriptRoot
    try {
        & cargo +stable-x86_64-pc-windows-gnu build --release --locked
        if ($LASTEXITCODE -ne 0) { throw 'Rust release build failed.' }
    } finally { Pop-Location }
    $binary = Join-Path $PSScriptRoot 'target\release\browser-kernel.exe'
}
$origin = Get-ExtensionOrigin (Join-Path $PSScriptRoot 'extension\manifest.json')
$null = Get-HostRegistration

if (Test-Path -LiteralPath $installRoot) { Assert-InstallOwner }
else {
    New-Item -Path $installRoot -ItemType Directory | Out-Null
    # Secure the parent before creating a token. New files inherit only the user's ACE.
    $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
    $acl = New-Object Security.AccessControl.DirectorySecurity
    $acl.SetOwner($sid)
    $acl.SetAccessRuleProtection($true, $false)
    $ace = New-Object Security.AccessControl.FileSystemAccessRule($sid, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow')
    $acl.AddAccessRule($ace)
    Set-Acl -LiteralPath $installRoot -AclObject $acl
    [IO.File]::WriteAllText($ownerFile, $ownerStamp, $utf8)
}
$lockPath = Join-Path $installRoot '.install-lock'
Assert-PlainPath $lockPath
$lock = [IO.File]::Open($lockPath, 'OpenOrCreate', 'ReadWrite', 'None')
$stage = Join-Path $installRoot ('.stage-' + [Guid]::NewGuid().ToString('N'))
$previous = Join-Path $installRoot ('.previous-' + [Guid]::NewGuid().ToString('N'))
$movedOld = $false
$published = $false
try {
    $tokenPath = Join-Path $installRoot 'agent.token'
    $config = Join-Path $installRoot 'mcp-config.json'
    Assert-PlainPath $config
    Assert-PlainPath $tokenPath
    if (Test-Path -LiteralPath $appPath) { Assert-OwnedApp $appPath }
    if (Test-Path -LiteralPath $tokenPath) {
        if ([IO.File]::ReadAllText($tokenPath) -cnotmatch '\A[0-9a-f]{64}\z') {
            throw 'Invalid agent.token in installation. Restore the original token or uninstall and reinstall.'
        }
    } else {
        $entropy = New-Object byte[] 32
        $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
        try { $rng.GetBytes($entropy) } finally { $rng.Dispose() }
        $hex = [BitConverter]::ToString($entropy).Replace('-', '').ToLowerInvariant()
        [IO.File]::WriteAllText($tokenPath, $hex, $utf8)
    }
    $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
    $secretAcl = Get-Acl -LiteralPath $tokenPath
    $rules = $secretAcl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])
    if ($rules.Count -ne 1 -or $rules[0].IdentityReference -ne $sid -or $rules[0].AccessControlType -ne 'Allow') {
        throw "The token ACL must grant access only to the current user: $tokenPath"
    }
    Copy-Payload $PSScriptRoot $stage $binary
    $exe = Join-Path $appPath 'browser-kernel.exe'
    Write-JsonFile (Join-Path $stage "$nativeHostName.json") ([ordered]@{
        name = $nativeHostName; description = 'Browser Kernel native host'; type = 'stdio'
        path = $exe; allowed_origins = @($origin)
    })
    $files = @(Get-PayloadFiles $stage | ForEach-Object { $_.FullName.Substring($stage.Length + 1) })
    Write-JsonFile (Join-Path $stage '.installed-files.json') $files
    if (Test-Path -LiteralPath $appPath) {
        $resolvedApp = (Resolve-Path -LiteralPath $appPath).ProviderPath
        if ([IO.Path]::GetDirectoryName($resolvedApp) -ne $installRoot) { throw "Unexpected app directory: $resolvedApp" }
        try { [IO.Directory]::Move($resolvedApp, $previous); $movedOld = $true }
        catch { throw "Could not update the installed app. Disconnect the extension and exit running MCP clients, then retry. $_" }
    }
    [IO.Directory]::Move($stage, $appPath)
    $published = $true
    Write-JsonFile $config @{mcpServers = @{'browser-kernel' = @{command = $exe; args = @('mcp')}}}
    Set-HostRegistration
} catch {
    if ($published) { Remove-DeploymentTree $installRoot $appPath }
    if ($movedOld) { [IO.Directory]::Move($previous, $appPath) }
    throw
} finally {
    try { if (Test-Path -LiteralPath $stage) { Remove-DeploymentTree $installRoot $stage } }
    finally { $lock.Dispose() }
}
if ($movedOld) { Remove-DeploymentTree $installRoot $previous }
[Console]::Error.WriteLine("Installed Browser Kernel for this Windows user. MCP config: $config")
[Console]::Error.WriteLine("In the intended Chrome profile, open chrome://extensions, enable Developer mode, and Load unpacked: $(Join-Path $appPath 'extension')")
[Console]::Error.WriteLine("If this extension is already loaded from that directory, click Reload. Open Browser Kernel and click Connect.")
