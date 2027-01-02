#!/usr/bin/env bash
# start-recovery.sh has already verified the local Matrix services.
set -euo pipefail
powershell.exe -NoProfile -NonInteractive -Command \
  "\$ErrorActionPreference='Stop'; Start-Process 'http://127.0.0.1:5417/overview'"
