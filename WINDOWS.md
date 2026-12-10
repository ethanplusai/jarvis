# JARVIS on Windows

Everything in the README applies. This page covers what is different on
Windows 10/11: setup commands, and what each macOS-only piece was replaced
with.

## Setup (PowerShell)

Prerequisites: Python 3.11+, Node.js 18+, Git for Windows, and Chrome or Edge
(the microphone needs the Web Speech API; Edge is Chromium and has it).

1. Install Claude Code as the **native Windows build**, so `claude` is an
   `.exe`. The npm package installs a `claude.cmd` batch shim, and preflight
   warns about it: cmd.exe re-parses every argument JARVIS passes, and
   stopping the shim does not stop node.

   ```powershell
   irm https://claude.ai/install.ps1 | iex
   ```

   Then log in once with `claude`.

2. Python and frontend dependencies, from the repository root:

   ```powershell
   python -m venv .venv
   .\.venv\Scripts\python.exe -m pip install -r requirements.txt
   .\.venv\Scripts\python.exe -m playwright install chromium
   cd frontend; npm install; cd ..
   ```

3. `.env` and the certificate (required, see CLAUDE.md). Git for Windows ships
   a native OpenSSL:

   ```powershell
   Copy-Item .env.example .env
   & "C:\Program Files\Git\ucrt64\bin\openssl.exe" req -x509 -newkey rsa:2048 -keyout key.pem -out cert.pem -days 365 -nodes -subj "/CN=localhost"
   ```

   Put your Fish Audio key in `.env` as `FISH_API_KEY`. Use the `ucrt64`
   openssl, not `usr\bin`: the MSYS build rewrites `/CN=localhost` as a file
   path and writes a certificate with an empty subject.

4. Run the backend and the frontend in two terminals:

   ```powershell
   .\.venv\Scripts\python.exe server.py --host 127.0.0.1
   ```

   ```powershell
   cd frontend; npm run dev
   ```

   Open `http://localhost:5173` in Chrome or Edge.

## What replaced what

| macOS | Windows | Module |
|---|---|---|
| Terminal.app via AppleScript | Windows Terminal (`wt`, new window, blue tab), else a PowerShell console. The directory is passed as its own argument, never spliced into a `cd` command | `actions.py` |
| `open location` in Chrome | Launches `chrome.exe`, falling back to `msedge.exe`. Only `http(s)://` and `file:///` URLs are accepted, so a URL cannot become a browser switch or a protocol handler | `actions.py` |
| `open` / VS Code | VS Code's `Code.exe` if installed, else Notepad (files) or Explorer (folders). Never `os.startfile`, which would *run* a `.bat` or `.exe` | `actions.py` |
| Notification Center | A toast through the WinRT API from Windows PowerShell. Untrusted text travels in environment variables and is assigned as XML text, never as script | `notifier.py` |
| `screencapture` + `sips` | GDI capture and downscale through `ctypes`, PNG encoded in-process. The picture never touches disk | `screen.py` |
| System Events window list | `EnumWindows` through `ctypes` (visible, uncloaked, non-tool windows, front to back) | `screen.py` |
| Keystroke into a Terminal tab found by tty | `win_console_key.py`: attaches to the session's own console and writes the key into its input buffer with `WriteConsoleInputW`. No focus change, no window brought forward, and the same closed vocabulary (Return, Escape, 1-9), checked again inside the helper | `dialog.py` |
| Unix-socket inbox | Named pipe (`\\.\pipe\LOCAL\cc-msg-...`), which is what Claude Code publishes on Windows | `session_steer.py`, `session_watch.py` |
| Accessibility / Screen Recording grants | Not needed; preflight reports them as OK | `preflight.py` |
| Keychain OAuth expiry | `<config dir>\.credentials.json`; only the expiry is read | `preflight.py` |

## Windows traps fixed along the way

- **`os.kill(pid, 0)` is not a liveness check on Windows.** `signal.CTRL_C_EVENT`
  is 0, so it sends Ctrl+C to every process on the caller's console. The
  session watcher called it on every Claude process, every poll. It now uses
  `winplat.pid_alive` (OpenProcess + GetExitCodeProcess).
- `shlex.split` of the `claude` path ate the backslashes (`C:\Users\...` became
  `C:Users...`), so neither the brain nor any run could ever start.
  `claude_env.split_command` handles Windows paths.
- Project paths had to start with `/`, so no Windows project was recognised.
- `strftime("%-I")` raised "Invalid format string" in the usage report.
- `datetime(2, 1, 1).timestamp()` raised OverflowError at import (`usage_scan.py`).
- `JARVIS_PROJECT_ROOTS` split on `:`, cutting `C:\...` at the drive letter.
  It now uses `os.pathsep` (`;` on Windows), like `JARVIS_CLAUDE_CONFIG_DIRS`.
- The persona was written with CRLF and then hashed as LF, so JARVIS took its
  own file for a user edit and never updated it again.
- `AppData`, `NTUSER.DAT` and PowerShell's history are now on the
  sensitive-file wall, alongside macOS `Library/`.
- `.gitattributes` keeps the templates LF so their shipped hashes match.

## Known limits

- **Keypresses reach console-hosted sessions only**: `claude` in Windows
  Terminal, a conhost window, or VS Code's terminal. Sessions inside the
  Claude desktop app have no console and come back "not found", the same
  answer macOS gives for non-Terminal hosts. A session running as
  administrator can only be reached from an elevated JARVIS.
- **Steering authentication is unverified on Windows.** Messages go to the
  named pipe with the same JSON lines as on macOS (plus
  `CLAUDE_CODE_MESSAGING_TOKEN` if set). Claude Code also writes a
  `<pid>.<hash>.key` file next to each session's roster entry. If a target
  session needs that key, steers will be sent but ignored. Check with one
  test steer before relying on it.
- `get_chrome_tab_info` is macOS-only (nothing calls it).
- The default is still `JARVIS_SKIP_PERMISSIONS=true`: spawned runs execute
  with full rights in the target folder. That is the upstream design, not a
  Windows change.

## Tests

```powershell
.\.venv\Scripts\python.exe -m pytest
```

`tests/test_windows_port.py` covers the Windows code. It includes a real
named-pipe round trip and a real keypress into a hidden console child.
`tests/conftest.py` skips, on Windows only, two listed groups:

- tests of the macOS implementation itself (AppleScript text, `screencapture`
  argv, Unix sockets)
- tests whose fixtures cannot be built on Windows (shebang fakes, POSIX file
  modes, filenames NTFS forbids)

Each entry says why. Two tests are still environment-dependent:

- `test_projects_api.py` picks up real Claude sessions running on the machine.
- `test_events_are_batched_not_written_per_event` depends on how the pipe
  delivers lines.

Symlink tests skip unless Developer Mode is on.
