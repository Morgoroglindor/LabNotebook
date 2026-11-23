"""Structures read from a paper's figures, for its compounds whose names OPSIN cannot read (betalamic acid, BeetBlue).

The structure reader (structures/, an optional service on the same server: MolScribe, MIT licence) finds the drawn
structures on the pages that name those compounds and reads each into a SMILES, with the words printed next to it. Here
each compound is matched to the drawing its name (or its label, "3a") stands next to, and checked against the paper's
own numbers: the formula or HRMS a procedure gives ("calcd for C15H17N2O4+ [M+H]+ 289.1183"). What passes becomes a
suggestion (KnownStructure, accepted=False) with the crop it was read from; a person accepts it or not. A drawing
whose formula contradicts the paper is dropped, not suggested.
"""
import json
import logging
import re
import threading
import urllib.request
import uuid

from django.db import close_old_connections

log = logging.getLogger('notebook')
ELEMENT = re.compile(r'([A-Z][a-z]?)(\d*)')
# "calcd for", "calculated for", "calculado para", and "lated for": the same, its first letters lost to the column beside
CALCD = re.compile(r'(?:\bcalc(?:ulate)?d\.?|\bcalc\.|\bcalculado|\blated)\s*(?:for|para)\s*:?\s*\[?\s*((?:[A-Z][a-z]?\s*\d*\s*){2,})\]?\s*([+\-−]?)', re.I)
MZ = re.compile(r'(\d{2,4}\.\d{3,5})')


def counts(formula):
    """{'C': 15, 'H': 17, ...} of a formula written "C15H17N2O4" or "C 15 H 17 N 2 O 4"."""
    out = {}
    for el, n in ELEMENT.findall(re.sub(r'\s+', '', formula)):
        out[el] = out.get(el, 0) + (int(n) if n else 1)
    return out


def formulas_near(text, name, label=''):
    """The formulas the paper gives for a compound: in its procedure, after "calcd for" (an HRMS) or "Anal. calcd".
    [(counts, charge sign: '+', '-' or '' when it does not say)]."""
    out = []
    for m in CALCD.finditer(text):
        c = counts(m.group(1))
        if c.get('C'):
            after = text[m.end():m.end() + 30]
            sign = m.group(2).replace('−', '-') or ('+' if re.search(r'\[M\s*\+', after) else '-' if re.search(r'\[M\s*-', after) else '')
            out.append((c, sign))
    return out


FORMULA_AFTER = r'\W{0,12}((?:[A-Z][a-z]?\d*){3,})\s*([+\-−]?)'


def formulas_beside(text, names):
    """The formulas the text prints right after a compound's name, anywhere (a table of HRMS: "| Ala-Bx | C12H15N2O6+
    283,0925 |"): [(counts, charge sign)]."""
    out = []
    flat = re.sub(r'\s+', ' ', text or '')
    for name in names:
        if not name or len(name) < 2:
            continue
        for m in re.finditer(r'(?<![\w-])' + re.escape(name) + FORMULA_AFTER, flat):
            c = counts(m.group(1))
            if c.get('C') and c.get('H'):
                out.append((c, m.group(2).replace('−', '-')))
    return out


def by_caption(found, wanted):
    """Drawings no name stands beside, paired with the names their figure's caption lists in the same order ("Figura 6.
    … de Pyr-Bx, Ala-Bx, Phe-Bx, DOPA-Bx, DA-Bx e Trp-Bx" under six drawings in a row): only where the counts agree,
    and marked, so that such a pairing counts only when a formula of the paper confirms it."""
    groups = {}
    for s in found:
        if not s.get('labels') and s.get('caption'):
            groups.setdefault((s['page'], s['caption']), []).append(s)
    for (_page, caption), group in groups.items():
        tight_caption = _tight(caption)
        named = sorted({(tight_caption.find(_tight(n)), n) for n in wanted if _tight(n) and _tight(n) in tight_caption})
        names = [n for _i, n in named]
        boxes = {}                                               # one drawing per box: a crop with two molecules is one place
        for s in group:
            boxes.setdefault(tuple(s['box']), []).append(s)
        if len(names) != len(boxes) or len(names) < 2:
            continue
        rows = sorted(boxes, key=lambda b: (round((b[1] + b[3] / 2) / max(1, b[3])), b[0]))   # rows, then left to right
        for name, box in zip(names, rows):
            for s in boxes[box]:
                s['labels'], s['by_caption'] = {name: 0.5}, True


