"""The lab's known structures (models.KnownStructure) put to use: a compound of the library whose name OPSIN cannot read
(betalamic acid, BeetBlue, "OxiBeet") gets the structure the lab gave that name, in every document, read now or later.

A structure only counts once a person accepted it: one set by hand is accepted at once; one read from a figure or
found in PubChem waits as a suggestion, shown with where it comes from, until someone who keeps the library accepts it.
"""
import json
import logging
import os
import re
import urllib.parse
import urllib.request

log = logging.getLogger('notebook')
INCHIKEY = re.compile(r'[A-Z]{14}-[A-Z]{10}-[A-Z]')


NOT_MADE = re.compile(r'\b(?:assays?|viability|toxicity|cytometry|spectroscopy|spectrometry|voltammetry|coefficient|'
                      r'measurements?|simulations?|capacity|microscopy|cultures?|analys[ie]s|NMR|EPR|HPLC)\b', re.I)
COMMON_REAGENT = re.compile(
    r'(?i)TFA|TFAA|TsOH|p-?TsOH|PTSA|CSA|AcOH|HOAc|HCl|HBr|HI|H2SO4|HNO3|H3PO4|NaOH|KOH|LiOH|NH4OH|NH3|NaHCO3|Na2CO3|K2CO3|'
    r'Cs2CO3|Et3N|TEA|DIPEA|DIEA|DMAP|DBU|pyridine|NaH|LDA|n-?BuLi|t-?BuOK|KOtBu|NaBH4|LiAlH4|LAH|DIBAL(?:-H)?|'
    r'Pd/C|Pd\(PPh3\)4|Pd\(OAc\)2|Pd2\(dba\)3|PPh3|DCC|EDC|HATU|HOBt|NBS|NCS|NIS|mCPBA|m-CPBA|TBAF|TMSCl|TBSCl|'
    r'MeOH|EtOH|iPrOH|i-PrOH|BuOH|DMF|DMSO|DMA|THF|2-MeTHF|DCM|CH2Cl2|CHCl3|CDCl3|D2O|MeCN|ACN|EtOAc|AcOEt|Et2O|'
    r'MTBE|DME|NMP|HFIP|TFE|toluene|benzene|hexanes?|pentane|heptane|acetone|water|H2O|brine|Na2SO4|MgSO4|'
    r'(?:aq\.?\s*)?(?:HCl|NaOH|NH4Cl)(?:\s*\(aq\))?')
# a plain formula is written as text on the arrow (N2, HCl, NH4OH, FeSO4·7H2O), not drawn
_EL = (r'(?:H|He|Li|Be|B|C|N|O|F|Ne|Na|Mg|Al|Si|P|S|Cl|Ar|K|Ca|Ti|Cr|Mn|Fe|Co|Ni|Cu|Zn|Ga|Ge|As|Se|Br|Rb|Sr|'
       r'Zr|Mo|Ru|Rh|Pd|Ag|Cd|In|Sn|Sb|Te|I|Cs|Ba|La|Ce|W|Re|Os|Ir|Pt|Au|Hg|Tl|Pb|Bi)\d*')
PLAIN_FORMULA = re.compile(r'(?:%s){1,8}(?:\s*[·⸱•.]\s*\d*(?:%s)+)?' % (_EL, _EL))     # real elements: not "HBt", "DPPH"
NOT_COMPOUND = re.compile(r'\b(?:cells?|c[ée]lulas?|media|medium|meio|buffers?|tamp[ãa]o|tamp[oó]n|saline|serum|soro|'
                          r'solutions?|solu[çc][ãa]o|disoluci[óo]n|irradiation|light|luz|embryos?|embri[õo]es|agarose|'
                          r'water|[áa]gua|brine|ice|gelo|juice|suco|jugo|extract|extrato|extracto|resin|resina|'
                          r'concentrad[oa]|concentrated|aq(?:ueous)?|aquos[oa]|'
                          # a section's or a method's name taken for a compound ("Semissíntese", "Absorção transiente")
                          r'semiss[íi]ntese|s[íi]ntese|synthesis|semisynthesis|resultados|results|discuss[ãa]o|discussion|'
                          r'absor[çc][ãa]o|fluoresc[êe]ncia|fluorescence|voltametria|microscopia|isoterma|caracteriza[çc][ãa]o|'
                          r'characteri[sz]ation|estabilidade|stability|automontagem|espectro\w*|cubeta|cuvette|'
                          # a class of compounds, not one
                          r'betala[íi]nas|betalains|betaxantinas|betaxanthins|betacianinas|betacyanins|amino[áa]cidos|'
                          r'amino acids|derivatives|derivados)\b', re.I)


