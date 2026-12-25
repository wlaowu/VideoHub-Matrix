import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = async (file) =>
  (await readFile(new URL('../' + file, import.meta.url), 'utf8')).replaceAll('\r\n', '\n');
const template = await read('packaging/nsis/installer.nsi');
const hooks = await read('packaging/nsis/publisher.nsh');
const shell = await read('crates/desktop-shell/src/single_instance.rs');
const install = template.split('Section Install\n')[1].split('SectionEnd')[0];
const uninstall = template.split('Section Uninstall\n')[1].split('SectionEnd')[0];

function ordered(source, ...steps) {
  let offset = 0;
  for (const step of steps) {
    const at = source.indexOf(step, offset);
    assert.ok(at >= 0, 'Missing or out of order: ' + step);
    offset = at + step.length;
  }
}

test('a newer install completed behind the wizard cannot be overwritten by a stale installer', () => {
  ordered(
    install,
    '!insertmacro NSIS_HOOK_PREINSTALL',
    'Call ReadInstalledVersion',
    '${If} $MaintenanceOrder < 0',
    '!insertmacro PublisherStopInstall',
    'SetOutPath $INSTDIR',
    'File "${MAINBINARYSRCPATH}"',
    '!insertmacro NSIS_HOOK_POSTINSTALL',
  );
  ordered(
    template.split('!macro PublisherStopInstall ')[1] ?? '',
    '!insertmacro PublisherReleaseGuards',
    'SetErrorLevel',
    'Quit',
  );
});

test('in-place maintenance skips relocation and validates the destination even with /D or /S', () => {
  ordered(
    template,
    '!define MUI_PAGE_CUSTOMFUNCTION_PRE SelectInstallDirectory',
    '!insertmacro MUI_PAGE_DIRECTORY',
  );
  const page = template.split('Function SelectInstallDirectory\n')[1].split('FunctionEnd')[0];
  ordered(page, '$PassiveMode', 'Abort', '"UninstallString"', '!= ""', 'Abort');
  ordered(
    install,
    '!insertmacro NSIS_HOOK_PREINSTALL',
    '!insertmacro PublisherCheckOwner',
    'SetOutPath $INSTDIR',
  );
});

test('an obsolete uninstaller must prove directory and version ownership before any deletion', () => {
  ordered(
    uninstall,
    '!insertmacro NSIS_HOOK_PREUNINSTALL',
    '!insertmacro PublisherLocalRoot',
    '!insertmacro PublisherCheckOwner',
    '"DisplayVersion"',
    '$InstalledVersion != "${VERSION}"',
    '!insertmacro PublisherStopInstall',
    'Delete "$INSTDIR',
    'DeleteRegKey',
    '!insertmacro NSIS_HOOK_POSTUNINSTALL',
  );
  const owner = template.split('!macro PublisherCheckOwner\n')[1].split('!macroend')[0];
  ordered(
    template.split('!macro PublisherReadOwner\n')[1].split('!macroend')[0],
    '"${MANUPRODUCTKEY}"',
    '"InstallLocation"',
    '"UninstallString"',
    String.raw`\\?\$INSTDIR`,
    String.raw`\\?\$INSTDIR\uninstall.exe`,
  );
  ordered(
    owner,
    '!insertmacro PublisherReadOwner',
    '!= "$INSTDIR"',
    '!= "$\\"$INSTDIR$\\""',
    '!= "$\\"$INSTDIR\\uninstall.exe$\\""',
    '!insertmacro PublisherStopInstall',
  );
  ordered(
    hooks.split('!macro NSIS_HOOK_POSTUNINSTALL')[1],
    'IsShortcutTarget',
    'MAINBINARYNAME',
    'Pop $0',
    '${If} $0 = 1',
    'Delete ',
    '${EndIf}',
  );
});

test('a duplicate or partially acquired mutex cannot outlive a busy warning', () => {
  ordered(
    hooks.split('!macro PublisherAcquireGuard')[1],
    '${If} $8 = 0',
    'CloseHandle(p r8)',
    '!insertmacro PublisherReleaseGuards',
    'MessageBox',
    'SetErrorLevel 1618',
    'Quit',
  );
  ordered(
    hooks.split('!macro PublisherReleaseGuards')[1],
    'CloseHandle(p $PublisherAIGuard)',
    'StrCpy $PublisherAIGuard ""',
    'CloseHandle(p $PublisherDesktopGuard)',
    'StrCpy $PublisherDesktopGuard ""',
  );
});

test('uninstall-first cannot dispatch a different registration or remove a replacement uninstaller', () => {
  const leave = template.split('Function PageLeaveReinstall\n')[1].split('FunctionEnd')[0];
  ordered(
    leave,
    '!insertmacro PublisherLocalRoot',
    '!insertmacro PublisherReadOwner',
    '"DisplayVersion"',
    '$4 != $InstalledVersion',
    '$R0 != $INSTDIR',
    '$R1 !=',
    String.raw`$R2 != '"$INSTDIR\uninstall.exe"'`,
    'Abort',
    String.raw`StrCpy $R1 '"$4\uninstall.exe"'`,
    "ExecWait '$R1' $0",
    '!insertmacro NSIS_HOOK_PREINSTALL',
    '"UninstallString"',
    '== ""',
    'Delete "$4\\uninstall.exe"',
    '!insertmacro PublisherReleaseGuards',
  );
});

