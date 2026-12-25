// Windows-only behavioral check. Compile the actual guards against a disposable HKCU key.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const source = readFileSync(
  new URL('../packaging/nsis/installer.nsi', import.meta.url),
  'utf8',
).replaceAll('\r\n', '\n');
const checks = source.slice(
  source.indexOf('!macro PublisherLocalRoot\n'),
  source.indexOf('Function ReadInstalledVersion\n'),
);

const dir = mkdtempSync(join(tmpdir(), 'vh-owner-'));
const root = 'Software\\VideoHubTest-' + randomUUID();
const script = `
Unicode true
RequestExecutionLevel user
Name "VideoHub test"
OutFile "check.exe"
SilentInstall silent
!include LogicLib.nsh
!include FileFunc.nsh
!define MANUPRODUCTKEY "${root}"
!define UNINSTKEY "${root}\\test"
!define MAINBINARYNAME "VideoHub"
Var InstalledVersion
!macro PublisherStopInstall MESSAGE
  SetErrorLevel 1638
  Quit
!macroend
${checks}
Section
 SetRegView 64
 StrCpy $INSTDIR "$EXEDIR"
 StrCpy $InstalledVersion "2.0.2"
 ReadINIStr $0 "$EXEDIR\\case.ini" input case
 StrCpy $1 "$INSTDIR"
 \${If} $0 == "extended"
   StrCpy $1 "\\\\?\\$1"
 \${ElseIf} $0 == "reverse"
   StrCpy $INSTDIR "\\\\?\\$1"
 \${EndIf}
 WriteRegStr HKCU "${root}" "" "$1"
 WriteRegStr HKCU "${root}\\test" "InstallLocation" '"$1"'
 WriteRegStr HKCU "${root}\\test" "UninstallString" '"$1\\uninstall.exe"'
 \${If} $0 == "other"
   WriteRegStr HKCU "${root}" "" "$1\\other"
 \${ElseIf} $0 == "command"
   WriteRegStr HKCU "${root}\\test" "UninstallString" '"$1\\uninstall.exe" /extra'
 \${ElseIf} $0 == "location"
   WriteRegStr HKCU "${root}\\test" "InstallLocation" '"$1\\other"'
 \${ElseIf} $0 == "ambiguous"
   StrCpy $INSTDIR "$1\\.."
 \${ElseIf} $0 == "missing"
 \${OrIf} $0 == "repair"
 \${OrIf} $0 == "twoMissing"
 \${OrIf} $0 == "noPayload"
   DeleteRegValue HKCU "${root}" ""
   \${If} $0 == "twoMissing"
     DeleteRegValue HKCU "${root}\\test" "InstallLocation"
   \${EndIf}
 \${EndIf}
 !insertmacro PublisherLocalRoot
 \${If} $0 == "missing"
   !insertmacro PublisherCheckOwner
 \${Else}
   !define PublisherRepair
   !insertmacro PublisherCheckOwner
   !undef PublisherRepair
 \${EndIf}
SectionEnd
`;
try {
  writeFileSync(join(dir, 'check.nsi'), script);
  execFileSync(
    join(process.env.LOCALAPPDATA, 'tauri', 'NSIS', 'makensis.exe'),
    ['/V2', '/INPUTCHARSET', 'UTF8', 'check.nsi'],
    { cwd: dir, windowsHide: true },
  );
  const errors = [];
  for (const [name, expected] of Object.entries({
    normal: 0,
    extended: 0,
    reverse: 0,
    ambiguous: 1638,
    other: 1638,
    command: 1638,
    location: 1638,
    missing: 1638,
    noPayload: 1638,
    repair: 0,
    twoMissing: 1638,
  })) {
    if (name === 'repair') {
      writeFileSync(join(dir, 'VideoHub.exe'), 'fixture');
      writeFileSync(join(dir, 'uninstall.exe'), 'fixture');
    }
    writeFileSync(join(dir, 'case.ini'), '[input]\r\ncase=' + name + '\r\n');
    const run = spawnSync(join(dir, 'check.exe'), [], {
      cwd: dir,
      windowsHide: true,
      timeout: 15000,
    });
    if (run.error) throw run.error;
    console.log(name, run.status);
    if (run.status !== expected) errors.push(name);
  }
  assert.deepEqual(errors, []);

  // Exercise the real silent install section with a locked destination.
  const install = source.split('Section Install\n')[1].split('SectionEnd')[0];
  const main = install.slice(
    install.indexOf('  ClearErrors\n  SetOutPath'),
    install.indexOf('  ; Copy resources'),
  );
  const failure = install.slice(install.indexOf('  publisher_copy_failed:'));
  const copy = `
Unicode true
RequestExecutionLevel user
Name "VideoHub copy test"
OutFile "copy.exe"
SilentInstall silent
!include LogicLib.nsh
!define MAINBINARYSRCPATH "VideoHub.exe"
Var UpdateMode
!macro PublisherReleaseGuards
!macroend
Section
  StrCpy $INSTDIR "$EXEDIR\\out"
  StrCpy $UpdateMode 1
  IfFileExists "$EXEDIR\\hold" 0 unlocked
  System::Call 'kernel32::CreateFileW(w "$INSTDIR\\VideoHub.exe", i 0x80000000, i 1, p 0, i 3, i 0, p 0) p.r0'
  \${If} $0 = -1
    SetErrorLevel 2
    Quit
  \${EndIf}
  unlocked:
${main}
  File "resources.txt"
  Goto publisher_install_done
${failure}
SectionEnd
`;
  const output = join(dir, 'out');
  mkdirSync(output);
  for (const file of ['VideoHub.exe', 'resources.txt']) {
    writeFileSync(join(output, file), 'old');
    writeFileSync(join(dir, file), 'new');
  }
  writeFileSync(join(dir, 'copy.nsi'), copy);
  execFileSync(
    join(process.env.LOCALAPPDATA, 'tauri', 'NSIS', 'makensis.exe'),
    ['/V2', '/INPUTCHARSET', 'UTF8', 'copy.nsi'],
    { cwd: dir, windowsHide: true },
  );
  const hold = join(dir, 'hold');
  writeFileSync(hold, '');
  for (const locked of [true, false]) {
    if (!locked) rmSync(hold);
    const run = spawnSync(join(dir, 'copy.exe'), [], {
      cwd: dir,
      windowsHide: true,
      timeout: 20000,
    });
    if (run.error) throw run.error;
    console.log('silent copy', { locked, status: run.status });
    assert.equal(run.status, locked ? 1618 : 0);
    for (const file of ['VideoHub.exe', 'resources.txt']) {
      assert.equal(readFileSync(join(output, file), 'utf8'), locked ? 'old' : 'new');
    }
  }
} finally {
  spawnSync('reg.exe', ['delete', 'HKCU\\' + root, '/f', '/reg:64'], { windowsHide: true });
  rmSync(dir, { recursive: true, force: true });
}
