# Runs uninstall.ps1 against disposable installations under a temporary LOCALAPPDATA.
param([string]$Repo = (Split-Path $PSScriptRoot), [string]$Work = (Join-Path ([IO.Path]::GetTempPath()) ('ewer-uninstall-' + [Guid]::NewGuid().ToString('N'))))
$ErrorActionPreference = 'Stop'
# uninstall.ps1 reads HKCU. Refuse to run if a real installation registered the host.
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
    try { & (Join-Path $Repo 'uninstall.ps1') 2>$null; return $null }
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

Remove-Item -LiteralPath $Work -Recurse -Force
"$script:failed failed"
exit $script:failed
