"""
Machine-translates the product's English text into other languages, offline, with Argos Translate (open source, MIT; its language models are open licences from the OPUS project).

    pip install argostranslate
    npx tsx scripts/i18n-build.ts                     # first: writes backend/gateway/i18n/en.json
    python scripts/i18n-translate.py es fr de pt      # then: one or more language codes (see LANGUAGES below)
    python scripts/i18n-translate.py --list           # which languages the engine can do

For each language it writes backend/gateway/i18n/<code>.json. It never overwrites a translation that is already there (a hand translation, or one reviewed and uploaded in the Super Admin
portal), it can be stopped and run again (it saves as it goes), and it keeps every {placeholder} exactly: a translation that loses or changes one is left out, so that text shows in English
instead of showing something broken. The result is marked machine translated; have a native speaker read it, and upload corrections under Platform settings > Languages.
Languages the engine does not have (for example Swahili) are added from a file in that same screen.
"""
import json
import re
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DIR = ROOT / "backend" / "gateway" / "i18n"
# our language code -> Argos code (they differ for Traditional Chinese)
LANGUAGES = {
    "ar": "ar", "az": "az", "bg": "bg", "ca": "ca", "cs": "cs", "da": "da", "de": "de", "el": "el", "es": "es", "et": "et", "fa": "fa", "fi": "fi", "fr": "fr", "ga": "ga",
    "he": "he", "hi": "hi", "hu": "hu", "id": "id", "it": "it", "ja": "ja", "ko": "ko", "lt": "lt", "lv": "lv", "ms": "ms", "nb": "nb", "nl": "nl", "pl": "pl", "pt": "pt",
    "ro": "ro", "ru": "ru", "sk": "sk", "sl": "sl", "sq": "sq", "sv": "sv", "th": "th", "tl": "tl", "tr": "tr", "uk": "uk", "ur": "ur", "zh": "zh", "zt": "zt", "eo": "eo",
}
HOLE = re.compile(r"\{(\w+)\}")
PLURAL = re.compile(r"_(zero|one|two|few|many|other)$")


def holes(text: str) -> list[str]:
    return sorted(HOLE.findall(text))


def protect(text: str, style: int) -> tuple[str, list[str]]:
    """Swap each {name} for a marker the engine leaves alone."""
    names: list[str] = []

    def swap(m: re.Match) -> str:
        names.append(m.group(0))
        i = len(names) - 1
        return f"[{i}]" if style == 0 else f"<x{i}/>"

    return HOLE.sub(swap, text), names


def restore(text: str, names: list[str], style: int) -> str | None:
    out = text
    for i, original in enumerate(names):
        pat = re.compile(r"\[\s*%d\s*\]" % i if style == 0 else r"<\s*x%d\s*/\s*>" % i)
        if len(pat.findall(out)) != 1:
            return None
        out = pat.sub(lambda _m, o=original: o, out)
    return out


def translate_around(translator, text: str) -> str | None:
    """Last resort for a text whose {placeholders} the engine mangles: translate the words between the placeholders one piece at a time and put the placeholders back as they were.
    The word order around a placeholder is the English one, so this reads stiffer than a whole-sentence translation, but it is correct and never shows a broken placeholder."""
    pieces = re.split(r"(\{\w+\})", text)
    out = []
    for piece in pieces:
        if HOLE.fullmatch(piece) or not re.search(r"[A-Za-z]{2}", piece):
            out.append(piece)
            continue
        lead = piece[: len(piece) - len(piece.lstrip())]
        trail = piece[len(piece.rstrip()):]
        try:
            done = translator.translate(piece.strip())
        except Exception:
            return None
        if not done or not done.strip() or HOLE.search(done):
            return None
        out.append(lead + done.strip() + trail)
    back = "".join(out)
    return back if holes(back) == holes(text) else None


def worth_translating(text: str) -> bool:
    return bool(re.search(r"[A-Za-z]{2}", text)) and len(text) <= 600 and not re.match(r"^(https?://|/|#)", text)


def translate_language(code: str, english: dict[str, str]) -> None:
    import argostranslate.package as pkgs
    import argostranslate.translate as tr

    target = LANGUAGES[code]
    if not any(l.code == target for l in tr.get_installed_languages()):
        pkgs.update_package_index()
        found = next((p for p in pkgs.get_available_packages() if p.from_code == "en" and p.to_code == target), None)
        if found is None:
            print(f"{code}: the engine has no English to {target} model. Add it from a file instead.")
            return
        pkgs.install_from_path(found.download())
    translator = tr.get_translation_from_codes("en", target)

    path = DIR / f"{code}.json"
    have = json.loads(path.read_text(encoding="utf8")) if path.exists() else {"strings": {}}
    strings: dict[str, str] = have.get("strings", {})
    todo = [k for k, v in english.items() if k not in strings and not PLURAL.search(k) and worth_translating(v)]
    cache: dict[str, str | None] = {}
    done = skipped = 0
    started = time.time()
    for n, key in enumerate(todo, 1):
        text = english[key]
        if text not in cache:
            result = None
            for style in (0, 1):
                marked, names = protect(text, style)
                try:
                    out = translator.translate(marked)
                except Exception:
                    break
                back = restore(out, names, style) if names else out
                if back and holes(back) == holes(text) and back.strip():
                    result = back
                    break
            if result is None and holes(text):
                result = translate_around(translator, text)
            cache[text] = result
        if cache[text] is None:
            skipped += 1
        else:
            strings[key] = cache[text]
            done += 1
        if n % 250 == 0 or n == len(todo):
            meta = {**have.get("_meta", {}), "machine": True, "engine": "argos-translate", "generated": time.strftime("%Y-%m-%d")}
            path.write_text(json.dumps({"_meta": meta, "strings": strings}, ensure_ascii=False, indent=1) + "\n", encoding="utf8")
            rate = n / max(1, time.time() - started)
            print(f"{code}: {n}/{len(todo)} ({done} translated, {skipped} left in English) {rate:.1f}/s")


def main() -> None:
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    if "--list" in sys.argv:
        print(" ".join(sorted(LANGUAGES)))
        return
    english = json.loads((DIR / "en.json").read_text(encoding="utf8"))["strings"]
    bad = [a for a in args if a not in LANGUAGES]
    if bad or not args:
        sys.exit(f"Give language codes from: {' '.join(sorted(LANGUAGES))}" + (f" (not known: {' '.join(bad)})" if bad else ""))
    for code in args:
        translate_language(code, english)


if __name__ == "__main__":
    main()
