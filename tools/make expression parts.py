"""Make the expression and talking parts the Nano Banana 3 batch split leaves out, for one split character.

Written by Claude Code 2026-12-13 (On-Model, not Misakago's). It imports Misakago's
scripts/nb3-batch-split/batch_split.py and reuses its own functions (call_api with the request hash
cache, register_layers, crop_square, place, split_lr, robust_bbox, read_layer, bg_color), so it calls
the same endpoint and model and caches the same way, in <split folder>/raw/<call>/<request hash>/.

Usage (with the fork's own Python):
    .venv/Scripts/python.exe -X utf8 "scripts/on-model/make expression parts.py" <split folder> <source picture>
        [--only eyes|mouth|tail|all] [--workers 2]

Two calls, one per set (plus the tail call, only with --only tail):
    eye_extras  on the same square eye crop the split's P4 used (recomputed from manifest.json and the P2
                cache): 0 bare skin, 1 closed eyes, 2 eyelid creases, 3 starry overlays.
                Split into character right and left halves like batch_split's eye parts
                (_R = character's right = viewer's left).
    mouth_set   on a square crop around the closed mouth: 0 everything else, 1 mouth_cavity,
                2 mouth_tongue, 3 mouth_teeth, 4 mouth_lip_open, 5 mouth_pout.
neck_shadow is drawn without a call (with --only mouth or all): a soft shadow hanging from the face
base's lower edge, in a darker copy of the neck's own colors, clipped to body_inner.
    tail_complete  (added 2026-12-13, --only tail, never part of "all") on the whole source picture,
                padded to the nearest supported aspect exactly like batch_split's P1: 0 everything but the
                tail, 1 the complete tail: the visible part as it is plus the hidden part continued behind
                the legs and body to its root, so a wide sweep shows no cut end. Saved as
                parts/16_tail_complete.png, which the pack builder then uses as whale_tail in place of the
                tail piece it cuts from 01_back_hair. It refuses to run when 01_back_hair has no separate
                piece below the face (no tail to complete), so it never costs a call on a tailless character.
                The prompt file holds {ASPECT}, {WIDTH} and {HEIGHT}, filled in with the real input size.

Every crop is written to its request folder (input.png, prompt.txt) before anything is called. With no
GEMINI_API_KEY the script stops at the first cache miss, before any network call. Parts are full canvas
RGBA PNGs in <split folder>/parts/ under the studio's part names. An existing part file is never
overwritten, and a call whose parts all exist already is skipped. What was made is recorded in
<split folder>/expression parts.json.

Environment: GEMINI_API_KEY (needed only on a cache miss), NB3_MODEL (read by batch_split).
Prompts: scripts/on-model/prompts/eye_extras.txt, mouth_set.txt and tail_complete.txt.
"""
import argparse, hashlib, io, json, os, pathlib, sys, threading, time
from concurrent.futures import ThreadPoolExecutor

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "nb3-batch-split"))
import batch_split as bs  # noqa: E402  (Misakago's splitter, imported, never changed)

import numpy as np  # noqa: E402
from PIL import Image  # noqa: E402

PROMPT_DIR = HERE / "prompts"
SIDE_CROP = 1536

# call tag -> prompt file, number of layers, and the parts it makes: (part id, layer index, split R/L)
CALLS = {
    "eye_extras": {
        "prompt": "eye_extras.txt",
        "layers": 4,
        "parts": [("closed", 1, True), ("crease", 2, True), ("starry", 3, True)],
    },
    "mouth_set": {
        "prompt": "mouth_set.txt",
        "layers": 6,
        "parts": [("mouth_cavity", 1, False), ("mouth_tongue", 2, False), ("mouth_teeth", 3, False),
                  ("mouth_lip_open", 4, False), ("mouth_pout", 5, False)],
    },
    "tail_complete": {
        "prompt": "tail_complete.txt",
        "layers": 2,
        "parts": [("16_tail_complete", 1, False)],
        "full_canvas": True,  # the whole picture, like P1, not a square crop
    },
}
# "all" leaves the tail out on purpose: a tail call on a character with no tail is money spent on a
# made-up tail, so it runs only when asked for by name.
ONLY = {"eyes": ["eye_extras"], "mouth": ["mouth_set"], "tail": ["tail_complete"], "all": ["eye_extras", "mouth_set"]}

