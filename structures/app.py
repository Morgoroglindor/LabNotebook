"""The structure reader: drawn chemical structures in a PDF, read into SMILES (MolScribe, MIT licence; runs on the CPU).

POST /read   multipart: file (a PDF), names (JSON list of the compound names / labels wanted)
             -> {structures: [{page, box, smiles, drawn, inchikey, formula, drawn_formula, confidence, near, picture}]}
             (smiles / formula: the neutral compound; drawn: as the figure draws it, an ion perhaps)
POST /formula {smiles: [...]} -> {formulas: [...]}
GET  /health -> {ok: true}

Only the pages that print one of the names are looked at (a 200-page thesis is not read whole). On each, the drawings
are found as islands of ink once the page's prose is whitened (pdfium knows where its words are; atom labels such as
O, NH, HO, Br, CO2H stay), each is cropped and read by MolScribe, and the words printed around it are kept (pdfium's
text, or Tesseract's for a figure that is a picture), so the notebook can tell which drawing is "BeetBlue" or "3a".
Nothing leaves the server.
"""
import base64
import io
import json
import math
import os
import re
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import cv2
import numpy as np
import pypdfium2 as pdfium
import pytesseract
from PIL import Image
from rdkit import Chem, RDLogger
from rdkit.Chem import rdMolDescriptors

RDLogger.DisableLog('rdApp.*')
SCALE = 2.5                                   # 180 dpi
MAX_PAGES, MAX_CROPS = 20, 80
ATOMISH = re.compile(r'^(?:[A-Z][a-z]?\d*){1,4}[+\-−]?$|^[A-Z][a-z]?\d?[A-Z]?[a-z]?\d?$')   # O, OH, HO, NH2, CO2H, Br, OMe
_model, _lock = None, threading.Lock()


def model():
    global _model
    with _lock:
        if _model is None:
            import torch
            from molscribe import MolScribe
            torch.set_num_threads(max(1, (os.cpu_count() or 2) - 1))
            _model = MolScribe(os.environ.get('MOLSCRIBE_MODEL', '/models/swin_base_char_aux_1m680k.pth'), device=torch.device('cpu'))
        return _model


def words(page, scale):
    """The page's words with their boxes in pixels: [(text, x0, y0, x1, y1)] (pdfium's text layer)."""
    tp = page.get_textpage()
    h = page.get_height()
    out, cur, box = [], '', None
    for i in range(tp.count_chars()):
        ch = tp.get_text_range(i, 1)
        try:
            l, b, r, t = tp.get_charbox(i)
        except Exception:
            continue
        if ch.isspace() or not ch:
            if cur:
                out.append((cur, *box))
            cur, box = '', None
            continue
        x0, y0, x1, y1 = l * scale, (h - t) * scale, r * scale, (h - b) * scale
        if cur and box and (x0 - box[2] > 8 or abs(y0 - box[1]) > 6):
            out.append((cur, *box))
            cur, box = '', None
        cur += ch
        box = [x0, y0, x1, y1] if box is None else [min(box[0], x0), min(box[1], y0), max(box[2], x1), max(box[3], y1)]
    if cur:
        out.append((cur, *box))
    tp.close()
    return out


def islands(gray, prose):
    """The drawings of a page: boxes of ink left once its prose is whitened, the size and sparseness of a structure."""
    ink = (gray < 190).astype(np.uint8)
    for _w, x0, y0, x1, y1 in prose:
        ink[max(0, int(y0) - 2):int(y1) + 3, max(0, int(x0) - 2):int(x1) + 3] = 0
    grown = cv2.dilate(ink, np.ones((15, 15), np.uint8))
    n, _lab, stats, _c = cv2.connectedComponentsWithStats(grown, connectivity=8)
    H, W = gray.shape
    out = []
    for i in range(1, n):
        x, y, w, h, _a = stats[i]
        if not (70 <= w <= W * 0.6 and 60 <= h <= H * 0.45) or max(w / h, h / w) > 5:
            continue
        density = ink[y:y + h, x:x + w].mean()
        if 0.01 <= density <= 0.2:
            out.append((x, y, w, h))
    return out


HI = 5.0                                      # 360 dpi: for reading the small labels of a figure that is a picture


def tight(t):
    return re.sub(r'[\s\-‐–’\']+', '', t.lower())


