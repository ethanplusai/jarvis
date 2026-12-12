"""Tool calls -> animation kinds, and real Windows icons by extension."""
import sys

import pytest

import activity
import icons


def test_writes_are_coding_with_a_basename_only():
    a = activity.classify_tool("Edit", {"file_path": r"C:\Users\Tony Stark\proj\src\server.py"})
    assert a == {"kind": "coding", "mode": "write", "file": "server.py", "ext": "py"}


def test_shell_test_runs_read_as_tests():
    assert activity.classify_tool("Bash", {"command": "python -m pytest -q"})["mode"] == "test"
    assert activity.classify_tool("PowerShell", {"command": "npm run build"})["mode"] == "test"
    assert activity.classify_tool("Bash", {"command": "ls -la"})["mode"] == "run"


def test_command_text_is_never_carried():
    a = activity.classify_tool("Bash", {"command": "echo SECRET_TOKEN=abc"})
    assert "SECRET" not in repr(a) and a["file"] is None


def test_file_reads_and_globs():
    assert activity.classify_tool("Read", {"file_path": "/a/b/report.docx"}) == {"kind": "files", "mode": "read", "file": "report.docx", "ext": "docx"}
    g = activity.classify_tool("Glob", {"pattern": "**/*.pdf"})
    assert g["kind"] == "files" and g["ext"] == "pdf" and g["file"] is None


def test_web_chrome_and_desktop():
    assert activity.classify_tool("WebSearch", {})["kind"] == "research"
    assert activity.classify_tool("WebFetch", {})["mode"] == "read"
    assert activity.classify_tool("mcp__claude-in-chrome__navigate", {})["mode"] == "browse"
    assert activity.classify_tool("mcp__claude-in-chrome__get_page_text", {})["mode"] == "read"
    assert activity.classify_tool("mcp__windows__Type", {})["mode"] == "typing"
    assert activity.classify_tool("mcp__windows__Click", {})["mode"] == "mouse"


def test_jarvis_tools_map_to_memory_and_build():
    assert activity.classify_tool("mcp__jarvis__remember", {})["mode"] == "absorb"
    assert activity.classify_tool("mcp__jarvis__recall", {})["mode"] == "recall"
    assert activity.classify_tool("mcp__jarvis__spawn_run", {})["kind"] == "build"
    assert activity.classify_tool("mcp__jarvis__list_sessions", {}) is None


def test_unknown_tools_and_outcomes():
    assert activity.classify_tool("ToolSearch", {}) is None
    assert activity.classify_tool(None, None) is None
    assert activity.outcome_for("result") == "success"
    assert activity.outcome_for("timeout") == "error"
    assert activity.outcome_for("rate_limited") is None


@pytest.mark.parametrize("bad", ["", "a b", "../x", "x" * 11, "py;rm", "py\n"])
def test_icon_extensions_are_validated(bad):
    assert not icons.valid_ext(bad)
    assert icons.get_icon(bad) is None


@pytest.mark.skipif(sys.platform != "win32", reason="real Windows shell icons")
def test_a_real_windows_icon_comes_back_as_png(tmp_path, monkeypatch):
    monkeypatch.setattr(icons, "cache_dir", lambda: tmp_path)
    png = icons.get_icon("txt")
    assert png and png[:8] == b"\x89PNG\r\n\x1a\n"
    assert (tmp_path / "txt.png").is_file()
    assert icons.get_icon("txt") == png        # second call is served from the cache


def test_helpers_are_a_swarm():
    for name in ("Agent", "Task"):
        assert activity.classify_tool(name, {"prompt": "secret"}) == {
            "kind": "swarm", "mode": "start", "file": None, "ext": None}


@pytest.mark.parametrize("cmd", ["rm -rf build", "Remove-Item -Force a.txt", "del a.txt", "cd x && rm a",
                                 "git rm old.py", "find . -name '*.pyc' -delete"])
def test_deleting_files_is_its_own_motion(cmd):
    assert activity.classify_tool("Bash", {"command": cmd}) == {"kind": "files", "mode": "delete", "file": None, "ext": None}


@pytest.mark.parametrize("cmd", ["docker rm box", "npm rm left-pad", "echo model", "git remote -v", "ls rm.txt"])
def test_other_commands_are_not_deletes(cmd):
    assert activity.classify_tool("Bash", {"command": cmd})["mode"] == "run"


def test_a_saved_lesson_reads_as_learning():
    assert activity.classify_tool("mcp__jarvis__teach", {})["mode"] == "learn"
    assert activity.classify_tool("mcp__jarvis__approve_learning", {})["mode"] == "learn"


def test_test_verdicts_only_say_what_the_command_reported():
    ran = {"command": "cd app && pytest -q 2>&1"}
    assert activity.verdict_for("Bash", ran, False)["mode"] == "pass"
    assert activity.verdict_for("Bash", ran, True)["mode"] == "fail"
    # a pipe hides pytest's exit status, and a background run has not finished
    assert activity.verdict_for("Bash", {"command": "pytest | tail -3"}, False) is None
    assert activity.verdict_for("Bash", {"command": "pytest", "run_in_background": True}, False) is None
    assert activity.verdict_for("Bash", {"command": "ls"}, True) is None
