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
  \$path = Join-Path \$dir 'VideoHub Matrix 3.0 - 热加载.lnk'
  \$target = Join-Path \$env:WINDIR 'System32\wsl.exe'
  \$shell = New-Object -ComObject WScript.Shell
  \$item = \$shell.CreateShortcut(\$path)
  if ((Test-Path -LiteralPath \$path) -and (\$item.TargetPath -ne \$target -or \$item.Arguments -ne '$args')) { throw 'Existing shortcut has a different target' }
  \$item.TargetPath = \$target
  \$item.Arguments = '$args'
  \$item.WorkingDirectory = \$env:USERPROFILE
  \$item.Description = 'VideoHub Matrix 3.0 - 本地隔离调试'
  \$item.IconLocation = '$icon,0'
  \$item.Save()
  if (\$shell.CreateShortcut(\$path).Arguments -ne '$args') { throw 'Failed to verify shortcut' }
  [Console]::OutputEncoding=[Text.Encoding]::UTF8
  Write-Output \$path
"