def ocr_words(page_hi, X0, Y0, X1, Y1):
    """The words Tesseract reads in a region (given in SCALE pixels) of the page rendered at HI: [(text, x0, y0, x1, y1)]
    in SCALE pixels."""
    f = HI / SCALE
    H, W = page_hi.shape
    crop = page_hi[max(0, int(Y0 * f)):min(H, int(Y1 * f)), max(0, int(X0 * f)):min(W, int(X1 * f))]
    if crop.size == 0:
        return []
    try:
        d = pytesseract.image_to_data(Image.fromarray(crop), config='--psm 11', output_type=pytesseract.Output.DICT)
    except Exception:
        return []
    ox, oy = max(0, int(X0 * f)), max(0, int(Y0 * f))
    return [(t, (ox + l) / f, (oy + tp) / f, (ox + l + w) / f, (oy + tp + h) / f)
            for t, l, tp, w, h in zip(d['text'], d['left'], d['top'], d['width'], d['height']) if t.strip()]


def labels(box, words_near, wanted):
    """How far each wanted name stands from a drawing, in drawing sizes (0: on it): {name: distance}. A name may run
    over a few words ("betalamic acid") and OCR may slip a letter ("0xiBeet")."""
    from difflib import SequenceMatcher
    x, y, w, h = box
    size = max(w, h)
    out = {}
    for name in wanted:
        want = tight(name)
        if len(want) < 2:
            continue
        for i in range(len(words_near)):
            text, a, b, c, d = words_near[i]
            joined, j = tight(text), i
            while len(joined) < len(want) and j + 1 < len(words_near) and j - i < 3:
                j += 1
                joined += tight(words_near[j][0])
                a, b = min(a, words_near[j][1]), min(b, words_near[j][2])
                c, d = max(c, words_near[j][3]), max(d, words_near[j][4])
            head = joined[:len(want)]
            exact = head == want and (len(joined) == len(want) or not joined[len(want)].isalpha())
            close = len(want) >= 6 and SequenceMatcher(None, head, want).ratio() >= 0.85
            if exact or close:
                cx, cy = (a + c) / 2, (b + d) / 2
                dist = math.hypot(max(x - cx, 0, cx - (x + w)), max(y - cy, 0, cy - (y + h))) / size
                out[name] = round(min(out.get(name, 9), dist), 3)
    return out


CAPTION = re.compile(r'^(?:Fig(?:ure|ura)?|Scheme|Esquema|Chart)\.?$', re.I)


def caption_below(box, all_words):
    """The caption of the figure a drawing is in: the first "Figure 6." / "Figura 6." / "Scheme 2" below it on the page,
    up to 80 words (its names may list the drawings in order: "… de Pyr-Bx, Ala-Bx, Phe-Bx …")."""
    x, y, w, h = box
    for k, wd in enumerate(all_words):
        if wd[2] > y + h and CAPTION.match(wd[0]) and k + 1 < len(all_words) and re.match(r'^S?\d+[.:]?$', all_words[k + 1][0]):
            return ' '.join(t[0] for t in all_words[k:k + 80])
    return ''


def near_words(box, all_words, page_hi):
    """The words printed on and around a drawing (its label is usually just below it): pdfium's text, or Tesseract's
    for a figure that is a picture. [(text, x0, y0, x1, y1)]"""
    x, y, w, h = box
    X0, Y0, X1, Y1 = x - 0.3 * w, y - 0.25 * h, x + 1.3 * w, y + h + max(60, 0.45 * h)
    got = [wd for wd in all_words if wd[1] < X1 and wd[3] > X0 and wd[2] < Y1 and wd[4] > Y0]
    if len(' '.join(wd[0] for wd in got)) < 3:
        got = ocr_words(page_hi(), X0, Y0, X1, Y1)
    return got


