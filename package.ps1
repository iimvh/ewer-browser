#Requires -Version 5.1
[CmdletBinding()]
param([string]$Toolchain = 'stable-x86_64-pc-windows-gnu')
. (Join-Path $PSScriptRoot 'deployment.ps1')
Push-Location -LiteralPath $PSScriptRoot
try {
    $null = Get-ExtensionOrigin (Join-Path $PSScriptRoot 'extension\manifest.json')
    $manifest = Get-Content -Raw -LiteralPath 'extension\manifest.json' | ConvertFrom-Json
    $version = $manifest.version
    if ($version -notmatch '^\d+(\.\d+){1,3}$') { throw 'Invalid extension version.' }
    & cargo "+$Toolchain" build --release --locked --target x86_64-pc-windows-gnu
    if ($LASTEXITCODE -ne 0) { throw 'Rust release build failed.' }
    $binary = Join-Path $PSScriptRoot 'target\x86_64-pc-windows-gnu\release\ewer-browser.exe'
    $dist = Join-Path $PSScriptRoot 'target\dist'
    [IO.Directory]::CreateDirectory($dist) | Out-Null
    Assert-PlainPath $dist
    $stage = Join-Path $dist ('.package-' + [Guid]::NewGuid().ToString('N'))
    try {
        Copy-Payload $PSScriptRoot $stage $binary
        # Ordinal order, so both PowerShell editions give the same release the same name.
        $names = [string[]]@(Get-PayloadFiles $stage | ForEach-Object { $_.FullName.Substring($stage.Length + 1) })
        [Array]::Sort($names, [StringComparer]::Ordinal)
        $hashes = @($names | ForEach-Object {
            (Get-FileHash -LiteralPath (Join-Path $stage $_) -Algorithm SHA256).Hash + '  ' + $_
        })
        $hashPath = Join-Path $stage 'SHA256SUMS.txt'
        [IO.File]::WriteAllLines($hashPath, [string[]]$hashes, $utf8)
        $id = (Get-FileHash -LiteralPath $hashPath -Algorithm SHA256).Hash.Substring(0,12).ToLowerInvariant()
        $name = "ewer-browser-windows-x64-$version-$id"
        $release = Join-Path $dist $name
        if (!(Test-Path -LiteralPath $release)) { [IO.Directory]::Move($stage, $release) }
        $zip = "$release.zip"
        if (!(Test-Path -LiteralPath $zip)) {
            $temporaryZip = Join-Path $dist ('.' + [Guid]::NewGuid().ToString('N') + '.zip')
            Add-Type -AssemblyName System.IO.Compression.FileSystem
            try {
                [IO.Compression.ZipFile]::CreateFromDirectory($release, $temporaryZip)
                [IO.File]::Move($temporaryZip, $zip)
            } finally { if (Test-Path -LiteralPath $temporaryZip) { Remove-Item -LiteralPath $temporaryZip } }
        }
        $zipHash = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash
        [IO.File]::WriteAllText("$zip.sha256", "$zipHash  $name.zip", $utf8)
        Get-Item -LiteralPath $zip | Select-Object -ExpandProperty FullName
    } finally { if (Test-Path -LiteralPath $stage) { Remove-DeploymentTree $dist $stage } }
} finally { Pop-Location }
