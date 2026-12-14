# Tools

Two scripts that turn one finished character picture into a LangCore Live2D Studio character pack. They are built on top of
Misakago's [LangCore Live2D Studio](https://github.com/Misakago/langcore-live2d-studio) and its Nano Banana 3 splitter
(`scripts/nb3-batch-split/batch_split.py`), and they are licensed AGPL-3.0 like the Studio (see `LICENSE` in this folder).

**Setup:** copy this folder's contents into a Studio checkout at `scripts/on-model/`. Both scripts expect to live there: the
builder imports the Studio's `scripts/rigkit/`, and the expression script reuses `batch_split.py`'s API, cache and
registration code.

1. **Split** the picture with the Studio's own splitter (`batch_split.py`, Gemini API key in `GEMINI_API_KEY`).
2. **`make expression parts.py`** `<split folder> <source picture>`: up to three more calls for closed eyes, eyelid creases
   and starry eyes; the mouth set (`--mouth-prompt mouth_set_small_cat.txt` for small muzzles); and the complete tail
   (`--only tail`). Existing parts are never overwritten.
3. **`build a pack from an nb3 split.mjs`** `<split folder> <pack id> "<display name>"` with Node: cuts arms, ears, nose and
   mouth apart, works out every pivot, and writes `public/characters/<id>/` plus `src/characters/<id>/pack.json`. Run it
   with no arguments for every option. Lily was built with:

```
--accent "#8E5BC8" --order 16 --ears cat --ear-overfill 40 --hair-tie split --i18n i18n/lily.json
--creator vivianhaydon --creator-url https://github.com/vivianhaydon --license-id CC-BY-NC-ND-4.0
--license "Lily (莉莉) © vivianhaydon, licensed under Creative Commons Attribution-NonCommercial-NoDerivatives 4.0 International (CC BY-NC-ND 4.0, https://creativecommons.org/licenses/by-nc-nd/4.0/): share with credit, no commercial use, no changed copies."
```

`--ears cat` pins animal ears to the crown; `--ear-overfill` paints hidden ear art below each ear's base so a head turn
never opens a gap; `--hair-tie split` gives a hair tie its own head-locked layer so a ponytail swings from it.
