"""Every command is checked against memory (recall) and changes it (consolidation)."""
import asyncio
import sys
import textwrap

import pytest

import memory_cycle as mc


def write(d, name, title, body):
    (d / name).write_text(f"# {title}\n\n_2026-11-18_\n\n{body}\n", encoding="utf-8")


@pytest.fixture
def memdir(tmp_path):
    d = tmp_path / "memory"
    d.mkdir()
    write(d, "products.md", "Acme Health products", "Flagship DermaGlass marine mask with peptides.")
    write(d, "site.md", "Acme Health website", "acme.example, GA4 cookies, waitlist issue.")
    write(d, "cat.md", "Favourite cat", "The office cat is called Biscuit.")
    return d


def test_recall_finds_the_matching_memory(memdir):
    block = mc.recall("Jarvis, what peptides are in the DermaGlass mask?", memdir)
    assert block and "Acme Health products" in block
    assert "Biscuit" not in block


def test_recall_returns_none_when_nothing_matches(memdir):
    assert mc.recall("what is the weather tomorrow", memdir) is None


def test_recall_respects_the_size_cap(memdir):
    write(memdir, "long.md", "DermaGlass formula", "DermaGlass " * 2000)
    block = mc.recall("DermaGlass formula", memdir, max_chars=600)
    assert len(block) < 900


def test_exchanges_text_lists_each_turn():
    c = mc.Consolidator.__new__(mc.Consolidator)
    turns = [mc._Turn("open the site", "Opened it, sir.", ["WebFetch", "WebFetch"])]
    text = mc.Consolidator.exchanges_text(c, turns)
    assert "User said: open the site" in text and "Tools used: WebFetch" in text
    assert text.count("WebFetch") == 1


def test_consolidator_batches_turns_and_runs_one_pass(tmp_path):
    home = tmp_path / "home"
    (home / "memory").mkdir(parents=True)
    fake = tmp_path / "fake_claude.py"
    # A stand-in for `claude -p`: appends the prompt's exchanges to a file.
    fake.write_text(textwrap.dedent("""
        import sys, pathlib
        prompt = sys.argv[sys.argv.index("-p") + 1]
        pathlib.Path("memory/log.md").open("a", encoding="utf-8").write(prompt.split("EXCHANGES:")[1])
        print("Updated one memory.")
    """), encoding="utf-8")

    async def scenario():
        snapshots = []

        async def after():
            snapshots.append(1)

        c = mc.Consolidator(home, claude=f'"{sys.executable}" "{fake}"', debounce=0.3, after=after)
        c.claude = f'"{sys.executable}" "{fake}"'     # resolve_claude must not rewrite it
        c.start()
        c.note_turn("remember the cat is Biscuit", "Noted, sir.")
        await asyncio.sleep(0.1)
        c.note_turn("and the dog is Rex", "Noted, sir.", ["remember"])
        for _ in range(100):
            if c.passes:
                break
            await asyncio.sleep(0.1)
        await c.stop()
        return c, snapshots

    c, snapshots = asyncio.run(scenario())
    assert c.passes == 1                               # two turns, one pass
    log = (home / "memory" / "log.md").read_text(encoding="utf-8")
    assert "Biscuit" in log and "Rex" in log
    assert c.last_summary == "Updated one memory."
    assert snapshots == [1]


def test_enabled_by_default(monkeypatch):
    monkeypatch.delenv("JARVIS_MEMORY_EACH_TURN", raising=False)
    assert mc.enabled()
    monkeypatch.setenv("JARVIS_MEMORY_EACH_TURN", "false")
    assert not mc.enabled()


def test_remove_merged_deletes_only_marked_memory_files(tmp_path):
    d = tmp_path / "memory"
    d.mkdir()
    (d / "gone.md").write_text("# MERGED\n", encoding="utf-8")
    (d / "kept.md").write_text("# Kept\n\nsays # MERGED inside\n", encoding="utf-8")
    (tmp_path / "outside.md").write_text("# MERGED\n", encoding="utf-8")
    assert mc.remove_merged(d) == 1
    assert not (d / "gone.md").exists()
    assert (d / "kept.md").exists() and (tmp_path / "outside.md").exists()
