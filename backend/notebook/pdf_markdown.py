"""A PDF's text as Markdown, for the library's AI reading and search: paragraphs whole (a PDF stores lines, so its plain
text cuts sentences, names and NMR data at each line end), headings marked, tables as Markdown tables, and the page
headers, footers and page numbers left out. The AI reads such text far better (13/13 against 12/13 questions on three
ACS supporting-information files with the earlier reader).

Built on pdfminer.six (MIT), which gives each character's position, size and font; the layout is worked out here:
  lines   -> rows (lines side by side on one baseline: a table row, or a label and its text)
  rows    -> columns (a page set in two columns is read left column first)
  rows    -> paragraphs: a new one at a larger gap, an indented first line, after a short line that ends a sentence,
             or where the font size changes; lines joined, a line-end hyphen kept (chemical names: "tetrahydro-2H-
             thiopyran" broken after "2H-")
  headings: lines in a larger size than the text (#, ##, ###), or a bold line on its own that does not run into
             a paragraph ("General Procedure 3"); a bold run-in heading ("Methyl 4-nitrobenzoate (3). To a …") stays
             the start of its paragraph, as procedures are found by it.
Text inside figures (schemes, spectra) is left out; so are runs of short fragments (atom labels of a drawn scheme).

Scanned pages (an image and next to no text: old theses, printed procedures) are read by OCR when the server has
Tesseract (Apache licence; English and Portuguese by default, OCR_LANGUAGES): each page is drawn by pypdfium2
(BSD/Apache) at 300 dpi, Tesseract gives its words with their positions, and those go through the same layout as the
text of a PDF (rows, columns, paragraphs, line-end hyphens). OCR runs when most pages are scanned, or on request
(ocr='all'); a born-digital SI's pages of spectra are images too, and are not worth reading.
"""
import io
import os
import re
import shutil
import statistics
import subprocess
import tempfile
from collections import Counter
from concurrent.futures import ThreadPoolExecutor

OCR_DPI = 300
OCR_LANGUAGES = os.environ.get('OCR_LANGUAGES', 'eng+por')
OCR_MAX_PAGES = 500

LIGATURES = str.maketrans({'ﬀ': 'ff', 'ﬁ': 'fi', 'ﬂ': 'fl', 'ﬃ': 'ffi', 'ﬄ': 'ffl', 'ﬅ': 'st', '\xad': '', ' ': ' '})
PAGE_NUMBER = re.compile(r'^(?:page\s*)?(?:S\s?[-–]?\s?)?\d{1,4}(?:\s*(?:of|/)\s*\d{1,4}|\s+\d{1,4})?$', re.I)
SENTENCE_END = re.compile(r'[.:;!?)\]]$')


class Line:
    __slots__ = ('x0', 'x1', 'y0', 'y1', 'text', 'size', 'bold')

    def __init__(self, x0, x1, y0, y1, text, size, bold):
        self.x0, self.x1, self.y0, self.y1, self.text, self.size, self.bold = x0, x1, y0, y1, text, size, bold


def _lines(page):
    """The text lines of a page (outside figures): position, text, main font size, and whether it is all bold."""
    from pdfminer.layout import LTChar, LTTextBox, LTTextLine
    out = []

    def segment(items):
        chars = [c for c in items if isinstance(c, LTChar)]
        text = re.sub(r'\(cid:\d+\)', '', ''.join(c.get_text() for c in items)).translate(LIGATURES)
        text = re.sub(r'\s+', ' ', text).strip()
        text = re.sub(r'(?:\s?\.){4,}\s?', ' … ', text)                 # dot leaders of a table of contents
        if not text or not chars:
            return
        sizes = Counter(round(c.size * 2) / 2 for c in chars if c.get_text().strip())
        size = sizes.most_common(1)[0][0] if sizes else round(chars[0].size, 1)
        letters = [c for c in chars if c.get_text().isalpha()]
        bold = bool(letters) and sum(_is_bold(c.fontname) for c in letters) >= 0.9 * len(letters)
        out.append(Line(min(c.x0 for c in chars), max(c.x1 for c in chars), min(c.y0 for c in chars),
                        max(c.y1 for c in chars), text, size, bold))

    def take(line):
        """A line cut where its characters are far apart: the gutter between two columns, or table cells."""
        items, last = [], None
        for c in line:
            if isinstance(c, LTChar):
                if last is not None and c.x0 - last.x1 > 1.2 * max(c.size, 4) and c.get_text().strip():
                    segment(items)
                    items = []
                last = c
            items.append(c)
        segment(items)

    for item in page:
        if isinstance(item, LTTextBox):
            for line in item:
                if isinstance(line, LTTextLine):
                    take(line)
        elif isinstance(item, LTTextLine):
            take(item)
    return out