test('duplicate desktop launches never wait for an installer window', () => {
  ordered(
    shell.split('fn try_guard(')[1],
    'CreateMutexW(',
    'ERROR_ALREADY_EXISTS',
    'drop(guard)',
    'return Ok(None)',
  );
  const acquire = shell.split('pub fn acquire()')[1].split('pub fn acquire_local_ai')[0];
  ordered(
    acquire,
    'try_guard(NAME)?',
    'EnumWindows',
    'if context.found && !context.matching',
    'MessageBoxW',
  );
  assert.doesNotMatch(acquire, /thread::sleep/u);
});

test('legacy 2.0.0 cleanup verifies fixed path and file bytes on a single handle, even without old registration', () => {
  for (const section of [install, uninstall]) {
    ordered(
      section,
      '!insertmacro PublisherCheckOwner',
      '!insertmacro PublisherOpenLegacy',
      '!insertmacro PublisherRetireLegacy',
    );
  }
  ordered(
    install,
    '!insertmacro PublisherOpenLegacy',
    'File "${MAINBINARYSRCPATH}"',
    '!insertmacro PublisherRetireLegacy',
  );
  assert.doesNotMatch(template, /Delete "\$INSTDIR\\\$OldMainBinaryName"/u);
  ordered(
    hooks,
    '!macro PublisherOpenLegacy',
    'GetFileAttributesW',
    'VideoBuddy-YouTube.exe',
    'CreateFileW',
    'CryptCreateHash',
    'CryptHashData',
    'CryptGetHashParam',
    '895ccffbdd0bfd468c11998d525b1e573f5935aba52faea5554bc756b37aacb5',
    '!macro PublisherRetireLegacy',
    'SetFileInformationByHandle',
    'CloseHandle',
  );
});

test('uninstall checks both executable handles before retirement and guards retry of empty directory', () => {
  ordered(
    uninstall,
    '!insertmacro PublisherOpenLegacy',
    '!insertmacro PublisherRemoveCurrent',
    '!insertmacro PublisherRetireLegacy',
    'RMDir "$INSTDIR"',
  );
  assert.doesNotMatch(uninstall, /RMDir\s+\/r\s/iu);
  ordered(
    install,
    '!insertmacro PublisherOpenLegacy',
    '!insertmacro PublisherMigrateLinks',
    '!insertmacro PublisherRetireLegacy',
  );
});
test('legacy migration targets only product links and keeps the no-shortcut option', () => {
  const links = hooks.split('!macro PublisherMigrateLinks')[1].split('!macroend')[0];
  ordered(
    links,
    '$PublisherLegacy != 0',
    '$PublisherLegacyAbsent = 1',
    '$DESKTOP\\',
    '本机 AI.lnk',
  );
  assert.equal(links.match(/!insertmacro PublisherMigrateLink /gu)?.length, 4);
  ordered(
    hooks.split('!macro PublisherMigrateLink LINK')[1],
    'IsShortcutTarget',
    '$INSTDIR\\VideoBuddy-YouTube.exe',
    'Pop $0',
    '${If} $0 = 1',
    'SetShortcutTarget',
    'MAINBINARYNAME',
  );
  ordered(
    hooks.split('!macro NSIS_HOOK_POSTINSTALL')[1],
    '$NoShortcutMode <> 1',
    '${AndIfNot} ${FileExists}',
    'CreateShortcut',
    '--local-ai',
  );
  ordered(
    uninstall,
    'PublisherCheckOwner',
    'PublisherRemoveCurrent',
    'PublisherMigrateLinks',
    'PublisherRetireLegacy',
    'RMDir "$INSTDIR"',
    'Sleep 100',
    'RMDir "$INSTDIR"',
  );
  ordered(
    hooks.split('!macro PublisherRemoveCurrent')[1],
    'CreateFileW',
    'MAINBINARYNAME',
    'Goto publisher_legacy_busy',
    'SetFileInformationByHandle',
    'CloseHandle',
    'Goto publisher_legacy_busy',
  );
});

test('partial registration repair stays inside the guarded in-place install', () => {
  ordered(
    install,
    'PublisherLocalRoot',
    'Call ReadInstalledVersion',
    '!define PublisherRepair',
    'PublisherCheckOwner',
    '!undef PublisherRepair',
    'PublisherOpenLegacy',
    'SetOutPath $INSTDIR',
  );
  assert.doesNotMatch(uninstall, /!define PublisherRepair/u);
  assert.equal(template.match(/!define PublisherRepair/gu)?.length, 1);
  ordered(
    template.split('Function RestorePreviousInstallLocation')[1],
    '"InstallLocation"',
    '"UninstallString"',
    '$R1 !=',
    '$R2 !=',
    'Return',
    'StrCpy $INSTDIR $4',
  );
});

test('silent updates cannot register a release after a skipped payload write', () => {
  ordered(
    install,
    'ClearErrors',
    'SetOutPath $INSTDIR',
    'IfErrors publisher_copy_failed',
    'publisher_copy_main:',
    'ClearErrors',
    'File "${MAINBINARYSRCPATH}"',
    '${If} ${Errors}',
    'Sleep 250',
    'Goto publisher_copy_main',
    'Goto publisher_copy_failed',
    'CreateDirectory',
    'IfErrors publisher_copy_failed',
    'File /a',
    'IfErrors publisher_copy_failed',
    'File /a',
    'IfErrors publisher_copy_failed',
    'WriteUninstaller',
    'IfErrors publisher_copy_failed',
    'WriteRegStr',
    '"DisplayVersion" "${VERSION}"',
    'publisher_copy_failed:',
    '!insertmacro PublisherReleaseGuards',
    'SetErrorLevel 1618',
    'Quit',
  );
});
