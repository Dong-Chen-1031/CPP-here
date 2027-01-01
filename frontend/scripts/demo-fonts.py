# /// script
# requires-python = ">=3.10"
# dependencies = ["fonttools[woff]"]
# ///
"""Subsets the Chinese fonts that the home page's demos are replayed with.

Run it after scripts/record-demo.mjs (needs fonts-noto-cjk):

    uv run scripts/demo-fonts.py
"""

import json
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTCollection, TTFont

DEMO = Path(__file__).parent.parent / "src/assets/demo"
SYSTEM = Path("/usr/share/fonts")


def characters(value) -> set[str]:
    if isinstance(value, str):
        return set(value)
    if isinstance(value, dict):
        value = list(value.values())
    if isinstance(value, list):
        return set().union(*map(characters, value))
    return set()


def make(font: TTFont, text: set[str], name: str) -> None:
    options = subset.Options()
    options.flavor = "woff2"
    options.hinting = False
    options.layout_features = []
    # The license wants the notice kept, but not the name.
    options.name_IDs = [0, 13, 14]
    subsetter = subset.Subsetter(options)
    subsetter.populate(text="".join(text))
    subsetter.subset(font)
    file = DEMO / "fonts" / f"{name}.woff2"
    file.parent.mkdir(exist_ok=True)
    subset.save_font(font, str(file), options)
    print(file.name, len(font.getBestCmap()), "characters,", file.stat().st_size, "bytes")


def main() -> None:
    used = set().union(
        *(characters(json.loads(file.read_text())) for file in DEMO.glob("*/*.json"))
    )
    chinese = {char for char in used if char >= "\u2e80"}
    for weight in ("Regular", "Bold"):
        collection = TTCollection(SYSTEM / f"opentype/noto/NotoSansCJK-{weight}.ttc")
        font = next(
            font
            for font in collection
            if font["name"].getDebugName(1) == "Noto Sans CJK TC"
        )
        make(font, chinese, f"chinese-{weight.lower()}")


main()