def _is_bold(fontname):
    name = fontname.split('+')[-1].lower()
    return any(w in name for w in ('bold', 'black', 'heavy', 'semibold', 'demi')) or name.endswith((',b', '-b', '.b'))


def _rows(lines):
    """Lines grouped into rows (side by side on one baseline), top to bottom; each row's cells left to right."""
    rows = []
    for ln in sorted(lines, key=lambda l: (-l.y1, l.x0)):
        h = max(ln.y1 - ln.y0, 1)
        for row in rows:
            r = row[0]
            overlap = min(r.y1, ln.y1) - max(r.y0, ln.y0)
            if overlap > 0.6 * min(h, max(r.y1 - r.y0, 1)):
                row.append(ln)
                break
        else:
            rows.append([ln])
    return [sorted(r, key=lambda l: l.x0) for r in rows]


def _key(row):
    """A row's text with its numbers as # (a running head is the same on each page but its page number)."""
    return re.sub(r'\s+', ' ', re.sub(r'\d+', '#', ' '.join(l.text for l in row))).strip().lower()


def _edge(rows):
    """The top two and bottom two rows of a page: where running heads, footers and page numbers are (by the text's
    extent, not the sheet's: a book page may be printed small on a large sheet)."""
    order = sorted(rows, key=lambda r: -r[0].y1)
    return order[:2] + order[-2:]


def _repeated(pages):
    """Texts that sit at the top or bottom of many pages (running heads, journal names, page numbers)."""
    seen = Counter()
    for height, rows in pages:
        seen.update({_key(r) for r in _edge(rows)})
    n = len(pages)
    return {t for t, c in seen.items() if n >= 3 and c >= max(3, 0.3 * n)}


def _layout(lines, width):
    """The page's rows in reading order, and whether it is set in two columns: then the left column is read before
    the right, between the full-width lines (titles, wide tables) that separate them."""
    mid = width / 2
    left = [l for l in lines if l.x1 < mid + 5 and l.x1 - l.x0 > 0.3 * width]
    right = [l for l in lines if l.x0 > mid - 5 and l.x1 - l.x0 > 0.3 * width]
    if len(left) < 5 or len(right) < 5:
        return _rows(lines), False
    wide_ids = {id(l) for l in lines if l.x0 < mid - 5 and l.x1 > mid + 5}
    wide = _rows([l for l in lines if id(l) in wide_ids])
    centre = [(r[0].y0 + r[0].y1) / 2 for r in wide]
    bands = [[] for _ in range(len(wide) + 1)]
    for l in lines:
        if id(l) not in wide_ids:
            y = (l.y0 + l.y1) / 2
            bands[sum(1 for c in centre if c > y)].append(l)
    out = []
    for k, band in enumerate(bands):
        out += _rows([l for l in band if (l.x0 + l.x1) / 2 < mid]) + _rows([l for l in band if (l.x0 + l.x1) / 2 >= mid])
        if k < len(wide):
            out.append(wide[k])
    return out, True


DRAWING = re.compile(r'(?:Ph|Me|Et|Pr|Bu|Bn|Bz|Boc|Cbz|Ts|Ms|Tf|Ac|TMS|TBS|Ar|[A-Z][a-z]?|\d|[\s()+\-–−=•·,])+')


def _is_drawing(text):
    """Atom and group labels of a drawn structure: "SO2Ph", "OMgCl", "Ph Me", "H"."""
    return len(text) <= 12 and DRAWING.fullmatch(text) is not None


def _is_fragment(text):
    return len(text) <= 6 or (len(text) <= 14 and ' ' not in text and not re.search(r'[a-z]{4}', text))


def _has_image(item):
    from pdfminer.layout import LTFigure, LTImage
    return isinstance(item, LTImage) or (isinstance(item, LTFigure) and any(_has_image(i) for i in item))


