#Requires -Version 5.1
[CmdletBinding()]
param([string]$Toolchain = 'stable-x86_64-pc-windows-gnu')
. (Join-Path $PSScriptRoot 'deployment.ps1')
$layout = Get-Layout $PSScriptRoot
if (!$layout.IsSource) { throw 'Run package.ps1 from the source tree.' }
$root = $layout.Root
Push-Location -LiteralPath $root
try {
    $manifestPath = Join-Path $layout.Extension 'manifest.json'
    $null = Get-ExtensionOrigin $manifestPath
    $manifest = Get-Content -Raw -LiteralPath $manifestPath | ConvertFrom-Json
    $version = $manifest.version
    if ($version -notmatch '^\d+(\.\d+){1,3}$') { throw 'Invalid extension version.' }
    # Panic messages carry source paths. Replace this computer's folders in them, so the
    # release does not name the account or the project folder. The last matching rule wins.
    $userHome = [Environment]::GetFolderPath('UserProfile')
    $cargoHome = if ($env:CARGO_HOME) { $env:CARGO_HOME } else { Join-Path $userHome '.cargo' }
    $rustupHome = if ($env:RUSTUP_HOME) { $env:RUSTUP_HOME } else { Join-Path $userHome '.rustup' }
    $remaps = @("$userHome=home", "$cargoHome=cargo", "$rustupHome=rustup", "$root=ewer-browser")
    if ($env:CARGO_TARGET_DIR) { $remaps += "$([IO.Path]::GetFullPath($env:CARGO_TARGET_DIR))=target" }
    $savedFlags = $env:CARGO_ENCODED_RUSTFLAGS
    # Cargo separates encoded flags with U+001F, which allows spaces in the paths.
    $separator = [string][char]0x1f
    $flags = @(if ($savedFlags) { $savedFlags -split $separator } elseif ($env:RUSTFLAGS) { -split $env:RUSTFLAGS })
    $flags += @($remaps | ForEach-Object { "--remap-path-prefix=$_" })
    try {
        $env:CARGO_ENCODED_RUSTFLAGS = $flags -join $separator
        & cargo "+$Toolchain" build --release --locked --target x86_64-pc-windows-gnu
        if ($LASTEXITCODE -ne 0) { throw 'Rust release build failed.' }
    } finally { $env:CARGO_ENCODED_RUSTFLAGS = $savedFlags }
    $binary = Join-Path $root 'target\x86_64-pc-windows-gnu\release\ewer-browser.exe'
    $dist = Join-Path $root 'target\dist'
    [IO.Directory]::CreateDirectory($dist) | Out-Null
    Assert-PlainPath $dist
    $stage = Join-Path $dist ('.package-' + [Guid]::NewGuid().ToString('N'))
    try {
        Copy-Payload $PSScriptRoot $layout $stage $binary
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
