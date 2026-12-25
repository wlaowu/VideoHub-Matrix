"""Isolated Windows launch/lock/console shutdown; never reads a real account directory."""
import ctypes, hashlib, json, os, shutil, socket, subprocess, sys, time, uuid
from pathlib import Path
from urllib.request import build_opener, ProxyHandler

root = Path(__file__).resolve().parents[2]
run = root / 'artifacts' / 'local-ai' / ('native-' + uuid.uuid4().hex)
run.mkdir(parents=True)
env = {**os.environ, 'LOCALAPPDATA': str(run / 'data'), 'CODEX_HOME': str(run / 'empty-codex')}
binary = root / 'target' / 'debug' / 'VideoBuddy-YouTube.exe'
assert binary.is_file(), 'Build the desktop Rust target through scripts/cargo.mjs first.'
with socket.socket() as probe:
    probe.bind(('127.0.0.1', 0))
    port = probe.getsockname()[1]
origin = f'http://127.0.0.1:{port}'
http = build_opener(ProxyHandler({}))
start = subprocess.STARTUPINFO(); start.dwFlags |= subprocess.STARTF_USESHOWWINDOW; start.wShowWindow = 0
wrapper = '--npm-wrapper' in sys.argv[1:]
direct_args = [str(binary), '--local-ai', '--no-browser', '--port', str(port)]
if wrapper:
    npm = shutil.which('npm.cmd')
    assert npm, 'npm.cmd not found'
    # Pass cmd's own quoting grammar directly; list2cmdline targets C argv parsing.
    args = f'"{os.environ["COMSPEC"]}" /d /s /c ""{npm}" run dev:ai -- --no-browser --port {port}"'
else:
    args = direct_args
owned_services = []

def process_info(pid):
    result = subprocess.run(['powershell.exe', '-NoProfile', '-NonInteractive', '-Command',
        f'Get-CimInstance Win32_Process -Filter "ProcessId = {int(pid)}" | Select-Object ProcessId,ParentProcessId,ExecutablePath | ConvertTo-Json -Compress'],
        capture_output=True, text=True, timeout=15, creationflags=subprocess.CREATE_NO_WINDOW)
    assert result.returncode == 0
    return json.loads(result.stdout.strip() or 'null')

def owned_service(parent):
    result = subprocess.run(['powershell.exe', '-NoProfile', '-NonInteractive', '-Command',
        f'(Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort {port} -State Listen -ErrorAction Stop).OwningProcess'],
        capture_output=True, text=True, timeout=15, creationflags=subprocess.CREATE_NO_WINDOW)
    assert result.returncode == 0
    pid = int(result.stdout.strip())
    info = process_info(pid)
    assert Path(info['ExecutablePath']).resolve() == binary.resolve()
    current = pid
    for _ in range(16):
        if current == parent.pid:
            owned_services.append(pid)
            return
        info = process_info(current)
        assert info, 'Owned process ancestry disappeared'
        current = info['ParentProcessId']
    raise AssertionError('Service is not a descendant of this launcher')
def launch():
    return subprocess.Popen(args, cwd=root, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                            creationflags=subprocess.CREATE_NEW_CONSOLE, startupinfo=start)
def ready(process):
    deadline = time.monotonic() + (120 if wrapper else 20)
    while time.monotonic() < deadline:
        if process.poll() is not None:
            stdout, stderr = process.communicate(timeout=5)
            (run / 'startup-failure.txt').write_bytes(stdout + stderr)
            raise AssertionError(f'Owned service exited before ready; see {run / "startup-failure.txt"}')
        try:
            with http.open(origin+'/health', timeout=.3) as response:
                assert json.load(response)['service'] == 'VideoPublisherDesktopLocalAI'
                if wrapper:
                    owned_service(process)
                return
        except OSError: time.sleep(.05)
    raise AssertionError('Owned service did not start.')
kernel = ctypes.WinDLL('kernel32', use_last_error=True)
handler_type = ctypes.WINFUNCTYPE(ctypes.c_bool, ctypes.c_uint)
handler = handler_type(lambda event: True)
def stop(process):
    # The child owns a new, hidden console. Detach this helper only, attach to that
    # verified child, and send CTRL_BREAK to that console, never another application.
    kernel.FreeConsole()
    assert kernel.AttachConsole(process.pid), 'Cannot attach to the owned child console.'
    assert kernel.SetConsoleCtrlHandler(handler, True)
    try:
        assert kernel.GenerateConsoleCtrlEvent(0 if wrapper else 1, 0)
        process.wait(timeout=40)
    finally:
        kernel.FreeConsole()
    if wrapper:
        stdout, stderr = process.communicate(timeout=5)
        assert '服务已停止' in stdout.decode('utf-8', errors='replace'), 'Rust did not report graceful shutdown'
        assert all(process_info(pid) is None for pid in set(owned_services)), 'Owned service survived launcher shutdown'
        # npm/cmd may report interruption while the Rust child has shut down normally.
        assert process.returncode in (0, 1, 130, 3221225786), f'Unexpected wrapper exit {process.returncode}'
        with socket.socket() as probe:
            assert probe.connect_ex(('127.0.0.1', port)) != 0, 'Listener survived shutdown'
        with (run / 'launcher-output.txt').open('ab') as log:
            log.write(stdout + stderr)
    else:
        assert process.returncode == 0, 'Controlled shutdown did not exit successfully.'

process = launch()
try:
    ready(process)
    directory = run / 'data' / 'com.example.VideoBuddy-YouTube' / 'local-ai'
    vault = directory / 'credentials.dpapi'
    assert vault.is_file()
    initial = hashlib.sha256(vault.read_bytes()).hexdigest()
    other = subprocess.run(direct_args, cwd=root, env=env, capture_output=True, timeout=20, creationflags=subprocess.CREATE_NO_WINDOW)
    assert other.returncode != 0, 'Second instance must fail.'
    ready(process)
    stop(process)
    process = launch(); ready(process)
    assert hashlib.sha256(vault.read_bytes()).hexdigest() == initial, 'Restart must preserve encrypted record.'
    stop(process)
    with socket.socket() as conflict:
        conflict.bind(('127.0.0.1', port)); conflict.listen()
        result = subprocess.run(direct_args, cwd=root, env=env, capture_output=True, timeout=20, creationflags=subprocess.CREATE_NO_WINDOW)
        assert result.returncode != 0, 'Occupied port must fail.'
    report = {'passed': ['independent hidden-console startup', 'actual health identity', 'DPAPI record creation', 'second-instance rejection', 'npm.cmd CTRL_C graceful Rust exit and port release' if wrapper else 'CTRL_BREAK graceful exit', 'reopen encrypted-byte preservation', 'foreign port rejection'], 'port': port, 'launcher': 'npm.cmd run dev:ai' if wrapper else 'direct Rust CLI', 'owned_service_pids': owned_services, 'real_authorization': False, 'real_generation': False}
    (run / 'result.json').write_text(json.dumps(report, indent=2)+'\n', encoding='utf-8')
    print(json.dumps({'result':str((run/'result.json').relative_to(root)), 'checks':len(report['passed'])}))
finally:
    if process.poll() is None:
        process.terminate(); process.wait(timeout=10)
