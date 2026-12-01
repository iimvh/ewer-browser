# Shared by the release builder and the per-user installer. Supports Windows PowerShell 5.1.
$ErrorActionPreference = 'Stop'
$nativeHostName = 'dev.hackid.ewer_browser'
$hostKey = "HKCU:\Software\Google\Chrome\NativeMessagingHosts\$nativeHostName"
$installRoot = [IO.Path]::GetFullPath((Join-Path $env:LOCALAPPDATA 'EwerBrowser'))
$appPath = Join-Path $installRoot 'app'
$hostManifest = Join-Path $appPath "$nativeHostName.json"
$ownerFile = Join-Path $installRoot '.ewer-browser-install'
$ownerStamp = 'Ewer Browser Windows installer v1'
$utf8 = New-Object System.Text.UTF8Encoding($false)
# Folders that an unfinished install, update or uninstall leaves in the install root.
$leftoverName = '\A\.(stage|previous|uninstall)-[0-9a-f]{32}\z'

function Test-EmptyDirectory($Path) {
    (Test-Path -LiteralPath $Path -PathType Container) -and !(Get-ChildItem -LiteralPath $Path -Force | Select-Object -First 1)
}

# Get-Acl and Set-Acl live in a module that Windows PowerShell cannot load when it is
# started from a PowerShell 7 window, so call .NET directly.
function Set-ItemAccess($Item, $Acl) {
    if ($PSVersionTable.PSEdition -eq 'Core') { [IO.FileSystemAclExtensions]::SetAccessControl($Item, $Acl) }
    else { $Item.SetAccessControl($Acl) }
}

function Get-ItemAccess($Item) {
    if ($PSVersionTable.PSEdition -eq 'Core') { [IO.FileSystemAclExtensions]::GetAccessControl($Item) }
    else { $Item.GetAccessControl() }
}

function Write-JsonFile($Path, $Value) {
    [IO.File]::WriteAllText($Path, (ConvertTo-Json -InputObject $Value -Depth 6), $utf8)
}

function Assert-PlainPath($Path) {
    $item = Get-Item -LiteralPath $Path -Force -ErrorAction SilentlyContinue
    if ($item -and ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw "Refusing to manage a linked path: $Path"
    }
}

function Get-PayloadFiles($Directory) {
    Assert-PlainPath $Directory
    foreach ($entry in (Get-ChildItem -LiteralPath $Directory -Force)) {
        Assert-PlainPath $entry.FullName
        if ($entry.PSIsContainer) { Get-PayloadFiles $entry.FullName }
        else { $entry }
    }
}

# The scripts run either from an extracted release, where everything they copy sits beside
# them, or from packaging\windows in the source tree.
function Get-Layout($ScriptDirectory) {
    $root = [IO.Path]::GetFullPath((Join-Path $ScriptDirectory '..\..'))
    $extension = Join-Path $root 'apps\extension\src'
    $isSource = !(Test-Path -LiteralPath (Join-Path $ScriptDirectory 'ewer-browser.exe')) -and
        (Test-Path -LiteralPath (Join-Path $root 'Cargo.toml')) -and
        (Test-Path -LiteralPath (Join-Path $extension 'manifest.json'))
    if (!$isSource) {
        $root = $ScriptDirectory
        $extension = Join-Path $ScriptDirectory 'extension'
    }
    [pscustomobject]@{ IsSource = $isSource; Root = $root; Readme = (Join-Path $root 'README.md'); Extension = $extension }
}

# Writes a release folder: the program, the README, the installer scripts and the extension.
function Copy-Payload($Scripts, $Layout, $Destination, $Binary) {
    New-Item -Path $Destination -ItemType Directory -ErrorAction Stop | Out-Null
    Copy-Item -LiteralPath $Binary -Destination (Join-Path $Destination 'ewer-browser.exe')
    Copy-Item -LiteralPath $Layout.Readme -Destination $Destination
    foreach ($file in @('deployment.ps1', 'install.ps1', 'uninstall.ps1', 'mcp-config.example.json')) {
        Copy-Item -LiteralPath (Join-Path $Scripts $file) -Destination $Destination
    }
    $extension = $Layout.Extension
    foreach ($entry in Get-PayloadFiles $extension) {
        $relative = $entry.FullName.Substring($extension.Length + 1)
        $target = Join-Path (Join-Path $Destination 'extension') $relative
        [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($target)) | Out-Null
        Copy-Item -LiteralPath $entry.FullName -Destination $target
    }
}

function Get-ExtensionOrigin($ManifestPath) {
    $manifest = Get-Content -Raw -LiteralPath $ManifestPath | ConvertFrom-Json
    if (!$manifest.key) { throw 'The extension manifest needs its release public key.' }
    if ('nativeMessaging' -notin $manifest.permissions) { throw 'The extension does not request nativeMessaging.' }
    $hash = [Security.Cryptography.SHA256]::Create()
    try { $digest = $hash.ComputeHash([Convert]::FromBase64String($manifest.key)) }
    finally { $hash.Dispose() }
    $alphabet = 'abcdefghijklmnop'
    $id = -join $(foreach ($n in $digest[0..15]) { $alphabet[$n -shr 4]; $alphabet[$n -band 15] })
    return "chrome-extension://$id/"
}

function Assert-InstallOwner {
    Assert-PlainPath $installRoot
    Assert-PlainPath $ownerFile
    if (!(Test-Path -LiteralPath $ownerFile -PathType Leaf) -or [IO.File]::ReadAllText($ownerFile) -ne $ownerStamp) {
        throw "The installer does not own $installRoot."
    }
}

function Assert-OwnedApp($Directory) {
    Assert-PlainPath $Directory
    $receipt = Join-Path $Directory '.installed-files.json'
    Assert-PlainPath $receipt
    $files = Get-Content -Raw -LiteralPath $receipt | ConvertFrom-Json
    foreach ($file in Get-PayloadFiles $Directory) {
        $relative = $file.FullName.Substring($Directory.Length + 1)
        if ($relative -ne '.installed-files.json' -and $relative -notin $files) {
            throw "Move this extra file before updating or uninstalling: $($file.FullName)"
        }
    }
}

function Remove-DeploymentTree($Parent, $Directory) {
    $resolvedParent = (Resolve-Path -LiteralPath $Parent).ProviderPath
    $resolvedDir = (Resolve-Path -LiteralPath $Directory).ProviderPath
    if ([IO.Path]::GetDirectoryName($resolvedDir) -ne $resolvedParent) {
        throw "Unexpected deployment directory: $resolvedDir"
    }
    $null = Get-PayloadFiles $resolvedDir # Reject junctions before recursive removal.
    Remove-Item -LiteralPath $resolvedDir -Recurse -Force
}

function Get-HostRegistration {
    if (Test-Path -LiteralPath $hostKey) {
        $key = Get-Item -LiteralPath $hostKey
        $value = $key.GetValue('')
        if ($value -ne $hostManifest) { throw "Another registration owns $hostKey." }
        return $true
    }
    return $false
}

function Set-HostRegistration {
    if (!(Get-HostRegistration)) {
        New-Item -Path $hostKey -Force | Out-Null
        Set-Item -LiteralPath $hostKey -Value $hostManifest
    }
}

function Remove-HostRegistration {
    if (Get-HostRegistration) {
        $key = Get-Item -LiteralPath $hostKey
        if ($key.ValueCount -eq 1 -and $key.SubKeyCount -eq 0) {
            Remove-Item -LiteralPath $hostKey
        } else { Remove-ItemProperty -LiteralPath $hostKey -Name '(default)' }
    }
}