# neck shadow, in fractions of the face base's height
NECK_ABOVE_JAW = 0.05    # starts this far above the jaw line (hidden under the face at rest)
NECK_DEPTH = 0.15        # and fades out this far below it
NECK_SOLID = 0.45        # fully dark for this share of the depth, then a smooth fade
NECK_PEAK_ALPHA = 0.75   # the studio multiplies a neck shadow by about 0.72 more at rest
NECK_DARKEN = 0.78       # multiply on the neck's own colors
NECK_BLUR = 0.012        # Gaussian blur sigma


def part_names(tag):
    out = []
    for pid, idx, lr in CALLS[tag]["parts"]:
        out += [(f"eye_{s}_{pid}", idx, s) for s in ("R", "L")] if lr else [(pid, idx, None)]
    return out


def load_source(path):
    """The source picture, flattened on white exactly as batch_split.process() does."""
    with Image.open(path) as raw_src:
        if raw_src.mode in ("RGBA", "LA", "P"):
            rgba = raw_src.convert("RGBA")
            flat = Image.new("RGBA", rgba.size, (255, 255, 255, 255))
            flat.alpha_composite(rgba)
            return flat.convert("RGB")
        return raw_src.convert("RGB")


def png_bytes(img):
    buf = io.BytesIO()
    img.save(buf, "PNG")
    return buf.getvalue()


def box_crop(src, box, fill):
    """crop_square() for a stored (x0, y0, side) box: the centre that rounds back to x0, y0."""
    x0, y0, side = box
    return bs.crop_square(src, x0 + side / 2, y0 + side / 2, side, SIDE_CROP, fill)


def cached(folder, n):
    return all((folder / f"layer_{i}.png").is_file() for i in range(n))


def eye_crop(src, fill, split, manifest, name, sem):
    """The P4 eye crop, recomputed the way batch_split does it: P2 eyes layer -> robust bbox -> 1.4 x."""
    info = {}
    head_box = manifest.get("head_box")
    eb = None
    if head_box:
        head_in, hb = box_crop(src, head_box, fill)
        p2_dir = bs.request_dir(split / "raw" / "p2_face", png_bytes(head_in), bs.PROMPTS["p2_face"], "1:1", 5)
        if cached(p2_dir, 5):
            p2 = bs.call_api(head_in, bs.PROMPTS["p2_face"], "1:1", p2_dir, 5, name, sem, None)  # cache hit
            p2, _ = bs.register_layers(p2, head_in, name, "p2_face", use_layer0=True)
            W, H = src.size
            eb = bs.robust_bbox(bs.place(p2[3], tuple(hb), (W, H)))
            info["from"] = "the P2 eyes layer in the split's cache"
        else:
            info["note"] = "P2 cache not found for this source and prompt; using manifest.json's eye_box"
    if eb is not None:
        ex0, ey0, ex1, ey1 = eb
        eside = max(1.0, max(ex1 - ex0, ey1 - ey0) * 1.4)
        crop, box = bs.crop_square(src, (ex0 + ex1) / 2, (ey0 + ey1) / 2, eside, SIDE_CROP, fill)
        if manifest.get("eye_box") and list(box) != list(manifest["eye_box"]):
            info["note"] = f"recomputed eye box {list(box)} differs from manifest.json's {manifest['eye_box']}"
        cx, width = (ex0 + ex1) / 2, ex1 - ex0
    else:
        if not manifest.get("eye_box"):
            raise RuntimeError("No eye_box in manifest.json and no P2 cache: cannot place the eye crop")
        crop, box = box_crop(src, manifest["eye_box"], fill)
        cx, width = box[0] + box[2] / 2, box[2] / 1.4
        info["from"] = "manifest.json's eye_box"
    info["eye_pair_centre_x"] = round(cx, 2)
    info["eye_pair_width"] = round(width, 2)
    info["eye_width_px_in_input"] = round(width / box[2] * SIDE_CROP)
    # Same pixels as the split's own P4 input?
    p4_dir = bs.request_dir(split / "raw" / "p4_eyes", png_bytes(crop), bs.PROMPTS["p4_eyes"], "1:1", 6)
    info["same_as_p4_input"] = (p4_dir / "input.png").is_file()
    return crop, tuple(box), (cx, 0.2 * width), info


def runs(mask_rows):
    out, s = [], -1
    for i, on in enumerate(list(mask_rows) + [False]):
        if on and s < 0:
            s = i
        if not on and s >= 0:
            out.append((s, i - 1))
            s = -1
    return out


