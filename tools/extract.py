"""Extract question images, groups (stimuli), and answer keys from NITE practice booklets.
Usage: python3 extract.py <pdf> <outdir>
"""
import pymupdf, sys, re, json, os
from PIL import Image, ImageOps
import io

ZOOM = 2.5
FOOTER_Y = 790
HEADER_Y = 52
X0, X1 = 66, 530

CHAPTER_NAMES = {
    ("ראשון", "מילולית"): "verbal1", ("שני", "מילולית"): "verbal2",
    ("ראשון", "כמותית"): "quant1", ("שני", "כמותית"): "quant2",
}
TYPE_PATTERNS = [
    ("analogies", "אנלוגיות"),
    ("sentence_completion", "השלמת משפטים"),
    ("understanding", "הבנה והסקה"),
    ("reading", "קטע קריאה"),
    ("reading", "קטע א"),
    ("reading", "קטע ב"),
    ("graph", "הסקה מתרשים"),
    ("table", "הסקה מטבלה"),
    ("problems", "שאלות ובעיות"),
]

def lines_of(page):
    out = []
    for b in page.get_text("dict")["blocks"]:
        for l in b.get("lines", []):
            t = "".join(s["text"] for s in l["spans"]).strip()
            if t:
                out.append((l["bbox"], t))
    return out

def page_chapter(page):
    for bb, t in lines_of(page):
        if bb[1] < 45 and "פרק" in t and "חשיבה" in t:
            for (a, b), name in CHAPTER_NAMES.items():
                if a in t and b in t:
                    return name
    return None

def strip_watermark(page):
    for im in page.get_image_info(xrefs=True):
        if im["width"] >= 1000 and im["height"] >= 1000 and im["xref"]:
            try:
                page.delete_image(im["xref"])
            except Exception:
                pass

def hlines(page):
    ys = []
    for dr in page.get_drawings():
        r = dr["rect"]
        if r.height < 2 and r.width > 400:
            ys.append(r.y0)
    return sorted(ys)

def render(page, rect, path):
    pix = page.get_pixmap(matrix=pymupdf.Matrix(ZOOM, ZOOM), clip=rect, alpha=False)
    im = Image.open(io.BytesIO(pix.tobytes("png"))).convert("L")
    # trim white margins
    inv = ImageOps.invert(im)
    bbox = inv.point(lambda v: 255 if v > 30 else 0).getbbox()
    if bbox:
        pad = 12
        bbox = (0, max(0, bbox[1] - pad), im.width, min(im.height, bbox[3] + pad))
        im = im.crop(bbox)
    im.save(path, "WEBP", quality=80, method=6)
    return im.size

def parse_range(t):
    m = re.search(r"(\d+)\s*-\s*(\d+)", t)
    if not m:
        return None
    a, b = int(m.group(1)), int(m.group(2))
    return (min(a, b), max(a, b))

def parse_key(doc):
    keys = {}
    order = ["verbal1", "verbal2", "quant1", "quant2"]
    for p in doc:
        txt = p.get_text()
        if not (("מפתח" in txt or "חתפמ" in txt) and "השאלה" in txt):
            continue
        ws = p.get_text("words")
        rows = {}
        for w in ws:
            rows.setdefault(round((w[1] + w[3]) / 2), []).append(w)
        # merge rows within 2pt
        merged = []
        for y in sorted(rows):
            if merged and y - merged[-1][0] <= 2:
                merged[-1][1].extend(rows[y])
            else:
                merged.append([y, list(rows[y])])
        numeric = [(y, sorted(r, key=lambda w: w[0])) for y, r in merged
                   if len(r) >= 10 and sum(w[4].strip("*").isdigit() for w in r) >= 0.8 * len(r)]
        # pairs: question-number row then answer row
        pairs = []
        i = 0
        while i + 1 < len(numeric):
            nums = numeric[i][1]
            vals = [int(w[4]) for w in nums if w[4].isdigit()]
            if sorted(vals) == list(range(1, len(vals) + 1)):
                pairs.append((nums, numeric[i + 1][1]))
                i += 2
            else:
                i += 1
        for ci, (nums, ans) in enumerate(pairs[:4]):
            k = {}
            for nw in nums:
                cx = (nw[0] + nw[2]) / 2
                best = min(ans, key=lambda a: abs((a[0] + a[2]) / 2 - cx))
                if abs((best[0] + best[2]) / 2 - cx) < 8:
                    v = best[4].strip()
                    k[int(nw[4])] = int(v) if v.isdigit() else None
                else:
                    k[int(nw[4])] = None
            keys[order[ci]] = k
        if len(keys) == 4:
            break
    return keys