def read(data, names):
    pdf = pdfium.PdfDocument(data)
    wanted = [n.lower() for n in names if n]
    # the pages to look at: those with a figure (a picture, or many drawn lines) that name the most wanted compounds; a
    # thesis names them all in its abstract and introduction too, where nothing is drawn
    scored = []
    for i in range(len(pdf)):
        page = pdf[i]
        text = page.get_textpage().get_text_bounded().lower()
        compact = re.sub(r'\s+', '', text)
        named = sum(1 for n in wanted if n in text or re.sub(r'\s+', '', n) in compact)
        kinds = [o.type for o in page.get_objects()]
        figure = kinds.count(pdfium.raw.FPDF_PAGEOBJ_IMAGE) > 0 or kinds.count(pdfium.raw.FPDF_PAGEOBJ_PATH) > 40
        # a caption that names them ("Figura 6. … de Pyr-Bx, Ala-Bx …") says the drawings are of them
        captions = ' '.join(m.group(0) for m in re.finditer(r'(?:fig(?:ura|ure)?|esquema|scheme)\.?\s*s?\d+[.:].{0,500}', text))
        in_caption = sum(1 for n in wanted if n in captions)
        # a caption that speaks of structures or a synthesis: its figure draws them ("Figura 5. Semissíntese de
        # betaxantinas … e estruturas das betaxantinas obtidas")
        if re.search(r'estrutura|structure|estructura|s[ií]ntese|s[ií]ntesis|synthesis|scheme|esquema', captions):
            in_caption += 3
        if named and figure:
            scored.append((-(named + 3 * in_caption), i))
    pages = sorted(i for _n, i in sorted(scored)[:MAX_PAGES])
    if not pages:                                              # names only inside pictures: the first pages with figures
        pages = list(range(min(len(pdf), MAX_PAGES)))
    crops = []
    for i in pages[:MAX_PAGES]:
        page = pdf[i]
        img = page.render(scale=SCALE).to_pil().convert('L')
        gray = np.array(img)
        ws = words(page, SCALE)
        hi = {}
        def page_hi(page=page, hi=hi):                     # the page at HI, rendered once and only when OCR is needed
            if 'img' not in hi:
                hi['img'] = np.array(page.render(scale=HI).to_pil().convert('L'))
            return hi['img']
        prose = [w for w in ws if not ATOMISH.match(w[0])]
        for box in islands(gray, prose):
            x, y, w, h = box
            pad = 8
            crop = img.crop((max(0, x - pad), max(0, y - pad), x + w + pad, y + h + pad))
            around = near_words(box, ws, page_hi)
            crops.append(dict(page=i + 1, box=[int(v) for v in box], image=crop, near=' '.join(wd[0] for wd in around)[:400],
                              labels=labels(box, around, names), caption=caption_below(box, ws)))
        if len(crops) >= MAX_CROPS:
            break
    crops = crops[:MAX_CROPS]
    if not crops:
        return []
    preds = model().predict_images([np.array(c['image'].convert('RGB')) for c in crops], return_confidence=True)
    out = []
    for c, p in zip(crops, preds):
        confidence = float(p.get('confidence') or 0)
        if confidence < 0.3:
            continue
        buf = io.BytesIO()
        c['image'].thumbnail((520, 360))
        c['image'].save(buf, 'PNG')
        picture = 'data:image/png;base64,' + base64.b64encode(buf.getvalue()).decode()
        for mol in molecules(p.get('smiles') or ''):        # a scheme's crop may hold several: each on its own
            drawn = Chem.MolToSmiles(mol)
            neutral = uncharged(mol)
            out.append(dict(page=c['page'], box=c['box'], smiles=Chem.MolToSmiles(neutral), drawn=drawn,
                            inchikey=Chem.MolToInchiKey(neutral) or '', formula=rdMolDescriptors.CalcMolFormula(neutral),
                            drawn_formula=rdMolDescriptors.CalcMolFormula(mol), confidence=round(confidence, 3),
                            near=c['near'], labels=c['labels'], caption=c['caption'], picture=picture))
    return out


ORGANIC = {'C', 'H', 'N', 'O', 'S', 'P', 'F', 'Cl', 'Br', 'I', 'B', 'Si', 'Se'}


