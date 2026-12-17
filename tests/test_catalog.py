import hashlib
import json
import re
import string
import subprocess
from pathlib import Path
from urllib.parse import quote

import pytest

ROOT = Path(__file__).resolve().parents[1]
CONTENT = ROOT / "app/content"
CATALOG = CONTENT / "catalog.json"
LATIN = CONTENT / "glyphs/latin.json"
ID = re.compile(r"[a-z0-9][a-z0-9._-]{0,63}")
SHAPES = "vline hline diagonal circle cross zigzag wave square triangle heart star balloon ice-cream".split()
HANZI = "一二三四五六七八九十人口大小山水火日月木手目魚鳥馬牛羊耳雨上下"
# The counting picture and its nouns, in order from 1 to 40.
COUNTED = [
    ("🍎", "apple", "顆蘋果"), ("🐟", "fish", "條魚"), ("🦆", "ducks", "隻鴨子"), ("🍐", "pears", "顆梨子"),
    ("🐢", "turtles", "隻烏龜"), ("🥕", "carrots", "根紅蘿蔔"), ("🍋", "lemons", "顆檸檬"),
    ("🐰", "rabbits", "隻兔子"), ("🍊", "oranges", "顆橘子"), ("🍌", "bananas", "根香蕉"),
    ("🐞", "ladybugs", "隻瓢蟲"), ("🌸", "flowers", "朵花"), ("🐸", "frogs", "隻青蛙"),
    ("🍪", "cookies", "片餅乾"), ("🐝", "bees", "隻蜜蜂"), ("🥚", "eggs", "顆蛋"),
    ("🐧", "penguins", "隻企鵝"), ("⭐", "stars", "顆星星"), ("🦋", "butterflies", "隻蝴蝶"), ("🐤", "chicks", "隻小雞"),
    ("🚗", "cars", "輛汽車"), ("🐌", "snails", "隻蝸牛"), ("🍍", "pineapples", "顆鳳梨"), ("🐷", "pigs", "隻豬"),
    ("🌳", "trees", "棵樹"), ("🦀", "crabs", "隻螃蟹"), ("⚽", "balls", "顆球"), ("🐱", "cats", "隻貓"),
    ("🍩", "donuts", "個甜甜圈"), ("🐙", "octopuses", "隻章魚"), ("🚌", "buses", "輛公車"), ("🐶", "dogs", "隻狗"),
    ("🍅", "tomatoes", "顆番茄"), ("⛵", "boats", "艘船"), ("🐭", "mice", "隻老鼠"), ("🌻", "sunflowers", "朵向日葵"),
    ("🦉", "owls", "隻貓頭鷹"), ("🍓", "strawberries", "顆草莓"), ("🦒", "giraffes", "隻長頸鹿"), ("🍁", "leaves", "片葉子"),
]
EN = ("zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen "
      "sixteen seventeen eighteen nineteen").split()
EN += [tens + (f"-{one}" if one != "zero" else "") for tens in ("twenty", "thirty") for one in EN[:10]] + ["forty"]
ZH = list("零一二三四五六七八九十") + ["十" + c for c in "一二三四五六七八九"]
ZH += [tens + "十" + (c if c != "零" else "") for tens in "二三" for c in ZH[:10]] + ["四十"]
assert len(COUNTED) == 40 and len(EN) == len(ZH) == 41 and (EN[24], ZH[24], ZH[30]) == ("twenty-four", "二十四", "三十")


# 中文 matching (app/js/match.js): a character's question, the question in a toddler's own word, and that word.
MATCH_ROLES = {"ask", "askword", "gloss"}
MATCHED = "一二三人口山水火日月木雨羊魚鳥"
EVERYDAY = {"木": "樹", "日": "太陽", "月": "月亮", "口": "嘴巴"}


def quantity(n):
    return "兩" if n == 2 else ZH[n]


