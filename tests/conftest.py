import asyncio
import os
import sys
from pathlib import Path

import pytest
import pytest_asyncio

IS_WINDOWS = sys.platform == "win32"

# Tests that exercise the macOS IMPLEMENTATION itself — the AppleScript text,
# `screencapture`/`sips` argv, `ps`/`pgrep`, a Unix-socket transport. On
# Windows that code is not reached at all: each module takes its Windows
# branch, which tests/test_windows_port.py holds to the same rules. Listed by
# file (whole file) or `file::test` (one test); anything platform-neutral in
# these files still runs.
MACOS_IMPLEMENTATION_TESTS = (
    "test_screen_sight.py",            # screencapture / sips / osascript argv
    "test_applescript_escape.py",
    "test_applescript_url_injection.py",
    "test_notifier.py",                # osascript argv and script text
    "test_session_steer.py",           # a fake session on an AF_UNIX socket
    # The AppleScript tab lookup, `ps`/`pgrep`, and the focus-theft warning.
    "test_answer_dialog.py::test_sent",
    "test_answer_dialog.py::test_not_found_when_no_terminal_tab_owns_that_tty",
    "test_answer_dialog.py::test_not_permitted",
    "test_answer_dialog.py::test_failed_when_the_script_errors_for_another_reason",
    "test_answer_dialog.py::test_failed_when_osascript_hangs_and_is_killed",
    "test_answer_dialog.py::test_the_frontmost_app_is_captured_first_and_restored_after",
    "test_answer_dialog.py::test_the_send_script_re_checks_the_tty_before_pressing",
    "test_answer_dialog.py::test_a_digit_is_sent_as_that_one_character_and_nothing_else",
    "test_answer_dialog.py::test_the_readback_names_the_key_and_warns_about_the_focus",
    "test_answer_dialog.py::test_a_slow_ps_does_not_freeze_the_loop",
    "test_answer_dialog.py::test_a_slow_pgrep_does_not_freeze_the_loop",
    "test_repo_tools.py::test_vs_code_is_preferred_but_not_required",
)

# Tests whose FIXTURES are POSIX-shaped rather than whose subject is: a
# shebang script standing in for `gh`, a `sleep` grandchild, a POSIX file
# mode, a filename NTFS cannot hold. The code under test is the same on
# Windows; the fixture cannot be built there.
POSIX_FIXTURE_TESTS = (
    "test_github_lookup.py",           # fakes `gh` as an executable script
    "test_run_executor.py::test_a_child_that_exited_is_reaped_even_though_the_pipe_is_held",
    "test_run_executor.py::test_a_grandchild_holding_stderr_too_is_still_bounded",
    "test_run_executor.py::test_every_way_of_going_quiet_still_reaches_a_terminal_state[sigstop]",
    "test_run_executor.py::test_no_way_of_going_quiet_leaks_the_concurrency_permit[sigstop]",
    "test_run_executor.py::test_terminate_still_reaps_a_child_that_ignores_sigterm",
    # chmod 0o600: Windows has no POSIX modes; the profile ACL protects these.
    "test_internal_tool.py::test_the_token_file_is_not_world_readable",
    "test_internal_tool.py::test_ensure_tool_token_fixes_permissions_of_a_pre_existing_file",
    "test_private_data.py::test_the_generated_mcp_config_is_not_world_readable",
    "test_private_data.py::test_a_pre_existing_mcp_config_has_its_mode_forced_back",
    # Filenames with < > " | or a newline: NTFS refuses them, so the attack
    # these tests rehearse cannot be staged on Windows at all.
    "test_untrusted_wrapper.py::test_a_hostile_filename_cannot_escape_read_files_block",
    "test_untrusted_wrapper.py::test_a_hostile_filename_cannot_stand_outside_the_block_either",
    "test_untrusted_wrapper.py::test_a_hostile_project_name_cannot_write_a_tag",
    "test_tool_argument_echo.py::test_a_file_the_repository_named_is_not_spoken_raw",
    # Byte offsets of a fixture written with write_text (CRLF on Windows).
    "test_usage_scan.py::test_a_replaced_file_at_the_same_path_and_size_is_read_from_the_start",
    # "/p/chitauri" is not an absolute path on Windows, so it has no file URI.
    "test_projects_api.py::test_open_in_browser_calls_actions_with_a_file_uri",
)


def pytest_collection_modifyitems(config, items):
    if not IS_WINDOWS:
        return
    def _listed(nodeid: str, patterns) -> bool:
        return any(nodeid == p or nodeid.startswith(p + "::") or nodeid.startswith(p + "[")
                   for p in patterns)

    mac = pytest.mark.skip(reason="tests the macOS implementation; Windows is "
                                  "covered by test_windows_port.py")
    posix = pytest.mark.skip(reason="POSIX-only fixture; the code under test "
                                    "is the same on Windows")
    for item in items:
        nodeid = item.nodeid.replace("\\", "/").split("tests/", 1)[-1]
        if _listed(nodeid, MACOS_IMPLEMENTATION_TESTS):
            item.add_marker(mac)
        elif _listed(nodeid, POSIX_FIXTURE_TESTS):
            item.add_marker(posix)