MARK_RE = re.compile(r"^\)([1-4])\($|^\(([1-4])\)$")

def render_trim(page, rect, path, keep_right=False):
    pix = page.get_pixmap(matrix=pymupdf.Matrix(ZOOM, ZOOM), clip=rect, alpha=False)
    im = Image.open(io.BytesIO(pix.tobytes("png"))).convert("L")
    inv = ImageOps.invert(im)
    bbox = inv.point(lambda v: 255 if v > 30 else 0).getbbox()
    if not bbox:
        return None
    pad = 10
    x1 = im.width if keep_right else min(im.width, bbox[2] + pad)
    im = im.crop((max(0, bbox[0] - pad), max(0, bbox[1] - pad), x1, min(im.height, bbox[3] + pad)))
    im.save(path, "WEBP", quality=82, method=6)
    render_trim.last_offset = (max(0, bbox[0] - pad), max(0, bbox[1] - pad))
    return im.size

def flow_words(page, rect, offset):
    """Reflow data for a text-only stem: paragraphs of word boxes (image px). None if the region has non-text ink."""
    words = [w for w in page.get_text("words", clip=rect) if w[4].strip()]
    if len(words) < 3:
        return None
    pix = page.get_pixmap(matrix=pymupdf.Matrix(ZOOM, ZOOM), clip=rect, alpha=False, colorspace=pymupdf.csGRAY)
    W, H, sm = pix.width, pix.height, pix.samples
    mask = bytearray(W * H)
    for w in words:
        x0 = max(0, int((w[0] - rect.x0 - 1.5) * ZOOM)); x1 = min(W, int((w[2] - rect.x0 + 1.5) * ZOOM) + 1)
        y0 = max(0, int((w[1] - rect.y0 - 1.5) * ZOOM)); y1 = min(H, int((w[3] - rect.y0 + 1.5) * ZOOM) + 1)
        for y in range(y0, y1):
            mask[y * W + x0:y * W + x1] = b"\x01" * (x1 - x0)
    dark = out = 0
    for i in range(W * H):
        if sm[i] < 128:
            dark += 1
            if not mask[i]:
                out += 1
    if dark == 0 or out > max(25, dark * 0.004):
        return None
    # lines by y centre
    words.sort(key=lambda w: ((w[1] + w[3]) / 2, -w[2]))
    lines = []
    for w in words:
        yc = (w[1] + w[3]) / 2
        if lines and abs(lines[-1]["yc"] - yc) < 3:
            lines[-1]["w"].append(w)
        else:
            lines.append({"yc": yc, "w": [w]})
    pitches = sorted(lines[i + 1]["yc"] - lines[i]["yc"] for i in range(len(lines) - 1))
    pitch = pitches[len(pitches) // 2] if pitches else 15
    ox, oy = offset
    paras, cur, prev = [], [], None
    for ln in lines:
        if prev is not None and ln["yc"] - prev > pitch * 1.5 and cur:
            paras.append(cur); cur = []
        ly0 = min(w[1] for w in ln["w"]); ly1 = max(w[3] for w in ln["w"])
        merged = []
        for w in sorted(ln["w"], key=lambda w: -w[2]):
            # glue tokens that touch (punctuation, split words) so a line break never separates them
            if merged and merged[-1][0] - w[2] < 1.5:
                m = merged[-1]
                merged[-1] = (min(m[0], w[0]), min(m[1], w[1]), max(m[2], w[2]), max(m[3], w[3]))
            else:
                merged.append(tuple(w[:4]))
        for w in merged:
            x = round((w[0] - rect.x0 - 0.3) * ZOOM - ox); y = round((ly0 - rect.y0 - 1) * ZOOM - oy)
            ww = round((w[2] - w[0] + 0.6) * ZOOM); hh = round((ly1 - ly0 + 2) * ZOOM)
            if x < 0: ww += x; x = 0
            if y < 0: hh += y; y = 0
            cur.append([x, y, ww, hh])
        prev = ln["yc"]
    if cur:
        paras.append(cur)
    return paras

def ink_left(page, rect):
    """leftmost x (pdf units) with dark pixels inside rect, or None"""
    pix = page.get_pixmap(matrix=pymupdf.Matrix(1, 1), clip=rect, alpha=False, colorspace=pymupdf.csGRAY)
    w, h = pix.width, pix.height
    sm = pix.samples
    for x in range(w):
        dark = 0
        for y in range(h):
            if sm[y * w + x] < 140:
                dark += 1
                if dark > 1:
                    return rect.x0 + x
    return None

def split_options(page, rect, exam_id, ch, n, outdir):
    words = page.get_text("words", clip=rect)
    marks = {}
    for w in words:
        mm = MARK_RE.match(w[4])
        if mm and w[0] > 470:
            k = int(mm.group(1) or mm.group(2))
            if k in marks:
                return None, "dup marker"
            marks[k] = w
    if sorted(marks) != [1, 2, 3, 4]:
        return None, "markers %s" % sorted(marks)
    tops = [marks[k][1] for k in (1, 2, 3, 4)]
    if any(tops[i + 1] - tops[i] < 6 for i in range(3)):
        return None, "markers not stacked"
    mx = min(marks[k][0] for k in marks)
    # Cut between options only along a row with no ink at all. The old fixed cut (3pt above each marker)
    # sliced figures that sit beside the options and the tops of tall fractions.
    cuts = []
    for k in range(4):
        y = clean_row(page, rect, tops[k])
        if y is None:
            return None, "content crosses the line above option %d (figure?)" % (k + 1)
        cuts.append(y)
    out = []
    bounds = cuts + [rect.y1]
    for k in range(4):
        r = pymupdf.Rect(X0, bounds[k], mx - 2, bounds[k + 1])
        tw = [w for w in page.get_text("words", clip=r) if not MARK_RE.match(w[4]) and w[1] >= r.y0 - 1]
        if not tw:
            return None, "option %d has no text" % (k + 1)
        text_left = min(w[0] for w in tw)
        il = ink_left(page, r)
        if il is not None and il < text_left - 12:
            return None, "ink left of option %d text (figure?)" % (k + 1)
        fn = f"{exam_id}_{ch}_q{n:02d}_o{k + 1}.webp"
        size = render_trim(page, r, os.path.join(outdir, fn))
        if not size:
            return None, "empty option"
        fl = flow_words(page, r, render_trim.last_offset) if ch.startswith("verbal") else None
        out.append([fn, size[0], size[1]] + ([fl] if fl else []))
    stem_rect = pymupdf.Rect(rect.x0, rect.y0, rect.x1, cuts[0])
    return (out, stem_rect), None

def top_of(page, y0, reach=40):
    """Question marks sit on the first text line, but a tall formula or a figure label can rise above it.
    Move the start up to the nearest ink-free band at or above y0 - 4 so nothing on top is sliced."""
    ya = max(HEADER_Y, y0 - 4 - reach)
    if y0 - 4 <= ya:
        return y0
    pix = page.get_pixmap(matrix=pymupdf.Matrix(ZOOM, ZOOM), clip=pymupdf.Rect(X0, ya, X1, y0 - 4),
                          alpha=False, colorspace=pymupdf.csGRAY)
    W, H, sm = pix.width, pix.height, pix.samples
    clean = lambda r: all(v >= 200 for v in sm[r * W:(r + 1) * W])
    for r in range(H - 1, 0, -1):
        if clean(r) and clean(r - 1):
            return ya + r / ZOOM + 4
    return y0

def clean_row(page, rect, top, up=14, down=1):
    """y (pdf units) of an ink-free row across the question width, as close as possible to 3pt above `top`.
    Searches from `up` pt above the marker top to `down` pt below it. None if every row has ink."""
    ya, yb = max(rect.y0, top - up), min(rect.y1, top + down)
    if yb <= ya:
        return None
    pix = page.get_pixmap(matrix=pymupdf.Matrix(ZOOM, ZOOM), clip=pymupdf.Rect(X0, ya, X1, yb),
                          alpha=False, colorspace=pymupdf.csGRAY)
    W, H, sm = pix.width, pix.height, pix.samples
    clean = [all(v >= 200 for v in sm[r * W:(r + 1) * W]) for r in range(H)]
    want = (top - 3 - ya) * ZOOM
    best = None
    for r in range(H):
        # need a little white band, not a single row squeezed between two strokes
        if clean[r] and (r == 0 or clean[r - 1]) and (r == H - 1 or clean[r + 1]):
            if best is None or abs(r - want) < abs(best - want):
                best = r
    return None if best is None else ya + best / ZOOM

def main(pdf, outdir):
    os.makedirs(outdir, exist_ok=True)
    doc = pymupdf.open(pdf)
    exam_id = os.path.basename(pdf).replace(".pdf", "").replace("psychometric_", "").replace("_acc", "")
    for p in doc:
        strip_watermark(p)

    keys = parse_key(doc)

    # page -> chapter
    chapters = {}
    for p in doc:
        c = page_chapter(p)
        if c:
            chapters.setdefault(c, []).append(p.number)

    questions, groups, warnings = [], [], []
    formula_pages = []
    for ch, pnos in chapters.items():
        # collect number markers and section headers in reading order
        marks = []  # (pno, y0, y1, kind, payload)
        for pno in pnos:
            page = doc[pno]
            if ch.startswith("quant") and pno == pnos[0]:
                formula_pages.append(pno)
                continue
            for w in page.get_text("words"):
                t = w[4]
                m = re.fullmatch(r"\.(\d{1,2})", t) or re.fullmatch(r"(\d{1,2})\.", t)
                if m and w[2] > 500 and w[1] > HEADER_Y and w[3] < FOOTER_Y:
                    marks.append((pno, w[1], w[3], "q", int(m.group(1))))
            for bb, t in lines_of(page):
                if bb[1] <= HEADER_Y or bb[1] >= FOOTER_Y:
                    continue
                mq = re.search(r"(?:^|\s)\.(\d{1,2})\s*$", t)
                if mq and bb[2] > 500:
                    # locate y of the number: use the span containing it
                    marks.append((pno, bb[1], bb[3], "q", int(mq.group(1))))
                rng = parse_range(t)
                if rng and ("הוראות לשאלות" in t or ("נוגעות" in t and "שאלות" in t and not mq)):
                    marks.append((pno, bb[1], bb[3], "instr", rng))
                    continue
                for typ, pat in TYPE_PATTERNS:
                    if pat in t and rng and "שאלות" in t:
                        marks.append((pno, bb[1], bb[3], "section", (typ, rng)))
                        break
                else:
                    if t.strip() == "השאלות":
                        marks.append((pno, bb[1], bb[3], "qhead", None))
        marks.sort(key=lambda m: (m[0], m[1]))
        # dedupe question numbers (keep first occurrence of each number in sequence)
        seen = set()
        clean = []
        for m in marks:
            if m[3] == "q":
                if m[4] in seen:
                    continue
                seen.add(m[4])
            clean.append(m)
        marks = clean
        marks = [(m[0], min(m[1], top_of(doc[m[0]], m[1])), *m[2:]) if m[3] == "q" else m for m in marks]

        # gap filling: find missing question numbers using separator blocks
        expect = sorted(keys.get(ch, {}).keys()) or list(range(1, 24 if ch.startswith("verbal") else 21))
        found_n = [m[4] for m in marks if m[3] == "q"]
        missing = [n for n in expect if n not in found_n]
        if missing:
            # blocks: regions between full-width separators on chapter pages
            blocks = []
            for pno in pnos:
                if pno in formula_pages:
                    continue
                page = doc[pno]
                seps = [r for r in hlines(page)]
                ys = [HEADER_Y] + [y for y in seps if HEADER_Y < y < FOOTER_Y] + [FOOTER_Y]
                for a, b in zip(ys, ys[1:]):
                    if b - a < 25:
                        continue
                    pix = page.get_pixmap(matrix=pymupdf.Matrix(0.5, 0.5), clip=pymupdf.Rect(X0, a + 2, X1, b - 2), colorspace=pymupdf.csGRAY)
                    if sum(1 for v in pix.samples if v < 200) < 30 or "עמוד ריק" in page.get_text(clip=pymupdf.Rect(X0, a, X1, b)):
                        continue
                    blocks.append((pno, a, b))
            def block_of(pno, y):
                for i, (bp, a, b) in enumerate(blocks):
                    if bp == pno and a - 1 <= y < b:
                        return i
                return None
            # blocks owned by any existing mark
            owned = {}
            for m in marks:
                bi = block_of(m[0], m[1])
                if bi is not None:
                    owned.setdefault(bi, []).append(m)
            qmarks = sorted([m for m in marks if m[3] == "q"], key=lambda m: m[4])
            for n in missing:
                prev = max([m for m in qmarks if m[4] < n], key=lambda m: m[4], default=None)
                nxt = min([m for m in qmarks if m[4] > n], key=lambda m: m[4], default=None)
                lo = block_of(prev[0], prev[1]) if prev else -1
                hi = block_of(nxt[0], nxt[1]) if nxt else len(blocks)
                if lo is None or hi is None:
                    warnings.append(f"{ch} q{n}: cannot locate (no block)")
                    continue
                cands = [i for i in range(lo + 1, hi) if not any(mm[3] == "q" for mm in owned.get(i, []))]
                gap_lo = prev[4] if prev else 0
                gap_hi = nxt[4] if nxt else (max(expect) + 1)
                need = gap_hi - gap_lo - 1
                # skip pure header blocks (contain only section/instr/qhead marks at top, little else)
                cands2 = [i for i in cands if not owned.get(i)]
                use = cands2 if len(cands2) == need else (cands if len(cands) == need else None)
                if use is None:
                    # restrict to blocks from the last header mark (e.g. "השאלות") before hi
                    hdr_blocks = [i for i in cands if any(mm[3] in ("qhead", "instr") for mm in owned.get(i, []))]
                    if hdr_blocks:
                        c3 = [i for i in cands if i >= hdr_blocks[-1]]
                        if len(c3) >= need:
                            use = c3[:need]
                if use is None and nxt is None and len(cands) > need:
                    use = cands[:need]
                if use is None and nxt is not None and len(cands) > need:
                    use = cands[-need:]
                    warnings.append(f"{ch} q{n}: guessed from blocks before q{nxt[4]} - CHECK")
                if use is None:
                    warnings.append(f"{ch} q{n}: ambiguous gap ({len(cands)} blocks for {need} questions)")
                    continue
                bi = use[n - gap_lo - 1]
                bp, a, b = blocks[bi]
                # start right below any header mark inside this block
                hdr = [mm for mm in owned.get(bi, []) if mm[3] != "q"]
                ystart = max([mm[2] for mm in hdr], default=a + 4) + 2 if hdr else a + 4
                marks.append((bp, ystart, ystart + 10, "q", n))
                warnings.append(f"{ch} q{n}: located by separator (page {bp + 1})")
            marks.sort(key=lambda m: (m[0], m[1]))

        # section types per question
        qtype = {}
        for m in marks:
            if m[3] == "section":
                typ, (a, b) = m[4]
                for n in range(a, b + 1):
                    qtype[n] = typ

        def region_end(i):
            """end (pno, y) for content starting at mark i: next mark on same page, else footer"""
            pno = marks[i][0]
            for j in range(i + 1, len(marks)):
                if marks[j][0] == pno:
                    return marks[j][1]
                break
            return FOOTER_Y

        def clip_to_sep(page, y0, y1):
            ys = [y for y in hlines(page) if y0 + 5 < y < y1 + 2]
            return min(ys) if ys else y1

        # questions
        for i, m in enumerate(marks):
            if m[3] != "q":
                continue
            pno, y0 = m[0], m[1]
            page = doc[pno]
            y1 = region_end(i)
            y1 = clip_to_sep(page, y0, y1)
            n = m[4]
            parts = [pymupdf.Rect(X0, y0 - 4, X1, y1 - 1)]
            part_pages = [pno]
            # continuation onto next page?
            nxt = marks[i + 1] if i + 1 < len(marks) else None
            if y1 >= FOOTER_Y - 1 and pno + 1 in pnos:
                np_ = doc[pno + 1]
                first_y = nxt[1] if nxt and nxt[0] == pno + 1 else FOOTER_Y
                body = [t for bb, t in lines_of(np_) if HEADER_Y < bb[1] < first_y - 2]
                if body and not any("עמוד ריק" in t for t in body):
                    yc = clip_to_sep(np_, HEADER_Y, first_y)
                    parts.append(pymupdf.Rect(X0, HEADER_Y + 2, X1, yc - 1))
                    part_pages.append(pno + 1)
                    warnings.append(f"{ch} q{n}: continues onto page {pno + 2}")
            files = []
            for k, (pp, r) in enumerate(zip(part_pages, parts)):
                fn = f"{exam_id}_{ch}_q{n:02d}" + (f"_{k}" if len(parts) > 1 else "") + ".webp"
                render(doc[pp], r, os.path.join(outdir, fn))
                files.append(fn)
            split = None
            res, why = split_options(doc[part_pages[-1]], parts[-1], exam_id, ch, n, outdir)
            if res:
                opts, stem_rect = res
                stem = []
                for k, (pp, r) in enumerate(zip(part_pages[:-1], parts[:-1])):
                    fn = f"{exam_id}_{ch}_q{n:02d}_s{k}.webp"
                    sz = render_trim(doc[pp], r, os.path.join(outdir, fn), keep_right=True)
                    if sz: stem.append([fn, *sz])
                fn = f"{exam_id}_{ch}_q{n:02d}_s{len(parts) - 1}.webp"
                if stem_rect.height > 4:
                    sz = render_trim(doc[part_pages[-1]], stem_rect, os.path.join(outdir, fn), keep_right=True)
                    if sz:
                        fl = flow_words(doc[part_pages[-1]], stem_rect, render_trim.last_offset) if len(parts) == 1 and ch.startswith("verbal") else None
                        stem.append([fn, *sz] + ([fl] if fl else []))
                if stem:
                    split = {"stem": stem, "opts": opts}
            else:
                warnings.append(f"{ch} q{n}: no option split ({why})")
            text = " ".join(doc[pp].get_text(clip=r) for pp, r in zip(part_pages, parts))
            questions.append({"exam": exam_id, "chapter": ch, "n": n, "type": qtype.get(n),
                              "images": files, "answer": keys.get(ch, {}).get(n), "page": pno + 1,
                              "text": re.sub(r"\s+", " ", text).strip(), "split": split})

        # groups with stimulus: sections reading/graph/table (header -> "השאלות"), instr (header -> first q)
        for i, m in enumerate(marks):
            kind = m[3]
            if kind == "section" and m[4][0] in ("reading", "graph", "table"):
                typ, rng = m[4]
                stop_kinds = ("qhead", "q")
            elif kind == "instr":
                typ, rng = "instructions", m[4]
                stop_kinds = ("q",)
            else:
                continue
            # find stop mark
            j = i + 1
            while j < len(marks) and marks[j][3] not in stop_kinds:
                j += 1
            if j >= len(marks):
                warnings.append(f"{ch} group {rng}: no end found")
                continue
            start_p, start_y = m[0], m[1]
            end_p, end_y = marks[j][0], marks[j][1]
            files = []
            for pp in range(start_p, end_p + 1):
                ya = start_y - 4 if pp == start_p else HEADER_Y + 2
                yb = end_y - 2 if pp == end_p else FOOTER_Y
                if yb - ya < 40:
                    continue
                fn = f"{exam_id}_{ch}_g{rng[0]:02d}-{rng[1]:02d}_{len(files)}.webp"
                render(doc[pp], pymupdf.Rect(X0, ya, X1, yb), os.path.join(outdir, fn))
                files.append(fn)
            groups.append({"exam": exam_id, "chapter": ch, "kind": typ, "range": list(rng), "images": files})

        found = sorted(q["n"] for q in questions if q["chapter"] == ch)
        expect = sorted(keys.get(ch, {}).keys())
        if found != expect:
            warnings.append(f"{ch}: found {found} expected {expect}")

    # writing task: page with "מטלת כתיבה" header and "הזמן המוקצב"
    writing = None
    for p in doc:
        t = p.get_text()
        if "מטלת כתיבה" in t and "הזמן המוקצב" in t:
            fn = f"{exam_id}_writing.webp"
            render(p, pymupdf.Rect(X0, HEADER_Y + 2, X1, FOOTER_Y), os.path.join(outdir, fn))
            writing = {"prompt": fn, "samples": []}
            break
    # sample essays
    if writing:
        for p in doc:
            t = p.get_text()
            if "דוגמה לחיבור" in t:
                fn = f"{exam_id}_essay_p{p.number + 1}.webp"
                render(p, pymupdf.Rect(X0, HEADER_Y + 2, X1, FOOTER_Y), os.path.join(outdir, fn))
                writing["samples"].append(fn)

    formula = None
    if formula_pages:
        formula = f"{exam_id}_formulas.webp"
        render(doc[formula_pages[0]], pymupdf.Rect(X0, HEADER_Y + 2, X1, FOOTER_Y), os.path.join(outdir, formula))
    meta = {"formulas": formula, "exam": exam_id, "questions": questions, "groups": groups, "writing": writing,
            "keys": keys, "warnings": warnings}
    with open(os.path.join(outdir, f"{exam_id}.json"), "w") as f:
        json.dump(meta, f, ensure_ascii=False, indent=1)
    print(exam_id, len(questions), "questions,", len(groups), "groups,", len(warnings), "warnings")
    for w in warnings:
        print("  !", w)

if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