def activity_phrases():
    phrases = {"pond.more": ("One more.", "多一隻。"), "pond.fewer": ("One fewer.", "少一隻。")}
    for n in range(13):
        fruit = f"{EN[n]} strawberries" if n > 1 else ("one strawberry" if n else "no strawberries")
        if 1 <= n <= 10:
            phrases[f"bowl.ask.{n}"] = f"Can you give Bear {fruit}?", f"可以給小熊{quantity(n)}顆草莓嗎？"
        phrases[f"bowl.has.{n}"] = f"Bear has {fruit}.", f"小熊有{quantity(n)}顆草莓。" if n else "小熊沒有草莓。"
        if n <= 10 and n != 3:
            ducks = f"{EN[n]} ducks" if n > 1 else ("one duck" if n else "no ducks")
            phrases[f"ducks.{n}"] = ducks, f"{quantity(n)}隻鴨子" if n else "沒有鴨子"
        if 2 <= n <= 6:
            phrases[f"more.is.{n}"] = f"{EN[n].capitalize()} is more.", f"{quantity(n)}個比較多。"
    phrases["more.ask"] = "Which one has more?", "哪一排比較多？"
    # Bus stop: route numbers said digit by digit, as Taipei says them (二六二), and in English to match
    # ("two six two"); the trunk lines by name.
    routes = {r: (" ".join(EN[int(d)] for d in r), "".join(ZH[int(d)] for d in r))
              for r in "262 299 204 212 605 254 630 688 707 905 913 668 279 282 288 306 307 652 675".split()}
    trunks = {"zhongxiao": ("Zhongxiao", "忠孝幹線"), "dunhua": ("Dunhua", "敦化幹線")}
    for r, (en, zh) in {**routes, **trunks}.items():
        trunk = r in trunks
        phrases[f"bus.num.{r}"] = f"{en}." if trunk else f"{en.capitalize()}.", f"{zh}。"
        if r in ("262", "299", "204", "254", "630", "668", "zhongxiao"):
            phrases[f"bus.ask.{r}"] = (f"Wait for the {en} bus, then wave!" if trunk else f"Wait for bus {en}, then wave!",
                                       f"我們等{zh}，來了就招手！" if trunk else f"我們等{zh}公車，來了就招手！")
            phrases[f"bus.here.{r}"] = f"The {en} bus is here!" if trunk else f"Bus {en} is here!", f"{zh}來了！"
    # The 262's short-turn run (區間車, asked for on 2026-12-17), a bus to wait for: "shuttle" in English.
    en, zh = "two six two shuttle", "二六二區間車"
    phrases["bus.num.262-shuttle"] = f"{en.capitalize()}.", f"{zh}。"
    phrases["bus.ask.262-shuttle"] = f"Wait for the {en}, then wave!", f"我們等{zh}，來了就招手！"
    phrases["bus.here.262-shuttle"] = f"The {en} is here!", f"{zh}來了！"
    return phrases


@pytest.fixture
def catalog():
    return json.loads(CATALOG.read_bytes())


def test_catalog_ids_and_recordings(catalog):
    clips = catalog["clips"]
    items = catalog["items"]
    assert all(ID.fullmatch(key) for key in clips)
    assert all(ID.fullmatch(item["id"]) for item in items)
    assert len({item["id"] for item in items}) == len(items)
    used = set()
    for stem, texts in activity_phrases().items():
        for lang, text in zip(("en", "zh"), texts, strict=True):
            key = f"{stem}.{lang}"
            assert clips[key]["text"] == text
            used.add(key)
    for item in items:
        roles = [*item["clips"].items(), *item.get("count_clips", {}).items(), *item.get("teen_clips", {}).items(),
                 *(("word", w["clip"]) for w in item.get("words", [])),
                 *(("en", item["phonics"][k]) for k in ("sound", "prompt") if "phonics" in item)]
        for role, key in roles:
            assert key in clips, (item["id"], key)
            assert clips[key]["lang"] == ("en" if role == "word" else "zh" if role in MATCH_ROLES else role)
            used.add(key)
    assert used == clips.keys()
    for key, clip in clips.items():
        lang, text, prompt = clip["lang"], clip["text"], clip["prompt"]
        assert text and key.endswith("." + lang)
        # Letter sounds and quiz questions carry the sound in IPA, for the voice generator.
        phonic = key.startswith(("sound.", "quiz."))
        assert set(clip) == {"lang", "text", "prompt"} | ({"ipa"} if phonic else set()) | (
            {"at"} if key.startswith("quiz.") else set()), key
        if phonic:
            assert lang == "en" and f"/{clip['ipa']}/" in prompt, key
        elif lang == "en":
            assert prompt == ("Say the letter: " if key.startswith("letter.") else "Say: ") + text
        else:
            assert lang == "zh" and re.fullmatch(r"請說：" + re.escape(text) + r"（[^（）]+）", prompt)


