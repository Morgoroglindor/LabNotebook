"""Structures from systematic names, with OPSIN (the University of Cambridge's name-to-structure parser; MIT licence,
run through py2opsin; needs Java). Supporting information and theses name their compounds systematically, and OPSIN
turns such names into exact structures, or refuses: "6-fluorobenzo[d][1,2,3]triazin-4(3H)-one" -> SMILES and
InChIKey; "azepine 8" or "Pd/C" -> nothing. Far safer than a language model's SMILES, which look right and are not.
"""
import locale
import logging
import re
import warnings

log = logging.getLogger('notebook')


def clean(name):
    """The name without its compound number, page number or trailing words: "Benzyl-2-(p-tolyl)-…-carboxylate (9b)." """
    n = re.sub(r'\s*\((?:S?\d{1,3}[a-z]{0,2}|endo-\d+|exo-\d+|±)\)\s*', ' ', name)    # (9b) (endo-15)
    n = re.sub(r'^\s*\d{1,3}[a-z]{0,2}\s*:\s*', '', n)          # "2n: …"
    n = re.sub(r'\s+S\d{1,3}\s*$|\s*[.:;,]\s*$', '', n.strip())
    n = re.sub(r'(?<=[\w)\]])- (?=[\w(\[])', '-', n)            # "…-9- carboxylate" broken at a line end
    return re.sub(r'\s+', ' ', n).strip()


def structures(names):
    """{name: (smiles, inchikey)} for the names OPSIN can parse (others left out); {} when OPSIN or Java is missing."""
    # py2opsin writes the names to a file in the system's encoding (cp1252 on Windows): one it cannot write ("ε", "α")
    # would fail the whole list, so such a name is left out (OPSIN wants Greek letters spelled out anyway)
    def writable(n):
        try:
            n.encode(locale.getpreferredencoding(False))
            return True
        except (UnicodeError, LookupError):
            return False
    todo = sorted({n for n in names if n and len(clean(n)) >= 4 and writable(clean(n))})
    if not todo:
        return {}
    # each name as written, and in English where it is Portuguese or Spanish ("ácido p-toluenosulfônico"): OPSIN
    # reads only English names, and a translation it cannot parse gives nothing (never a wrong structure)
    tries = {n: [t for t in dict.fromkeys([clean(n), english(clean(n))]) if t] for n in todo}
    flat = sorted({t for ts in tries.values() for t in ts})
    try:
        from py2opsin import py2opsin
        with warnings.catch_warnings():
            warnings.simplefilter('ignore')                      # unparsable names are expected: "Pd/C", "azepine 8"
            smiles = py2opsin(flat, output_format='SMILES')
            keys = py2opsin(flat, output_format='StdInChIKey')
    except (ImportError, FileNotFoundError, OSError, RuntimeError) as e:
        log.warning('opsin: not available (%s)', e)
        return {}
    if isinstance(smiles, str):
        smiles, keys = [smiles], [keys]
    got = {t: (s, k) for t, s, k in zip(flat, smiles, keys) if s and k and re.fullmatch(r'[A-Z]{14}-[A-Z]{10}-[A-Z]', k)}
    return {n: next(got[t] for t in ts if t in got) for n, ts in tries.items() if any(t in got for t in ts)}


# Portuguese and Spanish chemical names into English, for OPSIN: whole words first, then name endings
WORDS = {
    'anilina': 'aniline', 'piridina': 'pyridine', 'pirrol': 'pyrrole', 'pirrolidina': 'pyrrolidine', 'piperidina': 'piperidine',
    'tolueno': 'toluene', 'benzeno': 'benzene', 'acetona': 'acetone', 'acetonitrila': 'acetonitrile', 'acetonitrilo': 'acetonitrile',
    'metanol': 'methanol', 'etanol': 'ethanol', 'glicerol': 'glycerol', 'fenol': 'phenol', 'agua': 'water', 'ureia': 'urea',
    'glicina': 'glycine', 'alanina': 'alanine', 'valina': 'valine', 'leucina': 'leucine', 'isoleucina': 'isoleucine',
    'prolina': 'proline', 'fenilalanina': 'phenylalanine', 'tirosina': 'tyrosine', 'triptofano': 'tryptophan',
    'serina': 'serine', 'treonina': 'threonine', 'cisteina': 'cysteine', 'metionina': 'methionine', 'lisina': 'lysine',
    'arginina': 'arginine', 'histidina': 'histidine', 'asparagina': 'asparagine', 'glutamina': 'glutamine',
    'dopamina': 'dopamine', 'tiramina': 'tyramine', 'histamina': 'histamine', 'trietilamina': 'triethylamine',
    'dimetilsulfoxido': 'dimethyl sulfoxide', 'diclorometano': 'dichloromethane', 'cloroformio': 'chloroform',
    'galico': 'gallic', 'gallico': 'gallic', 'latico': 'lactic', 'lactico': 'lactic', 'citrico': 'citric',
    'hexano': 'hexane', 'heptano': 'heptane', 'pentano': 'pentane', 'ciclohexano': 'cyclohexane', 'tetrahidrofurano': 'tetrahydrofuran',
}
SALTS = {'acetato': 'acetate', 'cloreto': 'chloride', 'brometo': 'bromide', 'iodeto': 'iodide', 'fluoreto': 'fluoride',
         'sulfato': 'sulfate', 'nitrato': 'nitrate', 'fosfato': 'phosphate', 'carbonato': 'carbonate', 'formiato': 'formate',
         'hidroxido': 'hydroxide', 'propionato': 'propionate', 'benzoato': 'benzoate',
         'hidrogenofosfato': 'hydrogen phosphate', 'dihidrogenofosfato': 'dihydrogen phosphate'}