def molecules(smiles):
    """The molecules MolScribe read in one crop, as RDKit molecules: each fragment on its own, without counter-ions
    (Cl⁻, Na⁺) and without readings that cannot be right: an R group (*), a metal or noble gas where a label was
    misread (Re, Tc), an O–O bond where "⁻O₂C" lost its charge, fewer than five heavy atoms."""
    mol = Chem.MolFromSmiles(smiles)
    if mol is None:
        return []
    out = []
    for frag in Chem.GetMolFrags(mol, asMols=True, sanitizeFrags=True):
        for atom in frag.GetAtoms():
            atom.SetIsotope(0)                               # "[18N]": a number of the drawing read into the atom
        els = {a.GetSymbol() for a in frag.GetAtoms()}
        if frag.GetNumHeavyAtoms() < 5 or 'C' not in els:
            continue                                         # a counter-ion, a stray label
        if '*' in els or not els <= ORGANIC:
            return []                                        # one misread atom spoils the crop's reading
        if any(b.GetBeginAtom().GetSymbol() == 'O' and b.GetEndAtom().GetSymbol() == 'O' for b in frag.GetBonds()):
            return []
        if any(at.GetChiralTag() not in (Chem.ChiralType.CHI_UNSPECIFIED, Chem.ChiralType.CHI_TETRAHEDRAL_CW,
                                         Chem.ChiralType.CHI_TETRAHEDRAL_CCW) for at in frag.GetAtoms()):
            return []                                        # "[S@SP3]": square-planar sulfur, a misreading
        if not frag.GetRingInfo().NumRings() and els <= {'C', 'H'}:
            continue                                         # a bare carbon chain: the line of a plot, not a molecule
        out.append(frag)
    return out


def uncharged(mol):
    """The molecule as one would weigh it: a drawn cation or carboxylate given back its proton (BeetBlue drawn as its
    iminium ion -> the neutral compound); a real zwitterion (a nitrone N⁺–O⁻) stays as it is."""
    from rdkit.Chem.MolStandardize import rdMolStandardize
    try:
        m = rdMolStandardize.Uncharger().uncharge(Chem.Mol(mol))
    except Exception:
        return mol
    if Chem.GetFormalCharge(m) > 0:                          # still a cation: its acidic proton goes (a salt's HCl)
        rw = Chem.RWMol(m)
        for atom in rw.GetAtoms():                           # an N-hydroxy iminium -> the nitrone N+-O- (OxiBeet·HCl)
            if atom.GetSymbol() == 'O' and atom.GetTotalNumHs() == 1 and atom.GetFormalCharge() == 0 and \
                    any(n.GetFormalCharge() > 0 for n in atom.GetNeighbors()):
                atom.SetFormalCharge(-1)
                atom.SetNumExplicitHs(0)
                atom.SetNoImplicit(True)
                break
        try:
            Chem.SanitizeMol(rw)
            m = rw.GetMol()
        except Exception:
            pass
    return m


def formulas(smiles_list):
    """The molecular formula of each SMILES ('' for one RDKit cannot read)."""
    out = []
    for s in smiles_list:
        m = Chem.MolFromSmiles(s or '')
        out.append(rdMolDescriptors.CalcMolFormula(m) if m else '')
    return out


def form_parts(body, ctype):
    """The fields of a multipart/form-data body: {name: bytes}."""
    boundary = re.search(r'boundary=([^;]+)', ctype).group(1).strip('"').encode()
    parts = {}
    for part in body.split(b'--' + boundary):
        head, _, value = part.partition(b'\r\n\r\n')
        m = re.search(rb'name="([^"]+)"', head)
        if m:
            parts[m.group(1).decode()] = value[:-2] if value.endswith(b'\r\n') else value
    return parts


class Handler(BaseHTTPRequestHandler):
    def _send(self, code, obj):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        self._send(200, {'ok': True}) if self.path == '/health' else self._send(404, {})

    def do_POST(self):
        if self.path == '/formula':                              # {smiles: [...]} -> {formulas: [...]}
            try:
                n = int(self.headers.get('Content-Length', 0))
                return self._send(200, {'formulas': formulas(json.loads(self.rfile.read(min(n, 1_000_000)) or b'{}').get('smiles', [])[:200])})
            except Exception as e:
                return self._send(400, {'error': str(e)[:300]})
        if self.path != '/read':
            return self._send(404, {})
        try:
            n = int(self.headers.get('Content-Length', 0))
            if n > 200 * 1024 * 1024:
                return self._send(413, {'error': 'too large'})
            parts = form_parts(self.rfile.read(n), self.headers.get('Content-Type', ''))
            names = json.loads(parts.get('names', b'[]') or b'[]')
            self._send(200, {'structures': read(parts['file'], names)})
        except Exception as e:
            self._send(500, {'error': str(e)[:300]})

    def log_message(self, fmt, *args):
        print('structures:', fmt % args, flush=True)


if __name__ == '__main__':
    ThreadingHTTPServer(('0.0.0.0', int(os.environ.get('PORT', '8010'))), Handler).serve_forever()
