# Runs install.ps1 and uninstall.ps1 against disposable installations under a temporary
# LOCALAPPDATA. They register the native host in HKCU, so run this on an account without
# Ewer Browser installed. Run it with powershell.exe and with pwsh.
param([string]$Repo = (Split-Path (Split-Path (Split-Path $PSScriptRoot))), [string]$Work = (Join-Path ([IO.Path]::GetTempPath()) ('ewer-installer-' + [Guid]::NewGuid().ToString('N'))))
$ErrorActionPreference = 'Stop'
$scripts = Join-Path $Repo 'packaging\windows'
$extensionSource = Join-Path $Repo 'apps\extension\src'
$payloadScripts = 'deployment.ps1', 'install.ps1', 'uninstall.ps1', 'mcp-config.example.json'
# The scripts write HKCU. Refuse to run if a real installation registered the host.
if (Test-Path 'HKCU:\Software\Google\Chrome\NativeMessagingHosts\dev.hackid.ewer_browser') {
    throw 'A real Ewer Browser registration exists. Not running the test.'
}
New-Item -ItemType Directory -Force -Path $Work | Out-Null
$realLocal = $env:LOCALAPPDATA
$script:failed = 0

function Check($Name, $Condition) {
    if ($Condition) { "PASS $Name" } else { "FAIL $Name"; $script:failed++ }
}

function New-FakeInstall {
    $base = Join-Path $Work ([Guid]::NewGuid().ToString('N'))
    $root = Join-Path $base 'EwerBrowser'
    New-Item -ItemType Directory -Path (Join-Path $root 'app') | Out-Null
    [IO.File]::WriteAllText((Join-Path $root '.ewer-browser-install'), 'Ewer Browser Windows installer v1')
    [IO.File]::WriteAllText((Join-Path $root 'agent.token'), ('a' * 64))
    [IO.File]::WriteAllText((Join-Path $root 'mcp-config.json'), '{}')
    [IO.File]::WriteAllText((Join-Path $root 'app\ewer-browser.exe'), 'x')
    [IO.File]::WriteAllText((Join-Path $root 'app\.installed-files.json'), '["ewer-browser.exe"]')
    return $base
}

function Add-File($Path) {
    New-Item -ItemType Directory -Force -Path (Split-Path $Path) | Out-Null
    [IO.File]::WriteAllText($Path, 'x')
}

function Invoke-Uninstall($Base) {
    $env:LOCALAPPDATA = $Base
    try { & (Join-Path $scripts 'uninstall.ps1') 2>$null; return $null }
    catch { return "$_" }
    finally { $env:LOCALAPPDATA = $realLocal }
}

$hex = '0123456789abcdef0123456789abcdef'

# 1. Folders that the program creates do not block uninstall.
$base = New-FakeInstall; $root = Join-Path $base 'EwerBrowser'
Add-File (Join-Path $root 'chat\mcp.json')
Add-File (Join-Path $root 'chat\.claude\settings.local.json')
foreach ($prefix in 'previous', 'stage', 'uninstall') { Add-File (Join-Path $root ".$prefix-$hex\ewer-browser.exe") }
$errorText = Invoke-Uninstall $base
Check "removes chat and leftover folders ($errorText)" (!$errorText -and !(Test-Path $root))

# 2. Unknown entries still stop uninstall before anything is removed.
foreach ($extra in 'notes.txt', 'projects\a.txt', '.previous-mine\a.txt', "backup.previous-$hex\a.txt") {
    $base = New-FakeInstall; $root = Join-Path $base 'EwerBrowser'
    Add-File (Join-Path $root 'chat\mcp.json')
    Add-File (Join-Path $root $extra)
    $errorText = Invoke-Uninstall $base
    Check "refuses $extra" ($errorText -match 'extra file or directory' -and
        (Test-Path (Join-Path $root $extra)) -and (Test-Path (Join-Path $root 'app')) -and
        (Test-Path (Join-Path $root 'chat\mcp.json')))
}