ALKYL = {'met': 'meth', 'et': 'eth', 'fen': 'phen', 'benz': 'benz', 'prop': 'prop', 'but': 'but', 'isoprop': 'isoprop'}
METALS = {'sodio': 'sodium', 'potassio': 'potassium', 'litio': 'lithium', 'calcio': 'calcium', 'magnesio': 'magnesium',
          'amonio': 'ammonium', 'cesio': 'caesium'}
MORPHEMES = [('fenil', 'phenyl'), ('fen', 'phen'), ('fosf', 'phosph'), ('hidr', 'hydr'), ('cicl', 'cycl'), ('tio', 'thio'),
             ('metil', 'methyl'), ('etil', 'ethyl'), ('ciano', 'cyano'), ('enodiamina', 'enediamine')]


def english(name):
    """A Portuguese or Spanish chemical name in English, by rule ("ácido p-toluenosulfônico" -> "p-toluenesulfonic acid",
    "acetato de etila" -> "ethyl acetate", "p-fenilenodiamina" -> "p-phenylenediamine"); '' when nothing changes."""
    import unicodedata
    plain = ''.join(c for c in unicodedata.normalize('NFKD', name.lower()) if not unicodedata.combining(c)).strip()
    if plain in WORDS:
        return WORDS[plain]
    m = re.fullmatch(r'([ld])-(\w+)', plain)
    if m and m.group(2) in WORDS:
        return m.group(1).upper() + '-' + WORDS[m.group(2)]
    m = re.fullmatch(r'acido (.+?)(ico|oso)', plain)                     # ácido acético -> acetic acid
    if m:
        whole = m.group(1) + m.group(2)
        return (WORDS[whole] if whole in WORDS else english_word(m.group(1)) + ('ic' if m.group(2) == 'ico' else 'ous')) + ' acid'
    m = re.fullmatch(r'(\w+) de (\w+?)(ila|ilo)?', plain)                # acetato de etila -> ethyl acetate
    if m and m.group(1) in SALTS:
        stem = m.group(2) + (m.group(3) or '')
        who = METALS.get(stem) or (ALKYL.get(m.group(2), english_word(m.group(2))) + 'yl' if m.group(3) else None)
        if who:
            return f'{who} {SALTS[m.group(1)]}'
    out = english_word(plain)
    out = re.sub(r'^([ld])-', lambda x: x.group(1).upper() + '-', out)   # L-prolina -> L-proline (its stereo kept)
    return out if out.lower() != name.lower() else ''


def english_word(text):
    out = text
    for w, e in WORDS.items():
        out = re.sub(r'\b' + w + r'\b', e, out)
    for a, b in MORPHEMES:
        out = out.replace(a, b)
    out = re.sub(r'(?<=\w)ina\b', 'ine', out)
    out = re.sub(r'(?<=\w)eno(?=\b|s)', 'ene', out)                    # toluenosulfonic -> toluenesulfonic
    out = re.sub(r'(?<=\w)ano\b', 'ane', out)
    out = re.sub(r'(?<=\w)ona\b', 'one', out)
    out = re.sub(r'(?<=\w)ila\b', 'ile', out)
    out = re.sub(r'(?<=\w)ico\b', 'ic', out)
    return out


def add_structures(extracted):
    """Fills in SMILES and InChIKey of the compounds of an AI reading from their names (where OPSIN can parse them);
    a structure the reading gave is checked: kept only if it is the one the name means."""
    procs = (extracted or {}).get('procedures', [])
    comps = [c for p in procs for c in p.get('compounds', [])]
    found = structures([c.get('name', '') for c in comps] + [p.get('title', '') for p in procs]
                       + [t for p in procs for tries in p.get('from_text', []) for t in tries])
    for c in comps:
        got = found.get(c.get('name', ''))
        if got:
            c['smiles'], c['inchikey'], c['structure_from'] = got[0], got[1], 'name'
    for p in procs:     # compounds the text gives an amount for, which the model left out: added when OPSIN reads one
        for tries in p.pop('from_text', []):
            got = next((t for t in reversed(tries) if t in found), None)       # the longest name OPSIN reads
            if got and not any(k.get('inchikey') == found[got][1] or k.get('name', '').lower() == got.lower() for k in p.get('compounds', [])):
                p.setdefault('compounds', []).append({'name': got, 'role': 'reagent', 'smiles': found[got][0], 'inchikey': found[got][1],
                                                      'structure_from': 'name'})
    for p in procs:                                             # the heading often is the product's name: "2n: 3-benzyl-…"
        got = found.get(p.get('title', ''))
        if got and not any(c.get('inchikey') == got[1] or c.get('name') in (p['title'], clean(p['title'])) for c in p.get('compounds', [])):
            p.setdefault('compounds', []).append({'name': clean(p['title']), 'role': 'product', 'smiles': got[0], 'inchikey': got[1],
                                                  'structure_from': 'name'})
    from .known import fill                                     # names the lab gave a structure (betalamic acid, BeetBlue)
    return fill(extracted)
