import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import path from 'node:path';
import metadata from '../package.json' with { type: 'json' };
import desktop from '../crates/desktop-shell/tauri.conf.json' with { type: 'json' };
import { checkPort, root } from './environment.mjs';

const port = Number(new URL(desktop.build.devUrl).port);

// Keep this in sync with single_instance.rs. Do not execute a cached binary
// or ask an unknown service on the Vite port to prove its identity.
export function debugIdentity(executable, version) {
  const normalized = executable.replaceAll('/', '\\').toLowerCase();
  const digest = createHash('sha256').update([normalized, version, 'true'].join('\0')).digest();
  return digest.readBigInt64LE() | 1n;
}

// Process.MainWindowHandle misses windows hidden in the tray. Enumerate the
// current desktop and check the native marker, build, path and Windows owner.
const restoreScript = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -Namespace Matrix -Name Window -MemberDefinition @'
public delegate bool Visit(IntPtr window, IntPtr data);
[DllImport("user32.dll")] public static extern bool EnumWindows(Visit visit, IntPtr data);
[DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr GetProp(IntPtr window, string name);
[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr window, out int id);
[DllImport("user32.dll")] public static extern bool IsIconic(IntPtr window);
[DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr window);
[DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr window, int command);
[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr window);
'@
$script:restored = $false
[void][Matrix.Window]::EnumWindows({
  param($window, $data)
  if ([Matrix.Window]::GetProp($window, ($env:MATRIX_INSTANCE + '.Window')).ToInt64() -ne 2) { return $true }
  if ([Matrix.Window]::GetProp($window, ($env:MATRIX_INSTANCE + '.Build')).ToInt64() -ne [long]$env:MATRIX_BUILD) { return $true }
  $id = 0
  [void][Matrix.Window]::GetWindowThreadProcessId($window, [ref]$id)
  if ((Get-Process -Id $id).Path -ne $env:MATRIX_EXE) { return $true }
  $owner = Get-CimInstance Win32_Process -Filter "ProcessId=$id" | Invoke-CimMethod -MethodName GetOwnerSid
  if ($owner.Sid -ne [Security.Principal.WindowsIdentity]::GetCurrent().User.Value) { return $true }
  if ([Matrix.Window]::IsIconic($window)) { [void][Matrix.Window]::ShowWindowAsync($window, 9) }
  elseif (![Matrix.Window]::IsWindowVisible($window)) { [void][Matrix.Window]::ShowWindowAsync($window, 8) }
  [void][Matrix.Window]::SetForegroundWindow($window)
  $script:restored = $true
  return $false
}, [IntPtr]::Zero)
if (!$script:restored) { exit 1 }
`;

function workstationTarget() {
  const executable = path.join(realpathSync(root), 'target/debug', `${metadata.name}.exe`);
  return {
    MATRIX_EXE: executable,
    MATRIX_BUILD: String(debugIdentity(executable, metadata.version)),
    MATRIX_INSTANCE: `${desktop.identifier}.dev.Instance.v1`,
  };
}

function restoreWorkstation(target) {
  const powershell = path.join(
    process.env.SystemRoot,
    'System32/WindowsPowerShell/v1.0/powershell.exe',
  );
  const result = spawnSync(
    powershell,
    ['-NoProfile', '-NonInteractive', '-Command', restoreScript],
    {
      env: { ...process.env, ...target },
      windowsHide: true,
      timeout: 5000,
      stdio: 'ignore',
    },
  );
  return result.status === 0;
}

export async function prepareDevelopment(
  args,
  {
    probe = checkPort,
    restore = restoreWorkstation,
    build = (command) => execFileSync(process.execPath, command, { cwd: root, stdio: 'inherit' }),
  } = {},
) {
  const lab = args[0] === 'dev' && args[1] === '--features' && args[2] === 'workstation-lab';
  try {
    await probe(port);
  } catch (error) {
    if (lab && error.cause?.code === 'EADDRINUSE' && restore(workstationTarget())) return false;
    throw error;
  }
  if (lab) {
    build(['scripts/cargo.mjs', 'build', '--locked', '-p', `${metadata.name}-daemon`]);
    // Keep the original port guard immediately before Tauri, even after a long build.
    await probe(port);
  }
  return true;
}
