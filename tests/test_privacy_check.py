import hashlib
import json
import os
import shutil
import subprocess
from pathlib import Path

import pytest

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
MARKER = "synthetic-marker"
PUBLIC = "tester@users.noreply.github.com"


def git(repo, *args, **env):
    subprocess.run(["git", *args], cwd=repo, check=True, capture_output=True,
                   env={**os.environ, **env})


@pytest.fixture
def repo(tmp_path):
    git(tmp_path, "init", "-q")
    git(tmp_path, "config", "user.name", "Tester")
    git(tmp_path, "config", "user.email", PUBLIC)
    git(tmp_path, "config", "commit.gpgsign", "false")
    # Run only the checker inside this independent fixture; it has its own private regexes.
    scripts = tmp_path / "scripts"
    scripts.mkdir()
    for name in ("privacy_check.sh", "privacy_check.py"):
        shutil.copy(SCRIPTS / name, scripts / name)
    (tmp_path / ".gitignore").write_text("/.privacy-patterns\n/scripts/\n/site/\n")
    (tmp_path / ".privacy-patterns").write_text(MARKER + "\n")
    return tmp_path


def check(repo, *args, ok, error=False):
    """ok: passes. Otherwise it must fail with findings, or (error=True) refuse to run: a missing tool
    or bad configuration must never pass for a finding (CI once lacked ripgrep and many did)."""
    result = subprocess.run(["scripts/privacy_check.sh", *args], cwd=repo, capture_output=True, text=True)
    assert (result.returncode == 0) == ok, result
    output = result.stdout + result.stderr
    if not ok:
        assert ("privacy check FAILED (" in output) == error, output
    return output


def test_hidden_files_staged_blobs_and_deleted_history(repo):
    path = repo / ".hidden"
    path.write_text("unrelated text\n" + MARKER)
    output = check(repo, ok=False)
    assert ".hidden:2" in output and MARKER not in output and "unrelated text" not in output
    git(repo, "add", ".")
    path.write_text("clean on disk")
    assert "index/.hidden:2" in check(repo, ok=False)
    git(repo, "commit", "-qm", "first")
    path.unlink()
    git(repo, "add", "-u")
    git(repo, "commit", "-qm", "remove")
    check(repo, ok=True)
    assert ".hidden:2" in check(repo, "HEAD", ok=False)


@pytest.mark.parametrize("name,value", [
    (MARKER + ".txt", "clean"), ("link", MARKER), ("data/item", "test"), ("sub/old-recordings.txt", "test"),
    ("notes/.env", "test"), ("audio/clip.mp3", "test"), ("clip.CAF", "test"),
    ("secret", "AZURE_SPEECH_KEY" + "=" + "1" * 16), ("secret", 'password: "' + "a1b2" * 8 + '"'),
    ("mail", "tester@" + "inbox.invalid"), ("mail", PUBLIC + ".invalid"),
])
def test_publish_paths_link_targets_and_secrets(repo, name, value):
    path = repo / name
    path.parent.mkdir(exist_ok=True)
    if name == "link":
        path.symlink_to(value)
    else:
        path.write_text(value)
    output = check(repo, ok=False)
    assert value not in output
    git(repo, "add", ".")
    git(repo, "commit", "-qm", "fixture")
    check(repo, "HEAD", ok=False)


def test_public_email_exceptions_and_invalid_patterns(repo):
    (repo / "contacts").write_text("\n".join([PUBLIC, "a@example.org", "c@example.com",
                                             "b@example.net", "name@project.example",
                                             "Co-Authored-By: Claude <noreply@anthropic.com>"]))
    check(repo, ok=True)
    # Built at run time: written out, these addresses would trip this repo's own check.
    for local, domain in (("someone", "anthropic.com"), ("xnoreply", "anthropic.com"),
                          ("noreply", "anthropic.com.evil.net"), ("noreply", "anthropic.company"),
                          ("parent!noreply", "anthropic.com"), ("jos\u00e9noreply", "anthropic.com"),
                          ("<noreply", "anthropic.com.\u516c\u53f8.cn>"), ("<NoReply", "anthropic.com>"),
                          ("'noreply", "anthropic.com'"), ("noreply", "anthropic.com")):
        (repo / "near").write_text(local + "@" + domain)
        check(repo, ok=False)
    (repo / "near").unlink()
    for invalid in ("", "# comment\n  \n", "[bad regex"):
        (repo / ".privacy-patterns").write_text(invalid)
        output = check(repo, ok=False, error=True)
        assert "bad regex" not in output