def ocr_available():
    return shutil.which('tesseract') is not None


def to_markdown(data, ocr=None, info=None):
    """The PDF (bytes) as Markdown text. ocr: None (never), 'auto' (the scanned pages, when most pages are scanned) or
    'all' (every scanned page). info, if given, gets pages, scanned (pages that look scanned) and ocr_pages."""
    from pdfminer.high_level import extract_pages
    from pdfminer.layout import LAParams
    params = LAParams(line_margin=0.3, char_margin=3.0, word_margin=0.15, boxes_flow=None)
    raw = []
    for page in extract_pages(io.BytesIO(data), laparams=params):
        lines = _lines(page)
        raw.append([page.height, page.width, lines, sum(len(l.text) for l in lines) < 30 and any(_has_image(i) for i in page)])
    scanned = [i for i, r in enumerate(raw) if r[3]]
    if info is not None:
        info.update(pages=len(raw), scanned=len(scanned), ocr_pages=0)
    if ocr and scanned and ocr_available() and (ocr == 'all' or len(scanned) >= 0.5 * len(raw)):
        sizes = Counter(l.size for r in raw for l in r[2] for _ in range(len(l.text)))
        normal = sizes.most_common(1)[0][0] if sizes else 10.0
        for i, lines in ocr_pages(data, scanned[:OCR_MAX_PAGES], normal).items():
            raw[i][2] = lines
        if info is not None:
            info['ocr_pages'] = min(len(scanned), OCR_MAX_PAGES)
    pages = []
    for height, width, lines, _scan in raw:
        rows, two = _layout(lines, width)
        pages.append((height, width, rows, two))
    return _markdown(pages)


def image_markdown(data, name):
    """A photo or scan (PNG, JPEG, TIFF) as Markdown, by OCR; '' without Tesseract."""
    if not ocr_available():
        return ''
    with tempfile.TemporaryDirectory() as tmp:
        path = os.path.join(tmp, 'page' + os.path.splitext(name)[1].lower())
        with open(path, 'wb') as f:
            f.write(data)
        lines, height, width = _tesseract(path)
    rows, two = _layout(lines, width)
    return _markdown([(height, width, rows, two)])