def matches(structure, given):
    """Whether a structure's formula is one the paper gives: the molecule itself, or its ion ([M+H]+, [M-H]-, [M+Na]+)."""
    s = counts(structure)
    for c, sign in given:
        variants = [dict(s)]
        ions = {'+': (('H', 1), ('Na', 1), ('K', 1)), '-': (('H', -1),)}.get(sign, (('H', 1), ('H', -1), ('Na', 1), ('K', 1)))
        for add, n in ions:
            v = dict(s)
            v[add] = v.get(add, 0) + n
            variants.append({k: x for k, x in v.items() if x})
        if any(v == c for v in variants):
            return True
    return False


def _post(url, data, names):
    """The reader's answer for a PDF: {structures: [{page, smiles, formula, confidence, near, picture}]}."""
    boundary = uuid.uuid4().hex
    body = (f'--{boundary}\r\nContent-Disposition: form-data; name="names"\r\n\r\n{json.dumps(names)}\r\n'
            f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="doc.pdf"\r\nContent-Type: application/pdf\r\n\r\n').encode() \
        + data + f'\r\n--{boundary}--\r\n'.encode()
    req = urllib.request.Request(url + '/read', data=body, headers={'Content-Type': f'multipart/form-data; boundary={boundary}'})
    with urllib.request.urlopen(req, timeout=1800) as r:
        return json.load(r)


def _formulas(url, smiles):
    """The molecular formulas of SMILES, from the structure reader's RDKit (the notebook's server has none)."""
    req = urllib.request.Request(url + '/formula', data=json.dumps({'smiles': smiles}).encode(), headers={'Content-Type': 'application/json'})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.load(r).get('formulas', [])


def _tight(t):
    return re.sub(r'[\s\-‐–]+', '', (t or '').lower())


from .known import COMMON_REAGENT  # noqa: E402  (shared with the Library's list)


def targets(doc):
    """The compounds of a document without a structure: {name: {label, text, reactants}}. A procedure's HRMS is its
    product's, and so is the reaction that makes it: only a product is checked against its text and its reactants'
    structures (SMILES)."""
    from .ai_local import LABEL
    from .known import is_compound, makes_compounds
    out = {}
    from .ai_local import _products
    for p in (doc.extracted or {}).get('procedures', []):
        if p.get('checked') is False or not makes_compounds(p):
            continue
        # "Pro-Bx e Pyr-Bx", "DA-Bx, DOPA-Bx e Tyr-Bx": each on its own
        comps = [{**c, 'name': n} for c in p.get('compounds', []) for n in _products((c.get('name') or '').strip()) or ['']]
        for c in comps:
            name = (c.get('name') or '').strip()
            # common reagents and solvents are written over arrows, not drawn: "TFA" names no drawing beside it (the
            # model's roles are not relied on: it calls betaxanthins "solvents")
            if (name and not c.get('smiles') and is_compound(name, p) and name not in out
                    and not COMMON_REAGENT.fullmatch(re.sub(r'\s*\([^)]*\)\s*$|\s+\d+(?:[.,]\d+)?\s*%$|\s+conc\w*\.?$', '', name).strip())):
                product = c.get('role') == 'product'
                lab = re.search(r'\((' + LABEL + r')\)', c.get('name', '') + ' ' + (p.get('title', '') if product else ''))
                out[name] = dict(label=lab.group(1) if lab else '', text=(p.get('text') or '') if product else '',
                                 aliases=aliases(doc.text or '', name), product=product,
                                 reactants=[dict(name=x.get('name', ''), smiles=x.get('smiles', '')) for x in p.get('compounds', [])
                                            if product and x.get('role') in ('reactant', 'reagent')][:4])
    return out


def aliases(text, name):
    """Other names the paper gives a compound, where it defines them: "betalamic acid (HBt)", "HBt (betalamic
    acid)", "OxiBeet (3)"; its figures may label it by them."""
    if len(name) < 3:
        return []
    flat = re.sub(r'\s+', ' ', text)
    n = re.escape(name)
    # a space before the bracket: "betalamic acid (HBt)" defines HBt; "Fe(TPTZ)" is a complex, not a name for Fe
    found = re.findall(r'(?i:' + n + r')\s+\(([A-Za-z0-9][\w\-]{0,9})\)', flat)
    found += re.findall(r'\b([A-Za-z][\w\-]{1,9})\s+\((?i:' + n + r')\)', flat)
    out = []
    found = [a for a in found if _defines(flat, name, a)]
    for a in found:
        # an abbreviation or a label: short, with a capital or a digit ("HBt", "3", "2a"); not a word ("nm",
        # "betalâmico") nor a year
        # and no hyphen: "Lys-Bx" after "… ácido betalâmico" names the product, a compound of its own
        if (a.lower() != name.lower() and a not in out and len(a) <= 8 and re.search(r'[A-Z0-9]', a) and '-' not in a
                and not re.fullmatch(r'(?i)e\.?g|i\.?e|ref|fig|see|\d{4}', a)):
            out.append(a)
    return out[:3]


def _defines(flat, name, abbreviation):
    """Whether the text defines an abbreviation for this name more than for any other: "betalamic acid (HBt)" many
    times; not "… lisina e ácido betalâmico (Lys-Bx)", where the bracket names the product of both."""
    from collections import Counter
    k = len(name.split())
    before = Counter()
    for m in re.findall(r'((?:\S+\s+){1,%d})\(' % k + re.escape(abbreviation) + r'\)', flat):
        words = m.split()[-k:]
        if words and not re.fullmatch(r'[\d.,]+|nm|mm|cm|mL|ml|mg|g|mol|mmol|µM|μM|mM|M|°C|ppm|Hz|MHz|eV|s|min|h|%', words[-1]):
            before[_tight(' '.join(words))] += 1             # "424 nm (HBt)": a wavelength's, not a definition
    if not before:
        return True                                              # "HBt (betalamic acid)": the other way round
    return before.get(_tight(name), 0) == max(before.values())


def from_reaction(formulas):
    """The formulas a product of these reactants may have: one, two or three of them together, less 0-3 waters (a
    condensation: betalamic acid + 2,4-dimethylpyrrole - H2O = BeetBlue)."""
    from itertools import combinations
    out = []
    parts = [counts(f) for f in formulas if f]
    reactants = [dict(c) for c in parts]
    for k in range(1, min(3, len(parts)) + 1):
        for group in combinations(parts, k):
            total = {}
            for c in group:
                for el, n in c.items():
                    total[el] = total.get(el, 0) + n
            for w in range(0, 4):
                v = dict(total)
                v['H'] = v.get('H', 0) - 2 * w
                v['O'] = v.get('O', 0) - w
                v = {el: n for el, n in v.items() if n}
                if v.get('H', 0) >= 0 and v.get('O', 0) >= 0 and v not in reactants:   # not just one of its reactants
                    out.append(v)
    return out


def fits_reaction(s, expected):
    """Whether a drawing is what the reaction makes: its neutral formula, or the drawn ion's with one more H."""
    if not expected:
        return False
    mine = [counts(s.get('formula', ''))]
    drawn = counts(s.get('drawn_formula', '') or '')
    if drawn:
        mine += [drawn, {**drawn, 'H': drawn.get('H', 0) - 1}]
    return any(m == e for m in mine for e in expected)


def labelled(found, name):
    """The drawings a name labels, nearest first: those it stands nearer to than any other wanted name (in a scheme,
    "TFA" over the arrow does not label the betalamic acid beside it; "HBt" under it does). A reader without distances
    gives the words around each drawing: then any drawing with the name among them."""
    if not name:
        return []
    out = []
    for s in found:
        dist = s.get('labels')
        if dist is None:
            if _tight(name) in _tight(s.get('near', '')):
                out.append((0, s))
        elif name in dist and dist[name] <= min(dist.values()) + 0.05:
            out.append((dist[name], s))
    return [s for _d, s in sorted(out, key=lambda x: (x[0], -x[1].get('confidence', 0)))]


def _known_smiles(name):
    """The structure the library has for a name, accepted or still a suggestion (to check a reaction with, not to use)."""
    from .models import KnownStructure
    k = KnownStructure.objects.filter(key=KnownStructure.key_of(name)).first()
    return k.smiles if k else ''


def _size(s):
    return sum(counts(s.get('formula', '')).values())


def pick(found, name, label, text, expected=None, aliases_=(), prefer_large=False, beside=(), also=(), also_names=()):
    """The drawing for one compound: one whose nearby words hold its name (or its label), the paper's formula agreeing
    where it gives one, else the formula its reaction leads to (``expected``). (structure, note) or (None, why). A
    product prefers the larger of two molecules a crop of a scheme holds (OxiBeet, not the phenylhydroxylamine)."""
    shown, near = name, labelled(found, name)              # the words beside the drawing: its name, label or abbreviation
    for other in ([label] if label else []) + list(aliases_):
        if not near:
            shown, near = other, labelled(found, other)
    if prefer_large:
        near = sorted(near, key=lambda s: -_size(s))
        near = sorted(near, key=lambda s: min((d for d in (s.get('labels') or {0: 0}).values()), default=0))
    if not near:
        return None, 'no drawing labelled with it'
    given = formulas_near(text, name, label) + list(beside)
    if not given and also:                                    # its abbreviation's formula only confirms, never rejects
        confirmed_ = [s for s in near if s.get('formula') and matches(s['formula'], also)]
        if confirmed_:
            best = confirmed_[0]
            return best, f'page {best["page"]}, next to “{shown}”; its formula {best["formula"]} matches the paper’s formula for {", ".join(also_names)}'
    if any(s.get('by_caption') for s in near):                # paired by a caption's order: only with a formula to agree
        near = [s for s in near if not s.get('by_caption')] or (near if given or expected else [])
        if not near:
            return None, 'only paired by its figure’s caption, and the paper gives no formula to check it against'
    if given:
        good = [s for s in near if s.get('formula') and matches(s['formula'], given)]
        if not good:
            return None, 'the drawings next to it do not have the formula the paper gives'
        best = good[0]                                       # the nearest (then the surest)
        where = f'listed as “{shown}” in its figure’s caption' if best.get('by_caption') else f'next to “{shown}”'
        source = 'HRMS' if matches(best['formula'], formulas_near(text, name, label)) else 'formula for it'
        return best, f'page {best["page"]}, {where}; its formula {best["formula"]} matches the paper’s {source}'
    if expected:
        good = [s for s in near if fits_reaction(s, expected)]
        if not good:
            return None, 'the drawings next to it are not what its reaction makes'
        best = good[0]                                       # the nearest (then the surest)
        return best, f'page {best["page"]}, next to “{shown}”; its formula {best["formula"]} is what its reactants make'
    best = near[0]
    return best, f'page {best["page"]}, next to “{shown}”; the paper gives no formula to check it against'


CHECKED = ' matches the paper’s'                        # a note that a formula confirmed the reading
CHECKED_REACTION = ' is what its reactants make'


def confirmed(note):
    return CHECKED in note or CHECKED_REACTION in note


def read_now(doc_id, user_id):
    from .known import INCHIKEY
    from .models import KnowledgeDoc, KnownStructure
    from .views_structures import figures_url
    close_old_connections()
    doc = KnowledgeDoc.objects.get(pk=doc_id)
    todo = targets(doc)
    report = {'names': len(todo), 'suggested': [], 'not_found': {}}
    try:
        if todo:
            with doc.file.open('rb') as f:
                data = f.read()
            names = sorted(set(todo) | {t['label'] for t in todo.values() if t['label']} | {a for t in todo.values() for a in t['aliases']})
            found = _post(figures_url(), data, names).get('structures', [])
            report['drawings'] = len(found)
            # a drawing that is already another compound of the paper (its name read by OPSIN) labels no other name:
            # "TFA" over the arrow does not make the 2,4-dimethylpyrrole beside it TFA
            taken = {c['inchikey'][:14] for p in (doc.extracted or {}).get('procedures', []) for c in p.get('compounds', [])
                     if c.get('inchikey')}
            found = [s for s in found if (s.get('inchikey') or '')[:14] not in taken]
            here = {}                                            # structures found in this run, for the reactions below
            # reactants first: a product is then checked against what they are (found here, or known or suggested)
            by_caption(found, list(todo) + [a for t in todo.values() for a in t['aliases']])
            # a name and its abbreviations are one compound: "ácido betalâmico (HBt)" -- the formula given for one
            # checks a drawing of the other
            group = {n: {n, *t['aliases'], *(m for m, u in todo.items() if n in u['aliases'])} for n, t in todo.items()}
            picks = []
            for name, t in sorted(todo.items(), key=lambda x: x[1]['product']):
                expected = None
                if t['product'] and len(t['reactants']) >= 2:
                    smiles = [r['smiles'] or here.get(r['name']) or _known_smiles(r['name']) for r in t['reactants']]
                    if all(smiles):
                        expected = from_reaction(_formulas(figures_url(), smiles))
                s, why = pick(found, name, t['label'], t['text'], expected, t['aliases'], prefer_large=t['product'],
                              beside=formulas_beside(doc.text, [name]),
                              also=formulas_beside(doc.text, sorted(group[name] - {name})), also_names=sorted(group[name] - {name}))
                if s:
                    here[name] = s['smiles']
                if not s or not INCHIKEY.fullmatch(s.get('inchikey', '')):
                    report['not_found'][name] = why if not s else 'not a structure RDKit can name'
                    continue
                picks.append((name, s, why))
            # one drawing, one compound: a drawing a formula confirmed for one name is not also another's unchecked;
            # names of one compound (an abbreviation) take the checked reading
            checked = {n: s for n, s, w in picks if confirmed(w)}
            kept = []
            for name, s, why in picks:
                if not confirmed(why):
                    same = [n for n in checked if n in group[name]]
                    if same:
                        s, why = checked[same[0]], f'as {same[0]}: ' + next(w for n, _s, w in picks if n == same[0])
                    elif any(c['inchikey'][:14] == s['inchikey'][:14] for n, c in checked.items() if n not in group[name]):
                        report['not_found'][name] = 'its drawing is another compound’s, confirmed by a formula'
                        continue
                kept.append((name, s, why))
            # one drawing given to names of different compounds, none confirmed: the name standing nearest keeps it
            def nearness(name, s):
                return min((d for n, d in (s.get('labels') or {}).items() if n in group[name]), default=9)
            for name, s, why in list(kept):
                rivals = [(n, o) for n, o, w in kept if n not in group[name] and o['inchikey'][:14] == s['inchikey'][:14]]
                if not confirmed(why) and rivals and any(nearness(n, o) < nearness(name, s) for n, o in rivals):
                    report['not_found'][name] = 'its drawing stands nearer another name'
                    kept = [k for k in kept if k[0] != name]
            # names of one compound read differently, none confirmed: none is suggested
            for name, s, why in list(kept):
                others = [o for n, o, w in kept if n in group[name] and n != name]
                if not confirmed(why) and any(o['inchikey'][:14] != s['inchikey'][:14] for o in others):
                    report['not_found'][name] = 'its names’ drawings disagree, and no formula settles it'
                    kept = [k for k in kept if k[0] != name]
            for name, s, why in kept:
                key = KnownStructure.key_of(name)
                ks = KnownStructure.objects.filter(key=key).first()
                if ks and ks.accepted:
                    continue
                ks = ks or KnownStructure(key=key)
                ks.name, ks.smiles, ks.inchikey, ks.source, ks.accepted = name, s['smiles'], s['inchikey'], 'figure', False
                ks.note, ks.doc, ks.picture, ks.set_by = why[:300], doc, s.get('picture', '')[:400_000], None
                ks.save()
                report['suggested'].append(name)
    except Exception as e:                                       # the reader is down or failed: said on the document
        log.warning('figures: %s: %s', doc_id, e)
        report['error'] = str(e)[:300]
    doc.extracted = {**(doc.extracted or {}), 'figures': report}
    doc.save(update_fields=['extracted'])
    close_old_connections()


def read_later(doc_id, user_id):
    threading.Thread(target=read_now, args=(doc_id, user_id), daemon=True).start()
