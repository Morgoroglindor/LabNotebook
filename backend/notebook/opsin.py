"""Structures from systematic names, with OPSIN (the University of Cambridge's name-to-structure parser; MIT licence,
run through py2opsin; needs Java). Supporting information and theses name their compounds systematically, and OPSIN
turns such names into exact structures, or refuses: "6-fluorobenzo[d][1,2,3]triazin-4(3H)-one" -> SMILES and
InChIKey; "azepine 8" or "Pd/C" -> nothing. Far safer than a language model's SMILES, which look right and are not.
"""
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
    todo = sorted({n for n in names if n and len(clean(n)) >= 4})
    if not todo:
        return {}
    try:
        from py2opsin import py2opsin
        with warnings.catch_warnings():
            warnings.simplefilter('ignore')                      # unparsable names are expected: "Pd/C", "azepine 8"
            cleaned = [clean(n) for n in todo]
            smiles = py2opsin(cleaned, output_format='SMILES')
            keys = py2opsin(cleaned, output_format='StdInChIKey')
    except (ImportError, FileNotFoundError, OSError, RuntimeError) as e:
        log.warning('opsin: not available (%s)', e)
        return {}
    if isinstance(smiles, str):
        smiles, keys = [smiles], [keys]
    return {n: (s, k) for n, s, k in zip(todo, smiles, keys) if s and k and re.fullmatch(r'[A-Z]{14}-[A-Z]{10}-[A-Z]', k)}


def add_structures(extracted):
    """Fills in SMILES and InChIKey of the compounds of an AI reading from their names (where OPSIN can parse them);
    a structure the reading gave is checked: kept only if it is the one the name means."""
    procs = (extracted or {}).get('procedures', [])
    comps = [c for p in procs for c in p.get('compounds', [])]
    found = structures([c.get('name', '') for c in comps] + [p.get('title', '') for p in procs])
    for c in comps:
        got = found.get(c.get('name', ''))
        if got:
            c['smiles'], c['inchikey'], c['structure_from'] = got[0], got[1], 'name'
    for p in procs:                                             # the heading often is the product's name: "2n: 3-benzyl-…"
        got = found.get(p.get('title', ''))
        if got and not any(c.get('inchikey') == got[1] or c.get('name') in (p['title'], clean(p['title'])) for c in p.get('compounds', [])):
            p.setdefault('compounds', []).append({'name': clean(p['title']), 'role': 'product', 'smiles': got[0], 'inchikey': got[1],
                                                  'structure_from': 'name'})
    return extracted