def ocr_pages(data, indices, normal=10.0):
    """{page index: lines} for the given pages, drawn by pypdfium2 and read by Tesseract, a few pages at once."""
    import pypdfium2 as pdfium
    workers = max(1, min(8, (os.cpu_count() or 2) // 2))
    out = {}
    pdf = pdfium.PdfDocument(data)
    try:
        with tempfile.TemporaryDirectory() as tmp, ThreadPoolExecutor(max_workers=workers) as pool:
            for start in range(0, len(indices), workers):      # a batch at a time: a drawn page is ~8 MB
                jobs = {}
                for i in indices[start:start + workers]:
                    page = pdf[i]
                    width, height = page.get_size()
                    path = os.path.join(tmp, f'{i}.pgm')
                    _write_pgm(path, page.render(scale=OCR_DPI / 72, grayscale=True))
                    page.close()
                    jobs[i] = pool.submit(_tesseract, path, height, width, normal)
                for i, job in jobs.items():
                    out[i] = job.result()[0]
                    os.remove(os.path.join(tmp, f'{i}.pgm'))
    finally:
        pdf.close()
    return out


def _write_pgm(path, bitmap):
    """A grayscale bitmap as a PGM file (which Tesseract reads; no imaging library needed)."""
    w, h, stride = bitmap.width, bitmap.height, bitmap.stride
    buf = bytes(bitmap.buffer)
    channels = stride // w if stride // w in (1, 3, 4) else 1
    with open(path, 'wb') as f:
        f.write(f'P5 {w} {h} 255\n'.encode())
        if channels == 1 and stride == w:
            f.write(buf)
        else:
            for y in range(h):
                row = buf[y * stride:y * stride + w * channels]
                f.write(row[::channels] if channels > 1 else row)


def _tesseract(path, height=None, width=None, normal=10.0):
    """The text lines Tesseract finds on a page image, in PDF points (from the top-left pixels it reports), and the
    page's height and width in points. Words it is unsure of (a line's mean confidence under 40) are left out; lines
    far apart on one baseline are cut into cells, as for a PDF. Sizes: the document's text size, larger for lines
    much taller than most (headings)."""
    run = subprocess.run(['tesseract', path, 'stdout', '-l', OCR_LANGUAGES, '--psm', '3', 'tsv'], capture_output=True,
                         text=True, encoding='utf-8', errors='replace', timeout=600, env={**os.environ, 'OMP_THREAD_LIMIT': '1'})
    if run.returncode:
        raise RuntimeError(f'tesseract: {run.stderr.strip()[-300:]}')
    px_w = px_h = None
    words = {}
    for row in run.stdout.splitlines()[1:]:
        c = row.split('\t')
        if len(c) < 12:
            continue
        if c[0] == '1':
            px_w, px_h = int(c[8]), int(c[9])
        elif c[0] == '5' and c[11].strip():
            words.setdefault((int(c[2]), int(c[3]), int(c[4])), []).append(
                (int(c[6]), int(c[7]), int(c[8]), int(c[9]), float(c[10]), c[11].strip()))
    if not px_w:
        return [], height or 792, width or 612
    width = width or px_w * 72 / OCR_DPI
    height = height or px_h * 72 / OCR_DPI
    sx, sy = width / px_w, height / px_h
    lines = []
    for ws in words.values():
        conf = sum(w[4] for w in ws) / len(ws)
        line = ' '.join(w[5] for w in ws)
        if (conf < 40
                or (len(ws) >= 3 and not re.search(r'[A-Za-zÀ-ÿ]{4}', line) and not re.search(r'\d[.,]\d', line)
                    and sum(ch.isdigit() for ch in line) < 0.3 * len(line))):        # (IR data are mostly digits)
            continue                                             # unsure, or the atom labels of a drawn structure
        ws.sort()
        tall = max(w[3] for w in ws)
        seg = [ws[0]]
        for w in ws[1:] + [None]:
            if w is not None and w[0] - (seg[-1][0] + seg[-1][2]) < 1.5 * tall:
                seg.append(w)
                continue
            text = _fix_ocr(' '.join(x[5] for x in seg).translate(LIGATURES))
            top, bottom = min(x[1] for x in seg), max(x[1] + x[3] for x in seg)
            lines.append(Line(seg[0][0] * sx, (seg[-1][0] + seg[-1][2]) * sx, height - bottom * sy, height - top * sy,
                              text, (bottom - top) * sy, False))
            if w is not None:
                seg = [w]
    if lines:
        med = statistics.median(l.size for l in lines)
        for l in lines:
            l.size = normal if l.size < 1.35 * med else round(normal * (1.4 if l.size < 2 * med else 1.8), 1)
    return lines, height, width


# Tesseract's usual misreadings of chemistry (subscripts and superscripts are small on a scan): measured on scans of
# ACS, Beilstein and Org. Synth. pages ("CDCls" 32 times, "CDCIs" 11, "'H NMR" 19, "ºC NMR"/"SC NMR" 8 …).
OCR_FIXES = [
    (r'\bCDC[lI1|][s3:;,]?(?![A-Za-z0-9])', 'CDCl3'), (r'\bCHC[lI1|][s3:;,](?![A-Za-z0-9])', 'CHCl3'),
    (r'\bCH[,2z]C[lI1|][,2z](?![A-Za-z0-9])', 'CH2Cl2'), (r'\b(?:DMSO|dmso)[-–]d[eé6](?![A-Za-z0-9])', 'DMSO-d6'),
    (r'(?<![\w])(?:[\'‘’`!|]1?|1)H NMR', '1H NMR'), (r'(?<![\w\d])(?:[\'‘’`]*[°ºS]+|[\'‘’`]+|\(°)?C NMR', '13C NMR'),
    (r'(?<![\w\d])[\'‘’`°º]+F NMR', '19F NMR'), (r'(?<![\w\d])[\'‘’`°º]+P NMR', '31P NMR'),
    (r'\bMgSO[,.;4]?(?=[\s,).;]|$)', 'MgSO4'), (r'\bNa[,2z]SO[,.;4]?(?=[\s,).;]|$)', 'Na2SO4'),
    (r'\bNaHCO[,.;s3]?(?=[\s,).;]|$)', 'NaHCO3'), (r'\bK[,2z]CO[,.;s3](?=[\s,).;]|$)', 'K2CO3'),
    (r'\bCs[,2z]CO[,.;s3](?=[\s,).;]|$)', 'Cs2CO3'), (r'\bEt[,2z]O\b', 'Et2O'), (r'\bEt[s3]N\b', 'Et3N'),
    (r'(\d) ?[*º˚]C\b', r'\1 °C'), (r'\bNH[s4]Cl\b', 'NH4Cl'),
    (r'(?<=[a-z][a-km-z]y)!(?=[\s),\-\]]|$)', 'l'),                  # "Buty!", "pheny!": the l of -yl read as "!"
]


def _fix_ocr(text):
    for pattern, repl in OCR_FIXES:
        text = re.sub(pattern, repl, text)
    return text


def _markdown(pages):
    """Markdown from laid-out pages: (height, width, rows, two columns)."""
    repeated = _repeated([(h, rows) for h, _w, rows, _t in pages])

    weights = Counter()
    for _h, _w, rows, _t in pages:
        for row in rows:
            for l in row:
                weights[l.size] += len(l.text)
    body = weights.most_common(1)[0][0] if weights else 10
    big = sorted({s for s, c in weights.items() if s >= body * 1.15 and c >= 15}, reverse=True)
    level = {s: min(i + 1, 3) for i, s in enumerate(big)}

    blocks = []                                                  # ('p' | 'h1'.. | 'table', text or rows)
    para, table, prev = [], [], None                             # a paragraph may go on over a page break

    def end_para():
        if para:
            blocks.append(('p', _join(para)))
            para.clear()

    def end_table():
        if len(table) >= 2:
            blocks.append(('table', [list(t) for t in table]))
        elif table:                                              # one row: a label and its text
            blocks.append(('p', ' '.join(table[0])))
        table.clear()

    for height, width, rows, two in pages:
        edge = {id(r) for r in _edge(rows)}
        rows = [r for r in rows if not (
            id(r) in edge
            and (_key(r) in repeated
                 or all(PAGE_NUMBER.match(l.text) for l in r)))]
        # runs of short fragments: atom labels and numbers of a scheme drawn on the page
        keep, i = [], 0
        while i < len(rows):
            j = i
            while j < len(rows) and all(_is_fragment(l.text) or _is_drawing(l.text) for l in rows[j]):
                j += 1
            drawn = sum(all(_is_drawing(l.text) for l in r) for r in rows[i:j])
            if j - i >= 4 or (j - i >= 2 and drawn >= 2):
                i = j
                continue
            keep.append(rows[i])
            i += 1
        rows = keep
        gaps = [rows[k][0].y1 - rows[k + 1][0].y1 for k in range(len(rows) - 1) if 0 < rows[k][0].y1 - rows[k + 1][0].y1 < 3 * body]
        pitch = statistics.median(gaps) if gaps else body * 1.2
        mid = width / 2
        sides = {}                                               # (left edge, right edge) of each column
        for side in (False, True):
            members = [r[0] for r in rows if len(r) == 1 and (not two or ((r[0].x0 + r[0].x1) / 2 >= mid) == side)]
            sides[side] = (min((l.x0 for l in members), default=0), max((l.x1 for l in members), default=width))
        first = True
        for row in rows:
            page_start, first = first, False
            cells = _cells(row, body)
            if len(cells) >= 2:
                end_para()
                table.append(cells)
                prev = None
                continue
            end_table()
            ln = row[0] if len(row) == 1 else Line(row[0].x0, row[-1].x1, min(l.y0 for l in row), max(l.y1 for l in row),
                                                   ' '.join(l.text for l in row), row[0].size, all(l.bold for l in row))
            if ln.size in level:
                end_para()
                if blocks and blocks[-1][0] == f'h{level[ln.size]}' and prev is not None and prev.size == ln.size:
                    blocks[-1] = (blocks[-1][0], blocks[-1][1] + ' ' + ln.text)      # a heading on two lines
                else:
                    blocks.append((f'h{level[ln.size]}', ln.text))
                prev = ln
                continue
            if prev is None:
                new = True
            else:
                col_left, col_right = sides[two and (ln.x0 + ln.x1) / 2 >= mid]
                gap = prev.y0 - ln.y1
                if gap < -2 * pitch and not page_start:          # the top of the next column: goes on like a new page
                    page_start = True
            if prev is None:
                pass
            elif page_start:                                     # the paragraph of the last page goes on unless …
                new = (bool(SENTENCE_END.search(prev.text)) or abs(ln.size - prev.size) >= 1 or ln.x0 - col_left > 8
                       or ln.bold != prev.bold)
            else:
                new = (gap > 0.9 * pitch                                         # a blank line between
                       or abs(ln.size - prev.size) >= 1                          # another size
                       or (ln.x0 - prev.x0 > 8 and ln.x0 - col_left > 8)         # an indented first line
                       or (prev.x1 < col_right - 0.15 * (col_right - col_left) and SENTENCE_END.search(prev.text)
                           and not (prev.bold and not ln.bold)))                 # but a run-in heading goes on
            if new:
                end_para()
            if (ln.bold and prev is not None and prev.bold and blocks and blocks[-1][0] == 'h3' and not para
                    and not page_start and prev.y0 - ln.y1 < 0.9 * pitch):
                blocks[-1] = ('h3', _join([blocks[-1][1], ln.text]))           # its second line
                prev = ln
                continue
            if ln.bold and len(ln.text) < 90 and not SENTENCE_END.search(ln.text) and not ln.text.endswith(('-', ',', '(')) and not para:
                blocks.append(('h3', ln.text))                   # a bold line on its own: a sub-heading
                prev = ln
                continue
            para.append(ln.text)
            prev = ln
        end_table()
    end_para()

    out = []
    for kind, value in blocks:
        if kind == 'p':
            out.append(value)
        elif kind == 'table':
            n = max(len(r) for r in value)
            rows = [r + [''] * (n - len(r)) for r in value]
            out.append('\n'.join(['| ' + ' | '.join(c.replace('|', '/') for c in rows[0]) + ' |', '|' + ' --- |' * n]
                                 + ['| ' + ' | '.join(c.replace('|', '/') for c in r) + ' |' for r in rows[1:]]))
        else:
            out.append('#' * int(kind[1]) + ' ' + value)
    return _dehyphenate('\n\n'.join(out)) + '\n'


KEEP_HYPHEN = {'tert', 'sec', 'iso', 'neo', 'cis', 'trans', 'endo', 'exo', 'syn', 'anti', 'meso', 'ortho', 'meta', 'para',
               'bis', 'tris', 'non', 'self', 'well', 'one', 'two', 'three', 'four', 'semi', 'pre', 'post', 'co', 'de', 're'}


def _dehyphenate(text):
    """A word broken at a line end ("reac-" + "tion") made whole again, unless the document writes it with the hyphen
    elsewhere, or the part before it is a prefix that keeps one (tert-, trans-, bis-); in names with numbers or
    brackets ("tetrahydro-2H-" + "thiopyran") the hyphen always stays, as _join leaves a mark only between letters."""
    whole = Counter(re.findall(r'[A-Za-z]{4,}', re.sub(r'[A-Za-z]+-\x00[a-z]+', ' ', text)))   # not the broken words

    def fix(m):
        a, b = m.group(1), m.group(2)
        if a.lower() in KEEP_HYPHEN or f'{a}-{b}' in text or (whole[a + b] == 0 and whole[a] + whole[b] >= 2 and len(a) >= 4 and len(b) >= 4):
            return f'{a}-{b}'
        return a + b
    return re.sub(r'([A-Za-z]+)-\x00([a-z]+)', fix, text).replace('\x00', '')


def _cells(row, body):
    """A row's cells: lines far apart on one baseline are separate cells; close ones (a superscript, a word split by
    the PDF) are one."""
    cells, last = [], None
    for l in row:
        if last is not None and l.x0 - last.x1 < 1.5 * body:
            cells[-1] += ('' if l.x0 - last.x1 < 0.15 * body else ' ') + l.text
        else:
            cells.append(l.text)
        last = l
    return cells


def _join(lines):
    """Lines of one paragraph as one: a line-end hyphen is kept and joined without a space (in chemistry it is
    usually part of a name: "2-" + "methyl-…"); other lines joined with a space."""
    text = lines[0]
    for ln in lines[1:]:
        if text.endswith('-') and not text.endswith(' -') and ln[:1] not in (' ', ''):
            text += ('\x00' if re.search(r'[a-z]-$', text) and ln[:1].islower() else '') + ln      # see _dehyphenate
        else:
            text += ' ' + ln
    return text