def _title(p):
    return (p.get('title') or '').strip(' .:¦¶')


def makes_compounds(procedure):
    """Whether a procedure makes something: not an assay or a measurement ("MTT assay", "NMR spectroscopy"), whose
    "compounds" (cells, media, the section's title) have no structure to find."""
    from .ai_local import _product
    title = _title(procedure)
    return not (title and not _product(title) and NOT_MADE.search(title))


def is_compound(name, procedure):
    """Whether a compound of a procedure is one that can have a structure: not cells, media, buffers, light, nor the
    procedure's own title taken for its product."""
    from .models import KnownStructure
    bare = re.sub(r'\s*\([^)]*\)\s*$|\s+\d+(?:[.,]\d+)?\s*%$|\s+conc\w*\.?$', '', name).strip()
    return (len(name) <= 80 and not NOT_COMPOUND.search(name) and not COMMON_REAGENT.fullmatch(bare)
            and not PLAIN_FORMULA.fullmatch(bare) and KnownStructure.key_of(name) != KnownStructure.key_of(_title(procedure)))


def keys_of(name):
    """The keys a compound's name is looked up by: as written, and without its label ("BeetBlue (3)")."""
    from .models import KnownStructure
    from .opsin import clean
    return {k for k in (KnownStructure.key_of(name), KnownStructure.key_of(clean(name))) if k}


def fill(extracted):
    """Gives the compounds of an AI reading without a structure the one the lab accepted for their name."""
    from .models import KnownStructure
    comps = [c for p in (extracted or {}).get('procedures', []) for c in p.get('compounds', [])]
    wanted = {k for c in comps if not c.get('smiles') for k in keys_of(c.get('name', ''))}
    if not wanted:
        return extracted
    known = {k.key: k for k in KnownStructure.objects.filter(key__in=wanted, accepted=True)}
    for c in comps:
        if c.get('smiles'):
            continue
        k = next((known[x] for x in keys_of(c.get('name', '')) if x in known), None)
        if k:
            c['smiles'], c['inchikey'], c['structure_from'] = k.smiles, k.inchikey, 'known'
    return extracted


def apply_everywhere(ks, removed=False):
    """A structure set (or forgotten): every document's compounds of that name follow. A structure OPSIN read from a
    systematic name is replaced only by one a person set (they know better than the parser when they differ)."""
    from .models import KnowledgeDoc
    changed = 0
    for doc in KnowledgeDoc.objects.exclude(extracted={}).only('id', 'extracted'):
        ex, touched = doc.extracted or {}, False
        for p in ex.get('procedures', []):
            for c in p.get('compounds', []):
                if ks.key not in keys_of(c.get('name', '')):
                    continue
                if removed:
                    if c.get('structure_from') == 'known':
                        c['smiles'], c['inchikey'], c['structure_from'] = '', '', ''
                        touched = True
                elif c.get('structure_from') != 'name' or ks.source == 'person':
                    c['smiles'], c['inchikey'], c['structure_from'] = ks.smiles, ks.inchikey, 'known'
                    touched = True
        if touched:
            doc.extracted = ex
            doc.save(update_fields=['extracted'])
            changed += 1
    return changed


def pubchem_on():
    return os.environ.get('PUBCHEM_LOOKUP', 'off').lower() in ('on', '1', 'true', 'yes')


def pubchem(name):
    """{smiles, inchikey, formula, iupac, cid} of a name in PubChem, or None. Only the name is sent (PubChem's public
    REST service, run by the NIH); used only when the administrators turned PUBCHEM_LOOKUP on."""
    url = ('https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/name/' + urllib.parse.quote(name.strip(), safe='')
           + '/property/IsomericSMILES,SMILES,InChIKey,MolecularFormula,IUPACName/JSON')
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'lab-notebook'}), timeout=15) as r:
            props = json.load(r)['PropertyTable']['Properties']
    except Exception as e:                                       # not found (404), offline, busy: no structure
        log.info('pubchem: %s: %s', name, e)
        return None
    if not props:
        return None
    p = props[0]
    smiles = p.get('IsomericSMILES') or p.get('SMILES') or p.get('CanonicalSMILES') or ''
    if not smiles or not INCHIKEY.fullmatch(p.get('InChIKey', '')):
        return None
    return dict(smiles=smiles, inchikey=p['InChIKey'], formula=p.get('MolecularFormula', ''), iupac=p.get('IUPACName', ''),
                cid=p.get('CID'), many=len(props) > 1)