@pytest.mark.parametrize("message,env", [
    (MARKER, {}), ("message", {"GIT_AUTHOR_NAME": MARKER}), ("message", {"GIT_COMMITTER_NAME": MARKER}),
    ("message", {"GIT_AUTHOR_EMAIL": "person@example.com"}), ("message", {"GIT_COMMITTER_EMAIL": "person@example.org"}),
])
def test_history_checks_commit_metadata(repo, message, env):
    git(repo, "add", ".")
    git(repo, "commit", "-qm", message, **env)
    git(repo, "commit", "--allow-empty", "-qm", "clean tip")
    output = check(repo, "HEAD", ok=False)
    assert MARKER not in output and "person@" not in output


PNG = b"\x89PNG\r\n\x1a\n" + bytes(16)
JPEG = b"\xff\xd8\xff\xe0" + bytes(16)
HEIC = (24).to_bytes(4, "big") + b"ftypheic" + bytes(4) + b"mif1heic"


@pytest.mark.parametrize("name,data", [
    ("photos/IMG_1234.HEIC", b"not even an image"), ("app/content/beach.JPG", JPEG), ("notes/scan.webp", b"x"),
    ("app/icons/extra.png", PNG),          # only the app's three icons are allowed
    ("icons/icon-192.png", PNG),            # ... and only where the repo keeps them
    ("renamed.txt", JPEG), ("export", HEIC), ("anim", b"GIF89a" + bytes(8)),
    ("riff", b"RIFF" + bytes(4) + b"WEBPVP8 "), ("raw", b"II*\x00" + bytes(8)),
    ("DCIM/IMG_0001.CR3", b"x"), ("export.jp2", b"x"),
    ("renamed-cr3", (24).to_bytes(4, "big") + b"ftypcrx " + bytes(4) + b"crx isom"),
    ("renamed-jp2", b"\x00\x00\x00\x0cjP  \r\n\x87\n" + bytes(8)),
])
def test_photos_are_never_committed(repo, name, data):
    """The puzzles use family photos (kept on the iPad only): a picture file anywhere is refused, by
    name or by its first bytes."""
    path = repo / name
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    check(repo, ok=False)
    git(repo, "add", ".")
    git(repo, "commit", "-qm", "fixture")
    check(repo, "HEAD", ok=False)


def test_the_app_icons_are_the_only_pictures_allowed(repo):
    icons = repo / "app" / "icons"
    icons.mkdir(parents=True)
    for name in ("apple-touch-icon.png", "icon-192.png", "icon-512.png"):
        shutil.copyfile(SCRIPTS.parent / "app" / "icons" / name, icons / name)
    (repo / "notes.txt").write_text("BM: plain notes that start the way a bitmap does\n")
    check(repo, ok=True)
    git(repo, "add", ".")
    git(repo, "commit", "-qm", "icons")
    site = repo / "site"
    (site / "icons").mkdir(parents=True)
    shutil.copyfile(icons / "icon-192.png", site / "icons" / "icon-192.png")
    check(repo, "HEAD", "site", ok=True)
    (site / "icons" / "photo.png").write_bytes(PNG)
    check(repo, "HEAD", "site", ok=False)
    (site / "icons" / "photo.png").unlink()
    (site / "js").mkdir()
    (site / "js" / "app.js").write_bytes(JPEG)       # a photo saved under a code name
    check(repo, "HEAD", "site", ok=False)
    (site / "js" / "app.js").unlink()
    (site / "icons" / "icon-192.png").write_bytes(PNG)   # a photo saved over an icon
    check(repo, "HEAD", "site", ok=False)
    (icons / "icon-512.png").write_bytes(PNG)
    check(repo, ok=False)


def test_approved_audio_uses_manifest_from_each_snapshot(repo):
    pack = repo / "voices" / "test"
    pack.mkdir(parents=True)
    path = pack / "word.en.m4a"
    _m4a(path)                     # a real clip: approved audio has its tags read
    approved = pack / "approved.json"
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    approved.write_text(json.dumps({"word.en": digest}))
    source = pack / "source.json"
    source.write_text(json.dumps({"word.en": {"tier": "F0", "sha256": digest}}))
    check(repo, ok=False)          # approved but made on the free tier: never publishable
    source.write_text(json.dumps({"word.en": {"tier": "S0", "sha256": digest}}))
    git(repo, "add", ".")
    git(repo, "commit", "-qm", "approved")
    site = repo / "site"
    (site / "audio/test").mkdir(parents=True)
    shipped = site / "audio/test" / path.name
    shutil.copyfile(path, shipped)
    check(repo, "HEAD", "site", ok=True)
    approved.write_text("{}")
    check(repo, ok=False)
    check(repo, "HEAD", "site", ok=True)
    shipped.write_bytes(b"changed")
    check(repo, "HEAD", "site", ok=False)
    git(repo, "add", ".")
    git(repo, "commit", "-qm", "withdrawn")
    check(repo, "HEAD", ok=False)