def test_pilot_recording_compatibility(catalog):
    items = {item["id"]: item for item in catalog["items"]}
    for item_id, glyph, lang, key, text in (
        ("shape.vline", "latin:vline", "en", "shape.line.en", "line"),
        ("shape.vline", "latin:vline", "zh", "shape.line.zh", "線"),
        ("letter.b", "latin:B", "en", "letter.b.en", "B"),
        ("char.yu2", "hanzi:魚", "zh", "char.yu2.zh", "魚"),
    ):
        assert items[item_id]["glyph"] == glyph
        assert items[item_id]["clips"][lang] == key
        assert catalog["clips"][key]["text"] == text


def test_v1_sequence_and_glyph_references(catalog):
    expected = [("shape", "latin:" + name) for name in SHAPES]
    expected += [("number", f"latin:{n}") for n in range(41)]
    expected += [("letter", "latin:" + letter) for letter in string.ascii_uppercase]
    expected += [("hanzi", "hanzi:" + char) for char in HANZI]
    assert [(item["kind"], item["glyph"]) for item in catalog["items"]] == expected
    glyphs = json.loads(LATIN.read_bytes())["glyphs"]
    for kind, glyph in expected:
        if kind != "hanzi":
            assert glyph.removeprefix("latin:") in glyphs
    for item in catalog["items"]:
        if item["kind"] == "letter":
            assert item["lower"] == item["glyph"].lower()
            assert item["lower"].removeprefix("latin:") in glyphs


