#!/usr/bin/env bash
# Run in the intended WSL worktree. Never replace the legacy shortcut.
set -eu
cd "$(dirname "$0")/../.."
[[ "$PWD" =~ ^/[A-Za-z0-9_./-]+$ && "${WSL_DISTRO_NAME:-}" =~ ^[a-zA-Z0-9._-]+$ ]]
[[ "$(id -un)" =~ ^[a-z_][a-z0-9_-]*$ ]]
args="--distribution $WSL_DISTRO_NAME --user $(id -un) --cd $PWD --exec /bin/bash scripts/quality/start-recovery.sh"
icon=$(wslpath -w "$PWD/desktop/crates/desktop-shell/icons/icon.ico")
powershell.exe -NoProfile -NonInteractive -Command "
  \$ErrorActionPreference='Stop'
  \$dir = [Environment]::GetFolderPath('Desktop')
  \$target = Join-Path \$env:WINDIR 'System32\wsl.exe'
  \$shell = New-Object -ComObject WScript.Shell
  [Console]::OutputEncoding=[Text.Encoding]::UTF8
  \$old = Join-Path \$dir 'VideoHub Matrix 3.0 - 热加载.lnk'
  foreach (\$role in @('client','admin')) {
    \$label = if (\$role -eq 'client') { '客户端' } else { '管理台' }
    \$path = Join-Path \$dir ('VideoHub Matrix 3.0 - ' + \$label + '.lnk')
    \$argv = '$args ' + \$role
    if (\$role -eq 'client' -and (Test-Path -LiteralPath \$old) -and !(Test-Path -LiteralPath \$path)) {
      \$prior = \$shell.CreateShortcut(\$old)
      if (\$prior.TargetPath -eq \$target -and \$prior.Arguments -eq '$args') { Move-Item -LiteralPath \$old -Destination \$path }
    }
    \$item = \$shell.CreateShortcut(\$path)
    if ((Test-Path -LiteralPath \$path) -and (\$item.TargetPath -ne \$target -or
        (\$item.Arguments -ne \$argv -and !(\$role -eq 'client' -and \$item.Arguments -eq '$args')))) { throw 'Existing shortcut has a different target' }
    \$item.TargetPath = \$target
    \$item.Arguments = \$argv
    \$item.WorkingDirectory = \$env:USERPROFILE
    \$item.Description = 'VideoHub Matrix 3.0 · 统一开发入口 · ' + \$label
    \$item.IconLocation = '$icon,0'
    \$item.Save()
    if (\$shell.CreateShortcut(\$path).Arguments -ne \$argv) { throw 'Failed to verify shortcut' }
    Write-Output \$path
  }
"