def mouth_crop(src, fill, parts_dir, to_src):
    """A square crop centred on the closed mouth: the lowest row group of 05_nose_mouth (the builder's
    mouth_closed), side = the larger of 2.5 x its width and 0.6 x the face base's width (never wider
    than the face), so the nose and chin stay in view and the open mouth has room."""
    nm = np.asarray(bs.read_layer(parts_dir / "05_nose_mouth.png", 1))[..., 3]
    rr = runs((nm >= 16).any(axis=1))
    if not rr:
        raise RuntimeError("05_nose_mouth.png is empty")
    y0, y1 = rr[-1] if len(rr) >= 2 else (int(rr[0][0] + 0.6 * (rr[0][1] - rr[0][0])), rr[0][1])
    cols = np.flatnonzero((nm[y0:y1 + 1] >= 16).any(axis=0))
    mx0, mx1 = int(cols[0]), int(cols[-1])
    face = bs.robust_bbox(bs.read_layer(parts_dir / "04_face_base.png", 1))
    if face is None:
        raise RuntimeError("04_face_base.png is empty")
    s = to_src
    mw, fw = (mx1 - mx0 + 1) * s, (face[2] - face[0]) * s
    side = min(fw, max(2.5 * mw, 0.6 * fw))
    cx, cy = (mx0 + mx1 + 1) / 2 * s, (y0 + y1 + 1) / 2 * s
    crop, box = bs.crop_square(src, cx, cy, side, SIDE_CROP, fill)
    info = {"mouth_box": [round(mx0 * s, 1), round(y0 * s, 1), round((mx1 + 1) * s, 1), round((y1 + 1) * s, 1)],
            "mouth_width_px_in_input": round(mw / box[2] * SIDE_CROP),
            "from": "05_nose_mouth's lowest row group and 04_face_base's width"}
    return crop, tuple(box), info


def check_layers(tag, folder, layers):
    """batch_split.split_pass's check: every part layer must come back with native transparency."""
    for index, layer in enumerate(layers[1:], 1):
        if layer.getchannel("A").getextrema()[0] == 255:
            raise ValueError(f"{tag} layer {index} needs native transparency. Inspect {folder}")


def full_canvas_input(src, fill):
    """batch_split.process()'s P1 input, step for step: the whole picture padded with the background color
    to the nearest supported aspect, long side capped at 2752. Returns (input, aspect, (PW, PH, ox, oy))."""
    W, H = src.size
    aspect = bs.pick_aspect(W, H)
    r = bs.ASPECTS[aspect]
    PW, PH = (W, round(W / r)) if W / H > r else (round(H * r), H)
    ox, oy = (PW - W) // 2, (PH - H) // 2
    padded = Image.new("RGB", (PW, PH), fill)
    padded.paste(src, (ox, oy))
    scale_in = min(1.0, 2752 / max(PW, PH))
    if scale_in < 1:
        padded = padded.resize((max(1, round(PW * scale_in)), max(1, round(PH * scale_in))), Image.LANCZOS)
    return padded, aspect, (PW, PH, ox, oy)


def unpad(layer, pad, size):
    """batch_split's P1 placement: back to the padded size, then the padding cropped off."""
    PW, PH, ox, oy = pad
    W, H = size
    return layer.resize((PW, PH), Image.LANCZOS).crop((ox, oy, ox + W, oy + H))


def tail_piece(parts_dir):
    """The pack builder's rule for a tail: 01_back_hair's row groups (alpha > 16), and the first group after
    the first that starts below the face base's lowest row. Returns its rows (parts canvas) or None."""
    bh = np.asarray(bs.read_layer(parts_dir / "01_back_hair.png", 1))[..., 3]
    face = np.asarray(bs.read_layer(parts_dir / "04_face_base.png", 1))[..., 3]
    face_rows = np.flatnonzero((face > 16).any(axis=1))
    if not len(face_rows):
        raise RuntimeError("04_face_base.png is empty")
    rr = runs((bh > 16).any(axis=1))
    lower = next((r for i, r in enumerate(rr) if i > 0 and r[0] > face_rows[-1]), None)
    return [int(lower[0]), int(rr[-1][1])] if lower else None


def fill_prompt(template, aspect, size):
    """The canvas lock block with the real input size, as the skill's section 3.1 asks."""
    return template.replace("{ASPECT}", aspect).replace("{WIDTH}", str(size[0])).replace("{HEIGHT}", str(size[1]))