def test_counting_and_picture_words(catalog):
    for item in catalog["items"]:
        kind, glyph = item["kind"], item["glyph"].split(":")[1]
        if kind == "number":
            n = int(glyph)
            assert item["id"] == f"num.{n}"
            assert [catalog["clips"][f"num.{n}.{lang}"]["text"] for lang in ("en", "zh")] == [EN[n], ZH[n]]
            if n > 10:
                # The full frames and the last one: 14 is "ten and four more", 24 "twenty and four more",
                # 30 "twenty and ten more" (as 20 is "ten and ten more").
                measure = COUNTED[n - 1][2][0]
                tens = 10 * ((n - 1) // 10)
                assert item["teen_clips"] == {lang: f"teen.{n}.{lang}" for lang in ("en", "zh")}
                assert catalog["clips"][f"teen.{n}.en"]["text"] == f"{EN[tens]} and {EN[n - tens]} more"
                assert catalog["clips"][f"teen.{n}.zh"]["text"] == f"{ZH[tens]}{measure}，再加{quantity(n - tens)}{measure}"
            else:
                assert "teen_clips" not in item
            if glyph == "0":
                assert item.get("count_emoji") is None and "count_clips" not in item
            else:
                emoji, en_noun, zh_noun = COUNTED[n - 1]
                assert item["count_emoji"] == emoji
                # After the last object it says what was counted: "five turtles", 五隻烏龜.
                assert item["count_clips"] == {lang: f"count.{glyph}.{lang}" for lang in ("en", "zh")}
                en = catalog["clips"][f"count.{glyph}.en"]["text"]
                zh = catalog["clips"][f"count.{glyph}.zh"]["text"]
                assert en == catalog["clips"][f"num.{glyph}.en"]["text"] + " " + en_noun
                assert zh == ("兩" if glyph == "2" else catalog["clips"][f"num.{glyph}.zh"]["text"]) + zh_noun
            assert item["clips"] == {lang: f"num.{glyph}.{lang}" for lang in ("en", "zh")}
        if kind == "letter":
            assert item["emoji"]
            word = item["word"]
            assert item["clips"] == {"en": f"letter.{glyph.lower()}.en", "word": f"word.{word.replace(' ', '-')}.en"}
            assert catalog["clips"][item["clips"]["word"]]["text"] == word
            if glyph == "X":
                assert (word, item["emoji"], item["word_note"]) == ("box", "📦", "ends with x")
            else:
                assert word.startswith(glyph.lower())
        if kind == "hanzi":
            assert type(item["strokes"]) is int and item["strokes"] > 0
            assert item["trace"] is True   # all 31; 魚 鳥 馬 雨 (8 to 11 strokes) were look-and-listen until 2026-11-23
            if glyph in HANZI[:10]:
                assert item["clips"]["zh"] == f"num.{HANZI.index(glyph) + 1}.zh"
            if glyph in HANZI[:10] + "上下":
                assert item["emoji"] is None
            else:
                assert item["emoji"]
        else:
            assert item["trace"] is True


# Broad US IPA: affricates and diphthongs are one phoneme; /kw/ and /ks/ are two.
PHONE = re.compile(r"dʒ|tʃ|aɪ|aʊ|eɪ|oʊ|ɔɪ|[ɑæʌɔəɛɚɝɪiʊubdfɡhjklmnpɹsʃtθðvwzʒŋ]")


def test_letter_words_and_phonics(catalog):
    """4–5 picture words per letter (Z has 3 a toddler can name from a picture), the card's first
    word unchanged, no picture used twice or with another meaning, and every quiz word really starts
    (X: ends) with its letter's sound, so a question has exactly one right picture (app/js/quiz.js)."""
    clips = catalog["clips"]
    # A 中文 card's picture may appear only with the same meaning (👂 ear is 耳; 🐘 is 大, "big").
    hanzi_emoji = {i["emoji"]: i["label"]["en"] for i in catalog["items"] if i["kind"] == "hanzi" and i.get("emoji")}
    # A word without an emoji has a drawing instead (app/js/art.js: igloo, quilt, zipper).
    art = set(re.search(r"export const ART = \{([^}]*)\}", (ROOT / "app/js/art.js").read_text()).group(1).replace(" ", "").split(","))
    seen = set()
    for item in catalog["items"]:
        if item["kind"] != "letter":
            assert "words" not in item and "phonics" not in item
            continue
        letter, words, ph = item["text"], item["words"], item["phonics"]
        assert (3 if letter == "Z" else 4) <= len(words) <= 5, letter
        first = words[0]
        assert (first["word"], first["emoji"], first["clip"]) == (item["word"], item["emoji"], item["clips"]["word"])
        phones = PHONE.findall(ph["ipa"])
        assert "".join(phones) == ph["ipa"] and (ph["first"], ph["last"]) == (phones[0], phones[-1])
        assert ph["at"] == ("end" if letter == "X" else "start")
        assert (ph["sound"], ph["prompt"]) == (f"sound.{letter.lower()}.en", f"quiz.{letter.lower()}.en")
        assert clips[ph["sound"]]["ipa"] == clips[ph["prompt"]]["ipa"] == ph["ipa"]
        assert clips[ph["prompt"]]["at"] == ph["at"]
        for w in words:
            picture = "art" if "art" in w else "emoji"
            assert set(w) - {"also"} == {"word", picture, "clip", "ipa", "first", "last", "quiz"}, w
            assert picture == "emoji" or w["art"] in art, w
            for name in w.get("also", []):   # other names a child gives the picture (🐰 bunny)
                alt = PHONE.findall(name["ipa"])
                assert set(name) == {"word", "ipa", "first", "last"} and (name["first"], name["last"]) == (alt[0], alt[-1])
            assert clips[w["clip"]]["lang"] == "en" and clips[w["clip"]]["text"].lower() == w["word"].lower()
            key = w.get("emoji") or f"art:{w['art']}"
            assert key not in seen and hanzi_emoji.get(key, w["word"]) == w["word"], key
            seen.add(key)
            sound = PHONE.findall(w["ipa"])
            assert (w["first"], w["last"]) == (sound[0], sound[-1]), w["word"]
            if w["quiz"]:
                said = "".join(sound)
                assert said.endswith(ph["ipa"]) if ph["at"] == "end" else said.startswith(ph["ipa"]), w["word"]


def test_latin_paths():
    # Use the same parser and curve sampler as the canvas. Reject unsupported
    # tokens separately because the app tokenizer silently skips unknown letters.
    script = """
        import assert from 'node:assert/strict';
        import fs from 'node:fs';
        import {samplePath, polylineLength, isDotPath} from './app/js/trace/path.js';
        const {box, glyphs} = JSON.parse(fs.readFileSync(process.argv[1]));
        assert.equal(box, 100);
        for (const [name, glyph] of Object.entries(glyphs)) {
          assert.ok(glyph.strokes.length, name);
          if (name === 'i' || name === 'j') assert.equal(glyph.strokes.length, 2, name);
          for (const [i, d] of glyph.strokes.entries()) {
            const label = name + ': ' + d;
            assert.match(d, /^M[MLHVCQZ0-9., +\\s-]+$/, label);
            assert.equal(d.match(/M/g).length, 1, label);
            const pts = samplePath(d, 0.1);
            assert.ok(pts.every(p => p.every(n => n >= 0 && n <= box)), label);
            if ((name === 'i' || name === 'j') && i === 1) assert.ok(isDotPath(d), label);
            else assert.ok(polylineLength(pts) >= 12, label);
          }
        }
    """
    subprocess.run(["node", "--input-type=module", "-e", script, str(LATIN)], cwd=ROOT, check=True)


def test_vendored_hanzi(catalog):
    directory = CONTENT / "glyphs/hanzi"
    if not directory.exists() or not any(directory.iterdir()):
        pytest.skip("Hanzi directory is empty. Claude runs uv run scripts/vendor_hanzi.py to populate it.")
    for item in catalog["items"]:
        if item["kind"] == "hanzi":
            char = item["glyph"].removeprefix("hanzi:")
            path = directory / f"{ord(char):x}.json"
            assert path.is_file(), f"Missing {char} at {path.name}"
            data = json.loads(path.read_bytes())
            assert next(iter(data)) == "notice" and data["notice"].startswith("Modified ")
            assert data["char"] == char
            assert len(data["strokes"]) == len(data["medians"]) == item["strokes"]
    # Arphic Public License: the licence travels unaltered, beside our notice of the changes.
    assert hashlib.sha256((directory / "ARPHICPL.TXT").read_bytes()).hexdigest() == (
        "5590533436c70f10f2f524ee61456238c290175c6662fbe1c700b5f038a6d328")
    assert "## Changes" in (directory / "NOTICE.md").read_text()
    assert not (directory / "LICENSE.md").exists()
    assert "Taiwan's stroke order" in json.loads((directory / "99ac.json").read_bytes())["notice"]


def test_vendor_round_trip_and_failures(tmp_path, monkeypatch):
    monkeypatch.syspath_prepend(str(ROOT / "scripts"))
    import vendor_hanzi as vendor

    catalog_path = tmp_path / "catalog.json"
    chars = {"一": 1, "二": 2, "山": 3}
    catalog_path.write_text(json.dumps({"items": [
        {"glyph": "hanzi:" + char, "strokes": count} for char, count in chars.items()
    ]}))
    output = tmp_path / "out"
    source = tmp_path / "source"
    source.mkdir()
    (source / "ARPHICPL.TXT").write_bytes((CONTENT / "glyphs/hanzi/ARPHICPL.TXT").read_bytes())
    for char, count in chars.items():
        raw = {"strokes": ["M1 3 Q2 4 5 6 Z"] * count, "medians": [[[1, 3], [5, 6]]] * count}
        (source / (char + ".json")).write_text(json.dumps(raw))

    # Stand in for jsDelivr and check that actual urllib requests use encoded filenames.
    urls = {vendor.BASE + quote(path.name): path for path in source.iterdir()}
    monkeypatch.setattr(vendor, "urlopen", lambda url, timeout: urls[url].open("rb"))
    vendor.vendor(catalog_path, output, False)
    mtimes = {p: p.stat().st_mtime_ns for p in output.iterdir()}
    vendor.vendor(catalog_path, output, False)
    assert mtimes == {p: p.stat().st_mtime_ns for p in output.iterdir()}
    for char in chars:
        raw = json.loads((source / (char + ".json")).read_bytes())
        assert json.loads((output / f"{ord(char):x}.json").read_bytes()) == {
            "notice": vendor.notice_for(char), "char": char, "source": "hanzi-writer-data@2.0.1",
            "box": 1024, "y_flip": 900, **raw,
        }
    assert (output / "ARPHICPL.TXT").read_bytes() == (source / "ARPHICPL.TXT").read_bytes()

    (source / "一.json").unlink()
    bad = json.loads((source / "山.json").read_bytes())
    bad["strokes"].pop()
    (source / "山.json").write_text(json.dumps(bad))
    with pytest.raises(SystemExit) as failed:
        vendor.vendor(catalog_path, output, False)
    assert "一 (4e00.json)" in str(failed.value)
    assert "山 (5c71.json): 2 strokes, catalog expects 3" in str(failed.value)

    (source / "ARPHICPL.TXT").unlink()
    fresh = tmp_path / "fresh"
    with pytest.raises(SystemExit) as failed:
        vendor.vendor(catalog_path, fresh, False)
    assert all(name in str(failed.value) for name in ("ARPHICPL.TXT", "一 (4e00.json)", "山 (5c71.json)"))
    assert not list(fresh.iterdir())

    def offline(*args, **kwargs):
        pytest.fail("Offline check attempted a download")

    monkeypatch.setattr(vendor, "urlopen", offline)
    vendor.vendor(catalog_path, output, True)
    (output / "ARPHICPL.TXT").write_text("ARPHIC PUBLIC LICENSE\n")
    (output / "4e00.json").unlink()
    path = output / "5c71.json"
    data = json.loads(path.read_bytes())
    data["medians"].pop()
    path.write_text(json.dumps(data))
    with pytest.raises(SystemExit) as failed:
        vendor.vendor(catalog_path, output, True)
    assert "Arphic Public License SHA-256 mismatch" in str(failed.value)
    assert "一 (4e00.json)" in str(failed.value)
    assert "山 (5c71.json): 2 medians, catalog expects 3" in str(failed.value)


def test_matching_questions_and_everyday_words(catalog):
    clips = catalog["clips"]
    hanzi = {item["text"]: item for item in catalog["items"] if item["kind"] == "hanzi"}
    assert {ch for ch, item in hanzi.items() if "ask" in item["clips"]} == set(MATCHED)
    for ch in MATCHED:
        roles = hanzi[ch]["clips"]
        assert clips[roles["ask"]]["text"] == f"哪一個是{ch}？"
        assert roles["ask"] == "match." + hanzi[ch]["id"].removeprefix("char.") + ".zh"
        word = EVERYDAY.get(ch)
        assert set(roles) == {"zh", "ask"} | ({"askword", "gloss"} if word else set())
        if word:
            assert clips[roles["gloss"]]["text"] == word
            assert clips[roles["askword"]]["text"] == f"哪一個是{word}？"
    # The mnemonic drawings (app/js/mnemonics.js) are exactly the matched characters.
    drawn = re.findall(r"^  (\S)\s*:\s*\(", (ROOT / "app/js/mnemonics.js").read_text(encoding="utf-8"), re.M)
    assert sorted(drawn) == sorted(MATCHED)