# 3. A file that takes a managed folder name is not ours.
$base = New-FakeInstall; $root = Join-Path $base 'EwerBrowser'
Add-File (Join-Path $root 'chat')
$errorText = Invoke-Uninstall $base
Check 'refuses a file named chat' ($errorText -match 'extra file or directory' -and (Test-Path (Join-Path $root 'chat')))

# 4. A junction inside chat, or chat itself as a junction, never reaches outside files.
foreach ($link in 'chat\link', 'chat') {
    $base = New-FakeInstall; $root = Join-Path $base 'EwerBrowser'
    $outside = Join-Path $base 'outside'
    Add-File (Join-Path $outside 'keep.txt')
    $linkPath = Join-Path $root $link
    New-Item -ItemType Directory -Force -Path (Split-Path $linkPath) | Out-Null
    New-Item -ItemType Junction -Path $linkPath -Target $outside | Out-Null
    $errorText = Invoke-Uninstall $base
    Check "refuses junction at $link" ($errorText -match 'linked path' -and
        (Test-Path (Join-Path $outside 'keep.txt')) -and (Test-Path (Join-Path $root 'app')))
    [IO.Directory]::Delete($linkPath)
}

# 5. A locked leftover reports what to do, and a second run finishes the job.
$base = New-FakeInstall; $root = Join-Path $base 'EwerBrowser'
$locked = Join-Path $root ".previous-$hex\ewer-browser.exe"
Add-File $locked
$handle = [IO.File]::Open($locked, 'Open', 'Read', 'None')
try { $errorText = Invoke-Uninstall $base } finally { $handle.Dispose() }
Check 'explains a locked leftover' ($errorText -match 'exit running MCP clients' -and (Test-Path $locked))
$errorText = Invoke-Uninstall $base
Check "second run removes everything ($errorText)" (!$errorText -and !(Test-Path $root))

# 6. The whole lifecycle through child shells, the way a user runs it. Paths contain spaces,
# brackets and Vietnamese, spelled with code points so Windows PowerShell 5.1 reads them.
$hostKey = 'HKCU:\Software\Google\Chrome\NativeMessagingHosts\dev.hackid.ewer_browser'
$viet = 'Nguy' + [char]0x1EC5 + 'n [x] ' + [char]0x0110 + [char]0x1EAF + 'k'
$payload = Join-Path $Work "release $viet"
New-Item -ItemType Directory -Force -Path $payload | Out-Null
Copy-Item -LiteralPath (Join-Path $Repo 'README.md') -Destination $payload
foreach ($file in $payloadScripts) { Copy-Item -LiteralPath (Join-Path $scripts $file) -Destination $payload }
Copy-Item -LiteralPath $extensionSource -Destination (Join-Path $payload 'extension') -Recurse
# A stand-in executable that can keep running, like a connected host.
Copy-Item -LiteralPath (Join-Path $env:SystemRoot 'System32\PING.EXE') -Destination (Join-Path $payload 'ewer-browser.exe')
$shellPath = (Get-Process -Id $PID).Path
$base = Join-Path $Work "profile $viet"
New-Item -ItemType Directory -Force -Path $base | Out-Null
$root = Join-Path $base 'EwerBrowser'
$exe = Join-Path $root 'app\ewer-browser.exe'
$running = @()

function Invoke-Script($Script, $Base, $From = $Work, [switch]$ThroughCmd) {
    $env:LOCALAPPDATA = $Base
    Push-Location -LiteralPath $From
    $previousPreference = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        if ($ThroughCmd) { $output = & "$env:SystemRoot\System32\cmd.exe" /d /c "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File $Script 2>&1 }
        else { $output = & $shellPath -NoProfile -ExecutionPolicy Bypass -File $Script 2>&1 }
        # Windows PowerShell wraps error text at the console width.
        return [pscustomobject]@{ Code = $LASTEXITCODE; Text = (($output | ForEach-Object { "$_" }) -join '') -replace '\s+', ' ' }
    } finally {
        $ErrorActionPreference = $previousPreference
        Pop-Location
        $env:LOCALAPPDATA = $realLocal
    }
}
# Process.Start takes paths literally. Start-Process treats brackets as wildcards.
function Start-Literal($File, $Arguments, $From) {
    $info = New-Object Diagnostics.ProcessStartInfo
    $info.FileName = $File
    $info.Arguments = $Arguments
    $info.WorkingDirectory = $From
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    return [Diagnostics.Process]::Start($info)
}
function Start-Installed {
    $process = Start-Literal $exe '-t 127.0.0.1' $Work
    Start-Sleep -Milliseconds 700
    if ($process.HasExited) { throw 'The stand-in program did not keep running.' }
    return $process
}
function Stop-Installed {
    foreach ($process in $script:running) { if (!$process.HasExited) { $process.Kill(); $process.WaitForExit() } }
    $script:running = @()
}