def request_bytes(png, prompt, aspect):
    """Size of the JSON body batch_split.call_api would send (the key travels in a header, not here)."""
    import base64
    body = {
        "model": bs.MODEL,
        "input": [{"type": "image", "mime_type": "image/png", "data": base64.b64encode(png).decode()},
                  {"type": "text", "text": prompt}],
        "generation_config": {"thinking_level": "high"},
        "response_format": {"type": "image", "aspect_ratio": aspect, "mime_type": "image/png", "image_size": "2K"},
    }
    return len(json.dumps(body).encode())


def neck_shadow(parts_dir):
    """A soft jaw shadow on the neck, from the face base's lower edge, clipped to body_inner."""
    import cv2
    face = np.asarray(bs.read_layer(parts_dir / "04_face_base.png", 1))
    body = np.asarray(bs.read_layer(parts_dir / "02_body_inner.png", 1))
    fb = bs.robust_bbox(Image.fromarray(face))
    if fb is None:
        return None, {"note": "face base is empty"}
    fx0, fy0, fx1, fy1 = fb
    face_h = fy1 - fy0 + 1
    H, W = face.shape[:2]
    fa, ba = face[..., 3] > 128, body[..., 3]
    above, depth = round(NECK_ABOVE_JAW * face_h), max(2, round(NECK_DEPTH * face_h))
    mask = np.zeros((H, W), np.float32)
    sample = []
    lower = int(fy0 + 0.5 * face_h)
    cols = []
    for x in range(max(0, int(fx0)), min(W, int(fx1) + 1)):
        ys = np.flatnonzero(fa[lower:, x])
        if not len(ys):
            continue
        jaw = lower + int(ys[-1])
        if jaw + 2 >= H or ba[jaw + 2, x] <= 128:
            continue  # nothing of the neck right under the jaw here
        cols.append(x)
        for y in range(max(0, jaw - above), min(H, jaw + depth + 1)):
            t = (y - jaw) / depth
            mask[y, x] = 1.0 if t <= NECK_SOLID else 1.0 - (lambda u: u * u * (3 - 2 * u))((t - NECK_SOLID) / (1 - NECK_SOLID))
        for y in range(jaw + 1, min(H, jaw + 1 + max(1, depth // 2))):
            if ba[y, x] > 200 and not fa[y, x]:
                sample.append(body[y, x, :3])
    if not cols or not sample:
        return None, {"note": "no neck found under the face base's lower edge"}
    sigma = max(1.0, NECK_BLUR * face_h)
    mask = cv2.GaussianBlur(mask, (0, 0), sigma)
    # Color: the neck's own colors under each pixel, smoothed (line art left out) and darkened, so the
    # shadow is a darker version of whatever it falls on and never carries a copy of a line.
    px = np.asarray(sample, np.float32)
    luma_px = px @ np.float32([0.299, 0.587, 0.114])
    fallback = np.median(px[luma_px >= 60] if (luma_px >= 60).any() else px, axis=0)
    rgbf = body[..., :3].astype(np.float32)
    luma = rgbf @ np.float32([0.299, 0.587, 0.114])
    w = ((ba > 200) & (luma >= 60) & ~fa).astype(np.float32)
    csig = max(2.0, 0.03 * face_h)
    wb = cv2.GaussianBlur(w, (0, 0), csig)
    smooth = cv2.GaussianBlur(rgbf * w[..., None], (0, 0), csig) / np.maximum(wb, 1e-6)[..., None]
    smooth[wb < 1e-3] = fallback
    rgb = np.clip(smooth * NECK_DARKEN, 0, 255)
    alpha = np.clip(mask * NECK_PEAK_ALPHA * (ba / 255.0), 0, 1)
    out = np.zeros((H, W, 4), np.uint8)
    out[..., :3] = np.rint(rgb).astype(np.uint8)
    out[..., 3] = np.rint(alpha * 255).astype(np.uint8)
    out[out[..., 3] == 0, :3] = 0
    info = {"method": "no API call: a soft band hanging from the face base's lower edge, clipped to body_inner",
            "color_from": f"body_inner's own colors under each pixel, smoothed (sigma {csig:.1f}, line art left out), times {NECK_DARKEN}",
            "neck_columns": [cols[0], cols[-1]], "face_height": round(face_h, 1),
            "above_jaw_px": above, "depth_px": depth, "peak_alpha": NECK_PEAK_ALPHA, "blur_sigma": round(sigma, 2)}
    return Image.fromarray(out, "RGBA"), info


def main(argv=None):
    ap = argparse.ArgumentParser(description="Make closed eyes, creases, starry eyes, the mouth set and the neck shadow for one Nano Banana 3 split.")
    ap.add_argument("split", type=pathlib.Path, help="one character's split folder (has parts/ and manifest.json)")
    ap.add_argument("picture", type=pathlib.Path, help="the source picture the split was made from")
    ap.add_argument("--only", choices=sorted(ONLY), default="all")
    ap.add_argument("--workers", type=int, default=2)
    ap.add_argument("--mouth-prompt", default=None,
                    help="a prompt file in prompts/ to use for the mouth call instead of mouth_set.txt (12-13: Pip's small mouth)")
    args = ap.parse_args(argv)

    split, parts_dir = args.split, args.split / "parts"
    manifest_path = split / "manifest.json"
    if not parts_dir.is_dir() or not manifest_path.is_file():
        sys.exit(f"Not a split folder (needs parts/ and manifest.json): {split}")
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    name = manifest.get("name") or split.name
    src = load_source(args.picture)
    W, H = src.size
    if manifest.get("size") and list(manifest["size"]) != [W, H]:
        sys.exit(f"The picture is {W}x{H} but the split was made from a {manifest['size'][0]}x{manifest['size'][1]} picture")
    fill = bs.bg_color(src)
    k = min(1.0, bs.MAX_H / H)
    CW, CH = max(1, round(W * k)), max(1, round(H * k))
    with Image.open(parts_dir / "04_face_base.png") as im:
        if im.size != (CW, CH):
            sys.exit(f"parts/ are {im.size[0]}x{im.size[1]}, expected {CW}x{CH}")
    key = os.environ.get("GEMINI_API_KEY")
    sem = threading.Semaphore(max(1, args.workers))
    prompts = {t: (PROMPT_DIR / c["prompt"]).read_text(encoding="utf-8") for t, c in CALLS.items()}
    if args.mouth_prompt:
        for t, c in CALLS.items():
            if c["prompt"] == "mouth_set.txt":
                c["prompt"] = args.mouth_prompt
                prompts[t] = (PROMPT_DIR / args.mouth_prompt).read_text(encoding="utf-8")

    # ---- 1. every crop, written to its request folder before anything is called
    jobs, skipped = [], []
    for tag in ONLY[args.only]:
        targets = part_names(tag)
        if all((parts_dir / f"{pid}.png").exists() for pid, _, _ in targets):
            skipped.append(f"{tag}: every part file exists already, call skipped")
            continue
        aspect, prompt, box, lr, pad = "1:1", prompts[tag], None, None, None
        if tag == "eye_extras":
            crop, box, lr, info = eye_crop(src, fill, split, manifest, name, sem)
        elif tag == "mouth_set":
            crop, box, info = mouth_crop(src, fill, parts_dir, W / CW)
        else:  # tail_complete: the whole picture, like P1
            rows = tail_piece(parts_dir)
            if rows is None:
                sys.exit("tail: 01_back_hair has no separate piece below the face, so there is no tail to complete. Nothing was written.")
            crop, aspect, pad = full_canvas_input(src, fill)
            prompt = fill_prompt(prompts[tag], aspect, crop.size)
            info = {"from": "the whole source picture, padded like batch_split's P1",
                    "aspect": aspect, "padded_size_and_offset": list(pad),
                    "row_split_tail_rows": rows, "replaces": "the tail piece the pack builder cuts from 01_back_hair"}
        n = CALLS[tag]["layers"]
        enc = png_bytes(crop)
        folder = bs.request_dir(split / "raw" / tag, enc, prompt, aspect, n)
        folder.mkdir(parents=True, exist_ok=True)
        bs._atomic_write_bytes(folder / "input.png", enc)
        bs._atomic_write_bytes(folder / "prompt.txt", prompt.encode("utf-8"))
        info = {"box": list(box) if box else None, "input_size": list(crop.size), "request": str(folder.relative_to(split)),
                "cache": "hit" if cached(folder, n) else "miss",
                "prompt_sha256": hashlib.sha256(prompt.encode("utf-8")).hexdigest(),
                "request_bytes": request_bytes(enc, prompt, aspect), **info}
        where = f"crop box (x0, y0, side) {list(box)}" if box else f"whole picture, aspect {aspect}"
        bs.log(name, f"{tag}: {where} -> {crop.size[0]}x{crop.size[1]}, request {info['request_bytes'] / 1e6:.1f} MB, cache {info['cache']}")
        jobs.append({"tag": tag, "crop": crop, "box": box, "lr": lr, "pad": pad, "aspect": aspect, "prompt": prompt,
                     "folder": folder, "n": n, "info": info})

    # ---- 2. no key: stop at the first cache miss, before any network call
    if not key:
        for j in jobs:
            if j["info"]["cache"] == "miss":
                print(json.dumps({j["tag"]: j["info"] for j in jobs}, indent=1), flush=True)
                sys.exit(f"{j['tag']}: cache miss, set GEMINI_API_KEY for generation (crops are in {split / 'raw'}). Nothing else was written.")

    # ---- 3. the calls (cache hits cost nothing)
    def run(j):
        layers = bs.call_api(j["crop"], j["prompt"], j["aspect"], j["folder"], j["n"], name, sem, key)
        check_layers(j["tag"], j["folder"], layers)
        layers, rep = bs.register_layers(layers, j["crop"], name, j["tag"], use_layer0=True)
        j["info"]["registration"] = rep
        return layers

    with ThreadPoolExecutor(max(1, min(len(jobs), args.workers))) as ex:
        results = list(ex.map(run, jobs)) if jobs else []

    # ---- 4. place every layer on the full canvas and save the parts that are not there yet
    made, record_parts = [], []
    for j, layers in zip(jobs, results):
        for pid, idx, side in part_names(j["tag"]):
            out = parts_dir / f"{pid}.png"
            if out.exists():
                skipped.append(f"{pid}: parts/{out.name} exists already, kept as it was")
                continue
            lay = unpad(layers[idx], j["pad"], (W, H)) if j["pad"] else bs.place(layers[idx], j["box"], (W, H))
            if side:
                cx, half = j["lr"]
                half_r, half_l = bs.split_lr(lay, cx, half)
                lay = half_r if side == "R" else half_l
            lay = lay.resize((CW, CH), Image.LANCZOS) if k < 1 else lay
            if np.asarray(lay)[..., 3].max() < 16:
                record_parts.append({"file": None, "part": pid, "call": j["tag"], "layer": idx, "note": "empty"})
                continue
            lay.save(out, optimize=True)
            made.append(pid)
            record_parts.append({"file": f"parts/{out.name}", "part": pid, "call": j["tag"], "layer": idx, "bbox": bs.robust_bbox(lay)})

    neck = None
    if args.only in ("mouth", "all"):
        out = parts_dir / "neck_shadow.png"
        if out.exists():
            skipped.append("neck_shadow: parts/neck_shadow.png exists already, kept as it was")
        else:
            im, neck = neck_shadow(parts_dir)
            if im is not None and np.asarray(im)[..., 3].max() >= 16:
                im.save(out, optimize=True)
                made.append("neck_shadow")
                record_parts.append({"file": "parts/neck_shadow.png", "part": "neck_shadow", "call": None, "bbox": bs.robust_bbox(im)})
            else:
                record_parts.append({"file": None, "part": "neck_shadow", "note": (neck or {}).get("note", "empty")})

    # ---- 5. the record
    if made or record_parts:
        rec_path = split / "expression parts.json"
        record = json.loads(rec_path.read_text(encoding="utf-8")) if rec_path.is_file() else {"runs": []}
        record["runs"].append({
            "made_by": "scripts/on-model/make expression parts.py (On-Model), reusing scripts/nb3-batch-split/batch_split.py",
            "when": time.strftime("%Y-%m-%d %H:%M:%S"),
            "source": str(args.picture), "size": [W, H], "model": bs.MODEL, "endpoint": bs.URL,
            "prompts": {t: {"file": f"scripts/on-model/prompts/{CALLS[t]['prompt']}",
                            "sha256": hashlib.sha256(prompts[t].encode("utf-8")).hexdigest()} for t in CALLS},
            "calls": {j["tag"]: j["info"] for j in jobs},
            "neck_shadow": neck, "parts": record_parts, "skipped": skipped,
        })
        bs._atomic_write_bytes(rec_path, json.dumps(record, ensure_ascii=False, indent=1).encode("utf-8"))
    for s in skipped:
        bs.log(name, s)
    bs.log(name, f"REVIEW {len(made)} new parts: {', '.join(made) or 'none'}")


if __name__ == "__main__":
    main()
