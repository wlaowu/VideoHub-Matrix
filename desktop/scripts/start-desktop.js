// Windows Script Host entry point; intentionally uses JScript-compatible syntax.
// Development stays in the existing npm/Tauri process tree.
// ASCII Unicode escapes preserve Chinese messages with the host's ANSI decoder.
var shell = new ActiveXObject('WScript.Shell');
var files = new ActiveXObject('Scripting.FileSystemObject');
var root = files.GetParentFolderName(files.GetParentFolderName(WScript.ScriptFullName));
var title = 'VideoHub';
var logPath = '';

function quote(value) {
  return '"' + value + '"';
}

function ensureDirectory(directory) {
  if (!files.FolderExists(directory)) files.CreateFolder(directory);
  if (files.GetFolder(directory).Attributes & 1024) {
    throw new Error(
      '\u542f\u52a8\u65e5\u5fd7\u76ee\u5f55\u4e0d\u80fd\u662f\u7b26\u53f7\u94fe\u63a5\u6216\u76ee\u5f55\u8054\u63a5\u3002'
    );
  }
}

try {
  shell.CurrentDirectory = root;
  if (!files.FileExists(files.BuildPath(root, 'package.json'))) {
    throw new Error(
      '\u672a\u627e\u5230\u5de5\u7a0b\u6587\u4ef6\uff0c\u8bf7\u4ece\u672c\u9879\u76ee\u7684\u5feb\u6377\u65b9\u5f0f\u542f\u52a8\u3002'
    );
  }

  // Let the existing Rust single-instance implementation restore its own window.
  // Local AI uses the same executable but is an independent, headless service.
  var executable = files.BuildPath(root, 'target\\debug\\VideoBuddy-YouTube.exe');
  var processes = GetObject('winmgmts:').ExecQuery(
    "SELECT ExecutablePath, CommandLine FROM Win32_Process WHERE Name='VideoBuddy-YouTube.exe'"
  );
  var running = new Enumerator(processes);
  for (; !running.atEnd(); running.moveNext()) {
    var process = running.item();
    if (
      process.ExecutablePath &&
      String(process.ExecutablePath).toLowerCase() === executable.toLowerCase() &&
      !/--local-ai(?:\s|$)/i.test(String(process.CommandLine))
    ) {
      shell.Run(quote(executable), 0, false);
      WScript.Quit(0);
    }
  }

  var artifacts = files.BuildPath(root, 'artifacts');
  ensureDirectory(artifacts);
  var logs = files.BuildPath(artifacts, 'launcher');
  ensureDirectory(logs);
  var logName =
    'startup-' + new Date().getTime() + '-' + Math.floor(Math.random() * 100000) + '.log';
  logPath = files.BuildPath(logs, logName);
  // Only fixed command text and a generated relative log name enter cmd.exe.
  var command =
    quote(shell.ExpandEnvironmentStrings('%SystemRoot%\\System32\\cmd.exe')) +
    ' /d /s /c "npm.cmd run dev > ' +
    quote('artifacts\\launcher\\' + logName) +
    ' 2>&1"';
  var exitCode = shell.Run(command, 0, true);
  if (exitCode !== 0) {
    shell.Popup(
      '\u542f\u52a8\u672a\u5b8c\u6210\u3002\u7a0b\u5e8f\u53ef\u80fd\u4ecd\u5728\u542f\u52a8\uff0c\u6216\u5f00\u53d1\u7aef\u53e3\u88ab\u5360\u7528\uff1b\u8bf7\u7a0d\u5019\u518d\u8bd5\u3002\n\n\u5982\u679c\u95ee\u9898\u6301\u7eed\uff0c\u8bf7\u67e5\u770b\u542f\u52a8\u65e5\u5fd7\uff1a\n' +
        logPath,
      0,
      title,
      16
    );
  }
  WScript.Quit(exitCode);
} catch (error) {
  var diagnosticLocation = logPath || root;
  if (logPath) {
    try {
      var diagnostic = files.OpenTextFile(logPath + '.error.txt', 8, true, -1);
      diagnostic.WriteLine(String(error.message));
      diagnostic.Close();
    } catch (diagnosticError) {
      diagnosticLocation = root;
    }
  }
  shell.Popup(
    '\u65e0\u6cd5\u542f\u52a8 VideoHub\u3002\u8bf7\u786e\u8ba4\u5de5\u7a0b\u76ee\u5f55\u53ef\u7528\u3001\u5f00\u53d1\u73af\u5883\u5df2\u5b89\u88c5\u3002\n\n' +
      diagnosticLocation,
    0,
    title,
    16
  );
  WScript.Quit(1);
}