def _m4a(path, *metadata):
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=440:duration=0.2",
                    *metadata, "-c:a", "aac", str(path)], check=True)


def _with_free_box(path, payload: bytes):
    """Bytes inside the file that are no metadata tag, as a chance match in the audio would be."""
    path.write_bytes(path.read_bytes() + (8 + len(payload)).to_bytes(4, "big") + b"free" + payload)


def _approve(pack, path):
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    clip = path.name.removesuffix(".m4a")
    (pack / "source.json").write_text(json.dumps({clip: {"tier": "S0", "sha256": digest}}))
    (pack / "approved.json").write_text(json.dumps({clip: digest}))


def test_approved_audio_scans_its_tags_not_its_raw_bytes(repo):
    pack = repo / "voices" / "test"
    pack.mkdir(parents=True)
    path = pack / "word.en.m4a"
    _m4a(path)
    _with_free_box(path, b"\n" + MARKER.encode())
    data = path.read_bytes()
    line = data[:data.index(MARKER.encode())].count(b"\n") + 1
    assert line > 1
    out = check(repo, ok=False)                       # unapproved: fails as audio AND as a pattern match
    assert "word.en.m4a:1" in out and f"word.en.m4a:{line}" in out
    _approve(pack, path)
    check(repo, ok=True)                              # approved: the raw bytes aren't text-scanned
    _m4a(path, "-metadata", f"comment={MARKER}")
    _approve(pack, path)
    check(repo, ok=False)                             # ...but its tags are


def test_history_scans_text_whose_bytes_also_appear_as_an_approved_clip(repo):
    pack = repo / "voices" / "test"
    pack.mkdir(parents=True)
    path = pack / "word.en.m4a"
    _m4a(path)
    _with_free_box(path, b"\n" + MARKER.encode())
    notes = repo / "notes.txt"
    notes.write_bytes(path.read_bytes())
    path.unlink()
    git(repo, "add", ".")
    git(repo, "commit", "-qm", "notes")
    notes.rename(path)
    _approve(pack, path)
    git(repo, "add", "-A")
    git(repo, "commit", "-qm", "clip")
    check(repo, ok=True)                              # the worktree holds only the approved clip
    check(repo, "HEAD", ok=False)                     # history still has the same bytes as text


def test_approved_audio_tags_are_scanned_decoded(repo):
    pack = repo / "voices" / "test"
    pack.mkdir(parents=True)
    path = pack / "word.en.m4a"
    _m4a(path, "-metadata", 'comment=password="' + "a1" * 16 + '"')
    _approve(pack, path)
    check(repo, ok=False)


def test_an_approved_m4a_with_a_subtitle_stream_is_not_audio(repo, tmp_path):
    pack = repo / "voices" / "test"
    pack.mkdir(parents=True)
    subs = tmp_path / "subs.srt"
    subs.write_text(f"1\n00:00:00,000 --> 00:00:00,200\n{MARKER}\n")
    path = pack / "word.en.m4a"
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=440:duration=0.2",
                    "-i", str(subs), "-c:a", "aac", "-c:s", "mov_text", "-f", "mp4", str(path)], check=True)
    _approve(pack, path)
    out = check(repo, ok=False)
    assert "word.en.m4a:1" in out


def test_history_validates_a_clip_whose_bytes_were_scanned_as_text(repo):
    pack = repo / "voices" / "test"
    pack.mkdir(parents=True)
    path = pack / "word.en.m4a"
    path.write_bytes(b"plain words, no audio\n")
    _approve(pack, path)
    git(repo, "add", ".")
    git(repo, "commit", "-qm", "not a clip")
    path.rename(repo / "notes.txt")
    git(repo, "add", "-A")
    git(repo, "commit", "-qm", "now text")
    check(repo, ok=True)
    check(repo, "HEAD", ok=False)