@pytest.fixture(autouse=True)
def _symlinks_need_developer_mode_on_windows(monkeypatch):
    """Creating a symlink on Windows needs Developer Mode or admin
    (WinError 1314). A test that needs one is skipped, not failed, there —
    the containment code it checks is the same `realpath` either way."""
    if not IS_WINDOWS:
        return
    real_os, real_path = os.symlink, Path.symlink_to

    def _guard(fn):
        def wrapped(*a, **k):
            try:
                return fn(*a, **k)
            except OSError as e:
                if getattr(e, "winerror", None) == 1314:
                    pytest.skip("symlinks need Developer Mode on Windows")
                raise
        return wrapped
    monkeypatch.setattr(os, "symlink", _guard(real_os))
    monkeypatch.setattr(Path, "symlink_to", _guard(real_path))


@pytest.fixture(autouse=True)
def _never_spawn_a_real_brain(monkeypatch):
    """server.lifespan builds the brain but must not start `claude` under test."""
    monkeypatch.setenv("JARVIS_BRAIN_AUTOSTART", "0")


@pytest.fixture(autouse=True)
def _never_post_a_real_notification(monkeypatch, request):
    """No test may spam the developer's Notification Centre.

    Patched on the `notifier` module object itself rather than on `server`, so
    the `importlib.reload(server_module)` that several test fixtures do cannot
    hand the real implementation back. test_notifier.py is exempt: it tests
    notify() itself and mocks the subprocess boundary directly.
    """
    if request.module.__name__.endswith("test_notifier"):
        return
    import notifier

    async def _blocked(*args, **kwargs):
        raise AssertionError("a test tried to post a real macOS notification; "
                             "mock notifier.notify")

    monkeypatch.setattr(notifier, "notify", _blocked)


@pytest.fixture(autouse=True)
def _never_touch_the_real_projects_folder(monkeypatch, tmp_path):
    """No test may create a directory in the user's real ~/Projects.

    `create_project` writes into JARVIS_PROJECTS_DIR (default ~/Projects) and
    will create that root if it is missing, so the default is redirected into
    a tmp_path for every test — the same reasoning as JARVIS_DATA_DIR. A test
    that wants its own root still sets the variable itself; this only fills in
    a safe default.
    """
    monkeypatch.setenv("JARVIS_PROJECTS_DIR", str(tmp_path / "projects-root"))


@pytest.fixture(autouse=True)
def _never_write_to_the_live_dotenv(monkeypatch, tmp_path):
    """No test may write into the developer's live `.env`.

    Found the hard way: the settings endpoints write straight into the
    repository's own .env, so a test that posted a preference silently
    rewrote the developer's real configuration — and a test written to
    prove `.env` line injection injected the line for real. Same reasoning
    as JARVIS_DATA_DIR; a test that wants its own file still sets the
    variable itself.
    """
    monkeypatch.setenv("JARVIS_ENV_FILE", str(tmp_path / "dotenv" / ".env"))


@pytest.fixture(autouse=True)
def _never_write_to_the_live_data_dir(monkeypatch, tmp_path):
    """No test may write into the user's real `data/`.

    Most tests already set JARVIS_DATA_DIR (and still do — this only fills in
    a safe default), but a test that merely drives the brain writes there too
    now that a rate-limit event is persisted: without this, running the suite
    overwrote the live usage reading with a fixture's fake one.
    """
    monkeypatch.setenv("JARVIS_DATA_DIR", str(tmp_path / "data-dir"))


@pytest_asyncio.fixture(autouse=True)
async def _no_run_left_mid_flight():
    """No test may end with a run's driver still starting its child.

    The CI hang, twice, on the macOS runner's Python 3.12 and never on 3.13:
    a test spawned a run, asserted on the row, and returned in the same
    millisecond — while `RunExecutor._drive` was still inside
    `asyncio.create_subprocess_exec`, before the child existed. The loop's
    teardown then cancelled that task mid-spawn, and 3.12's subprocess
    transport never completes a cancellation delivered there: the suite sat
    in `_cancel_all_tasks` until GitHub killed the job 25 minutes later.
    3.13 completes it, which is why no local run ever showed it.

    So every driver alive at the end of a test is waited for here, inside
    the test's own loop, before the runner closes it. A test's fake `claude`
    exits in milliseconds, so the wait is normally nothing; a driver that
    is queued or reading forever is cancelled only after it has had time to
    get past the spawn, which is the one place cancellation must not land.
    """
    yield
    me = asyncio.current_task()

    def _alive(qualname: str) -> list:
        return [t for t in asyncio.all_tasks()
                if t is not me and not t.done()
                and getattr(t.get_coro(), "__qualname__", "") == qualname]

    # First, the exact place: asyncio's own pipe-connection task, which
    # exists only between fork and "the child is up". Whoever spawned it
    # (a run driver, the brain, a fake `osascript`) is parked on it. Let it
    # finish — milliseconds — and yield once so the spawner moves on.
    connecting = _alive("BaseSubprocessTransport._connect_pipes")
    if connecting:
        await asyncio.wait(connecting, timeout=5)
        await asyncio.sleep(0)
    # Then a run driver still going: give it time to end on its own (a
    # test's fake claude exits at once) before it is cancelled somewhere
    # safe to cancel.
    drivers = _alive("RunExecutor._drive")
    if not drivers:
        return
    _done, pending = await asyncio.wait(drivers, timeout=10)
    for task in pending:
        task.cancel()
    if pending:
        await asyncio.wait(pending, timeout=5)
