"""The memory vault: compressed brain snapshots that round-trip exactly."""
import memory_vault as mv


def make_home(tmp_path):
    home = tmp_path / "home"
    (home / "memory").mkdir(parents=True)
    (home / "journal").mkdir()
    (home / "MEMORY.md").write_text("# index\n- [A](a.md) — hook\n", encoding="utf-8")
    (home / "memory" / "a.md").write_text("# A\n\n_2026-11-18_\n\nfact ünïcode\n", encoding="utf-8")
    (home / "journal" / "j.md").write_text("journal\n", encoding="utf-8")
    (home / "secret.txt").write_text("not memory\n", encoding="utf-8")
    return home


def test_snapshot_round_trips_and_skips_non_memory(tmp_path, monkeypatch):
    home, vault = make_home(tmp_path), tmp_path / "vault"
    monkeypatch.setenv("JARVIS_MEMORY_VAULT", str(vault))
    path = mv.snapshot(home=home, vault=vault)
    assert path and path.suffix == ".jvb"
    files = mv.decode(path.read_bytes())["f"]
    assert set(files) == {"MEMORY.md", "memory/a.md", "journal/j.md"}
    assert files["memory/a.md"].endswith("fact ünïcode\n")


def test_unchanged_brain_writes_nothing(tmp_path):
    home, vault = make_home(tmp_path), tmp_path / "vault"
    assert mv.snapshot(home=home, vault=vault)
    assert mv.snapshot(home=home, vault=vault) is None
    (home / "memory" / "a.md").write_text("changed\n", encoding="utf-8")
    assert mv.snapshot(home=home, vault=vault)
    assert len(mv.snapshots(vault)) == 2


def test_restore_writes_files_back(tmp_path, monkeypatch):
    home, vault = make_home(tmp_path), tmp_path / "vault"
    monkeypatch.setenv("JARVIS_MEMORY_VAULT", str(vault))
    mv.snapshot(home=home, vault=vault)
    (home / "memory" / "a.md").unlink()
    assert mv.restore(home=home) == 3
    assert (home / "memory" / "a.md").read_text(encoding="utf-8").endswith("fact ünïcode\n")


def test_old_snapshots_are_rotated(tmp_path, monkeypatch):
    home, vault = make_home(tmp_path), tmp_path / "vault"
    monkeypatch.setattr(mv, "KEEP", 2)
    for i in range(4):
        (home / "memory" / "a.md").write_text(f"v{i}\n", encoding="utf-8")
        p = mv.snapshot(home=home, vault=vault)
        p.rename(p.with_name(f"brain-2026010{i}T000000-{p.stem.split('-')[-1]}.jvb"))
    mv.snapshot(home=home, vault=vault)          # unchanged: no write, no rotation needed
    (home / "memory" / "a.md").write_text("final\n", encoding="utf-8")
    mv.snapshot(home=home, vault=vault)
    assert len(mv.snapshots(vault)) == 2
