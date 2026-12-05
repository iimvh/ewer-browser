@echo off
rem Build ewer-servo with the MSVC toolchain, which Servo needs on Windows.
rem Arguments go to cargo, for example: build.cmd --release
setlocal
for /f "usebackq delims=" %%i in (`"%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath`) do set "VS=%%i"
if not defined VS (
  echo Visual Studio Build Tools with the C++ x64 tools were not found. 1>&2
  exit /b 1
)
call "%VS%\VC\Auxiliary\Build\vcvars64.bat" >nul || exit /b 1
cd /d "%~dp0"
rem The repository links the C runtime statically (.cargo/config.toml), but SpiderMonkey comes
rem prebuilt against the DLL runtime, so ewer-servo links it dynamically. RUSTFLAGS replaces the
rem configured flags.
set "RUSTFLAGS=-C target-feature=-crt-static"
cargo +stable-x86_64-pc-windows-msvc build --locked %*