try {
    $install = Join-Path $payload 'install.ps1'
    $uninstall = Join-Path $payload 'uninstall.ps1'
    $run = Invoke-Script $install $base
    Check "first install ($($run.Text))" ($run.Code -eq 0 -and (Test-Path -LiteralPath $exe) -and (Test-Path -LiteralPath $hostKey))
    $token = [IO.File]::ReadAllText((Join-Path $root 'agent.token'))
    $run = Invoke-Script $install $base
    Check "reinstall keeps the token ($($run.Text))" ($run.Code -eq 0 -and [IO.File]::ReadAllText((Join-Path $root 'agent.token')) -eq $token)

    $running += Start-Installed
    $run = Invoke-Script $install $base
    Check "update while the old program runs succeeds ($($run.Text))" ($run.Code -eq 0 -and $run.Text -match 'Installed Ewer Browser' -and (Test-Path -LiteralPath $exe))
    Stop-Installed
    $run = Invoke-Script $install $base
    $leftovers = @(Get-ChildItem -LiteralPath $root -Force | Where-Object Name -Like '.previous-*')
    Check "next install clears the old copy ($($run.Text))" ($run.Code -eq 0 -and $leftovers.Count -eq 0)

    $running += Start-Installed
    $run = Invoke-Script $uninstall $base
    Check "uninstall while running explains and changes nothing ($($run.Text))" ($run.Code -ne 0 -and
        $run.Text -match 'exit running MCP clients' -and (Test-Path -LiteralPath $exe) -and
        (Test-Path -LiteralPath $hostKey) -and (Test-Path -LiteralPath (Join-Path $root 'mcp-config.json')))
    Stop-Installed

    $run = Invoke-Script (Join-Path $root 'app\uninstall.ps1') $base
    Check "installed copy of the uninstaller works ($($run.Text))" ($run.Code -eq 0 -and !(Test-Path -LiteralPath $root) -and !(Test-Path -LiteralPath $hostKey))

    $run = Invoke-Script $install $base
    $env:LOCALAPPDATA = $base
    try {
        $inside = Start-Literal $shellPath '-NoProfile -ExecutionPolicy Bypass -File uninstall.ps1' (Join-Path $root 'app')
        $inside.WaitForExit()
    } finally { $env:LOCALAPPDATA = $realLocal }
    Check "uninstall started inside the app folder works (exit $($inside.ExitCode))" ($inside.ExitCode -eq 0 -and !(Test-Path -LiteralPath $root))

    # A first install can stop after creating the folder and before claiming it.
    New-Item -ItemType Directory -Force -Path $root | Out-Null
    Get-ChildItem -LiteralPath $root -Force | Remove-Item -Recurse -Force
    $run = Invoke-Script $install $base
    Check "install recovers from an empty folder ($($run.Text))" ($run.Code -eq 0 -and (Test-Path -LiteralPath $exe))
    $null = Invoke-Script $uninstall $base
    New-Item -ItemType Directory -Force -Path $root | Out-Null
    Get-ChildItem -LiteralPath $root -Force | Remove-Item -Recurse -Force
    $run = Invoke-Script $uninstall $base
    Check "uninstall removes an empty folder ($($run.Text))" ($run.Code -eq 0 -and !(Test-Path -LiteralPath $root))

    if ($PSVersionTable.PSEdition -eq 'Core') {
        # Windows PowerShell started from a pwsh window inherits pwsh's module path.
        $run = Invoke-Script $install $base -ThroughCmd
        Check "Windows PowerShell started under pwsh installs ($($run.Text))" ($run.Code -eq 0 -and (Test-Path -LiteralPath $exe))
        $run = Invoke-Script $uninstall $base -ThroughCmd
        Check "Windows PowerShell started under pwsh uninstalls ($($run.Text))" ($run.Code -eq 0 -and !(Test-Path -LiteralPath $root))
    }

    # A release folder that lost its program is not taken for the source tree.
    $broken = Join-Path $Work "broken $viet"
    Copy-Item -LiteralPath $payload -Destination $broken -Recurse
    Remove-Item -LiteralPath (Join-Path $broken 'ewer-browser.exe')
    $run = Invoke-Script (Join-Path $broken 'install.ps1') $base
    Check "release without the program asks for the whole archive ($($run.Text))" ($run.Code -ne 0 -and
        $run.Text -match 'Extract the complete release ZIP')

    # A source download without Rust says what to do.
    $source = Join-Path $Work "source $viet"
    $sourceScripts = Join-Path $source 'packaging\windows'
    [IO.Directory]::CreateDirectory($sourceScripts) | Out-Null
    [IO.Directory]::CreateDirectory((Join-Path $source 'apps\extension')) | Out-Null
    Copy-Item -LiteralPath $extensionSource -Destination (Join-Path $source 'apps\extension\src') -Recurse
    foreach ($file in $payloadScripts) { Copy-Item -LiteralPath (Join-Path $scripts $file) -Destination $sourceScripts }
    Copy-Item -LiteralPath (Join-Path $Repo 'README.md') -Destination $source
    [IO.File]::WriteAllText((Join-Path $source 'Cargo.toml'), '')
    $realPath = $env:PATH
    $env:PATH = Join-Path $env:SystemRoot 'System32'
    try { $run = Invoke-Script (Join-Path $sourceScripts 'install.ps1') $base } finally { $env:PATH = $realPath }
    Check "source install without Rust points to the release ($($run.Text))" ($run.Code -ne 0 -and $run.Text -match 'release ZIP')

    # With Rust, the source install builds in the root and installs a flat app folder. A
    # stand-in cargo writes the program.
    $tools = Join-Path $Work 'tools'
    New-Item -ItemType Directory -Force -Path $tools | Out-Null
    [IO.File]::WriteAllText((Join-Path $tools 'cargo.cmd'),
        "@echo off`r`nmkdir target\release`r`ncopy /y `"%SystemRoot%\System32\PING.EXE`" target\release\ewer-browser.exe >nul`r`n")
    $env:PATH = "$tools;" + (Join-Path $env:SystemRoot 'System32')
    try { $run = Invoke-Script (Join-Path $sourceScripts 'install.ps1') $base } finally { $env:PATH = $realPath }
    $app = Join-Path $root 'app'
    $missing = @('ewer-browser.exe', 'README.md', 'install.ps1', 'uninstall.ps1', 'deployment.ps1',
        'extension\manifest.json', 'extension\background\worker.js' | Where-Object { !(Test-Path -LiteralPath (Join-Path $app $_)) })
    Check "source install builds and installs ($($run.Text))" ($run.Code -eq 0 -and $missing.Count -eq 0)
    $run = Invoke-Script (Join-Path $sourceScripts 'uninstall.ps1') $base
    Check "uninstall from the source tree works ($($run.Text))" ($run.Code -eq 0 -and !(Test-Path -LiteralPath $root))
} finally {
    Stop-Installed
    if (Test-Path -LiteralPath $hostKey) {
        if ((Get-Item -LiteralPath $hostKey).GetValue('') -like "*$(Split-Path $Work -Leaf)*") { Remove-Item -LiteralPath $hostKey }
    }
}

Remove-Item -LiteralPath $Work -Recurse -Force
"$script:failed failed"
exit $script:failed
