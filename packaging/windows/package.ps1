#Requires -Version 5.1
<#
Builds the Windows release in target\dist: a ZIP with the program and its installer command, and a
SHA-256 file. The program is signed when a certificate is configured:
  EWER_SIGN_PFX and EWER_SIGN_PASSWORD   a certificate file and its password, or
  EWER_SIGN_THUMBPRINT                   a certificate in the user's certificate store.
EWER_TIMESTAMP_URL replaces the default time stamp server. Without a certificate the build is
unsigned and the script says so.
#>
[CmdletBinding()]
param([switch]$SkipBuild)
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
Push-Location -LiteralPath $root
try {
    $manifest = Get-Content -Raw -LiteralPath (Join-Path $root 'Cargo.toml')
    if ($manifest -notmatch '(?m)^version = "(\d+\.\d+\.\d+)"') { throw 'Cargo.toml has no workspace version.' }
    $version = $Matches[1]

    if (!$SkipBuild) {
        # Panic messages carry source paths. Replace this computer's folders in them, so the release
        # does not name the account or the project folder. The last matching rule wins.
        $userHome = [Environment]::GetFolderPath('UserProfile')
        $cargoHome = if ($env:CARGO_HOME) { $env:CARGO_HOME } else { Join-Path $userHome '.cargo' }
        $rustupHome = if ($env:RUSTUP_HOME) { $env:RUSTUP_HOME } else { Join-Path $userHome '.rustup' }
        $remaps = @("$userHome=home", "$cargoHome=cargo", "$rustupHome=rustup", "$root=ewer-browser")
        if ($env:CARGO_TARGET_DIR) { $remaps += "$([IO.Path]::GetFullPath($env:CARGO_TARGET_DIR))=target" }
        $savedFlags = $env:CARGO_ENCODED_RUSTFLAGS
        # Cargo separates encoded flags with U+001F, which allows spaces in the paths.
        $separator = [string][char]0x1f
        $flags = @(if ($savedFlags) { $savedFlags -split $separator } elseif ($env:RUSTFLAGS) { -split $env:RUSTFLAGS })
        # The linker's own settings (the static C runtime) come from .cargo\config.toml, which an
        # encoded flag list would replace, so they are repeated here.
        $flags += '-Ctarget-feature=+crt-static'
        $flags += @($remaps | ForEach-Object { "--remap-path-prefix=$_" })
        try {
            $env:CARGO_ENCODED_RUSTFLAGS = $flags -join $separator
            & cargo build --release --locked
            if ($LASTEXITCODE -ne 0) { throw 'Rust release build failed.' }
        } finally { $env:CARGO_ENCODED_RUSTFLAGS = $savedFlags }
    }
    $targetRoot = if ($env:CARGO_TARGET_DIR) { [IO.Path]::GetFullPath($env:CARGO_TARGET_DIR) } else { Join-Path $root 'target' }
    $binary = Join-Path $targetRoot 'release\ewer-browser.exe'
    if (!(Test-Path -LiteralPath $binary)) { throw "Missing $binary." }
    $dist = Join-Path $targetRoot 'dist'
    [IO.Directory]::CreateDirectory($dist) | Out-Null
    $name = "ewer-browser-windows-x64-$version"
    $release = Join-Path $dist $name
    if (Test-Path -LiteralPath $release) { Remove-Item -LiteralPath $release -Recurse -Force }
    [IO.Directory]::CreateDirectory($release) | Out-Null
    Copy-Item -LiteralPath $binary -Destination (Join-Path $release 'ewer-browser.exe')

    # Signing
    $program = Join-Path $release 'ewer-browser.exe'
    $signed = $false
    if ($env:EWER_SIGN_PFX -or $env:EWER_SIGN_THUMBPRINT) {
        $tool = Get-ChildItem -Path "${env:ProgramFiles(x86)}\Windows Kits\10\bin\*\x64\signtool.exe" -ErrorAction SilentlyContinue |
            Sort-Object FullName -Descending | Select-Object -First 1
        if (!$tool) { throw 'signtool.exe was not found. Install the Windows SDK.' }
        $stamp = if ($env:EWER_TIMESTAMP_URL) { $env:EWER_TIMESTAMP_URL } else { 'http://timestamp.digicert.com' }
        $arguments = @('sign', '/fd', 'SHA256', '/tr', $stamp, '/td', 'SHA256', '/d', 'Ewer Browser')
        if ($env:EWER_SIGN_PFX) { $arguments += @('/f', $env:EWER_SIGN_PFX, '/p', $env:EWER_SIGN_PASSWORD) }
        else { $arguments += @('/sha1', $env:EWER_SIGN_THUMBPRINT) }
        & $tool.FullName @arguments $program
        if ($LASTEXITCODE -ne 0) { throw 'Signing failed.' }
        & $tool.FullName verify /pa $program
        if ($LASTEXITCODE -ne 0) { throw 'The signature does not verify.' }
        $signed = $true
    } else {
        Write-Warning 'No certificate configured: this build is unsigned and Windows SmartScreen will warn about it.'
    }

    # The installer command: the program installs itself, so nothing else is needed.
    [IO.File]::WriteAllText((Join-Path $release 'Install.cmd'),
        "@echo off`r`nstart `"`" /wait `"%~dp0ewer-browser.exe`" install`r`n", (New-Object Text.UTF8Encoding($false)))
    Copy-Item -LiteralPath (Join-Path $root 'README.md') -Destination $release
    foreach ($extra in @('LICENSE', 'LICENSE.txt')) {
        if (Test-Path -LiteralPath (Join-Path $root $extra)) { Copy-Item -LiteralPath (Join-Path $root $extra) -Destination $release }
    }

    # Checksums of the files inside, in ordinal order, so the same files give the same list.
    $names = [string[]]@(Get-ChildItem -LiteralPath $release -File | ForEach-Object Name)
    [Array]::Sort($names, [StringComparer]::Ordinal)
    $lines = [string[]]@($names | ForEach-Object {
        (Get-FileHash -LiteralPath (Join-Path $release $_) -Algorithm SHA256).Hash.ToLowerInvariant() + '  ' + $_
    })
    [IO.File]::WriteAllLines((Join-Path $release 'SHA256SUMS.txt'), $lines, (New-Object Text.UTF8Encoding($false)))

    $zip = "$release.zip"
    if (Test-Path -LiteralPath $zip) { Remove-Item -LiteralPath $zip }
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [IO.Compression.ZipFile]::CreateFromDirectory($release, $zip, [IO.Compression.CompressionLevel]::Optimal, $true)
    $hash = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant()
    [IO.File]::WriteAllText("$zip.sha256", "$hash  $name.zip`n", (New-Object Text.UTF8Encoding($false)))
    Remove-Item -LiteralPath $release -Recurse -Force
    Write-Host ("{0}  {1:N1} MB  signed: {2}" -f $zip, ((Get-Item -LiteralPath $zip).Length / 1MB), $signed)
    $zip
} finally { Pop-Location }
