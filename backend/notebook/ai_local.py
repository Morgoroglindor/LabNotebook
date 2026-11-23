"""The library's AI assistant run on the notebook's own machine: an open model (Qwen3 14B by default) served by Ollama
(the "ollama" service of docker-compose.yml, on the NVIDIA graphics card). Free, and nothing leaves the machine.

A local model reads less text at a time than Claude, so a long document is read in parts (about 24,000 characters,
overlapping a little) and the procedures of all parts are put together; a question is answered from the passages of
the library that share the most words with it. Ollama keeps the answer to the JSON schema it is given ("format").
"""
import json
import os
import re
import urllib.error
import urllib.request

LOCAL_MODEL = os.environ.get('LOCAL_MODEL', 'qwen3:14b')
OLLAMA_URL = os.environ.get('OLLAMA_URL', 'http://ollama:11434').rstrip('/')
CONTEXT = int(os.environ.get('LOCAL_CONTEXT', '12288'))         # tokens: the model and this fit in 12 GB of graphics memory
PART = int(os.environ.get('LOCAL_PART', '12000'))                # characters of a document read at a time (few similar entries per request)
OVERLAP = 1_500
PARALLEL = max(1, int(os.environ.get('LOCAL_PARALLEL', '1')))     # parts read at once; Ollama must allow as many


class LocalAIError(Exception):
    pass


STATS = []                                                      # per request: tokens read and written, seconds (for tuning)


def chat(system, user, schema=None, timeout=900, limit=4096, think=False):
    """One request to the local model; the parsed JSON when a schema is given, else the text. `limit` caps what it
    writes (tokens): a model that starts repeating itself stops there instead of holding the graphics card."""
    body = {'model': LOCAL_MODEL, 'stream': False, 'think': think,
            'options': {'num_ctx': CONTEXT, 'temperature': 0.1, 'num_predict': limit},
            'messages': [{'role': 'system', 'content': system}, {'role': 'user', 'content': user}]}
    if schema:
        body['format'] = schema
    req = urllib.request.Request(f'{OLLAMA_URL}/api/chat', data=json.dumps(body).encode(), headers={'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            out = json.loads(r.read().decode())
    except urllib.error.HTTPError as e:
        detail = e.read().decode(errors='replace')[:300]
        if e.code == 404:
            raise LocalAIError(f'The model {LOCAL_MODEL} is not downloaded yet: docker compose exec ollama ollama pull {LOCAL_MODEL}')
        raise LocalAIError(f'The local model answered {e.code}: {detail}')
    except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
        raise LocalAIError(f'The local model is not running (docker compose --profile ai up -d ollama): {e}')
    text = (out.get('message') or {}).get('content', '')
    STATS.append({'read': out.get('prompt_eval_count', 0), 'wrote': out.get('eval_count', 0),
                  'read_s': out.get('prompt_eval_duration', 0) / 1e9, 'write_s': out.get('eval_duration', 0) / 1e9,
                  'seconds': out.get('total_duration', 0) / 1e9, 'stop': out.get('done_reason', '')})
    del STATS[:-200]
    if out.get('done_reason') == 'length' and schema:
        raise LocalAIError('The local model wrote more than it may for one part (it may have started repeating itself).')
    if not schema:
        return text
    try:
        return json.loads(text)
    except ValueError:
        raise LocalAIError('The local model gave an answer that is not the expected JSON.')


def parts(text):
    """The document in overlapping parts, cut at paragraph ends where possible."""
    out, i = [], 0
    while i < len(text):
        end = min(len(text), i + PART)
        if end < len(text):
            cut = text.rfind('\n', i + PART // 2, end)
            end = cut if cut > 0 else end
        out.append(text[i:end])
        if end >= len(text):
            break
        i = max(end - OVERLAP, i + 1)
    return out


# Paragraphs that are never a procedure: characterisation data, references, copies of spectra. Grounding drops what
# they would give anyway (no amounts or nothing done), so the model need not read them: on ACS SIs about half the text.
DATA_LINE = re.compile(r'^(?:\(?\d{1,3}\s?[A-Z][a-z]?\)?\s?\{?1H\}?|1H|13C|19F|31P|11B|15N|29Si|77Se)\s?(?:\{1H\}\s?)?NMR|'
                       r'^(?:HR-?MS|LR-?MS|HRMS|ESI|EI|APCI|MALDI|GC-?MS|LC-?MS|MS|FT-?IR|IR|ATR|UV|Rf|R\s?f\b|TLC\b|m\.\s?p\.|Mp\b|M\.p\.|'
                       r'mp\b|\[α\]|\[a\]D|Anal\.|Elemental|Optical rotation|HPLC\b.*(?:t_?R|tR|retention))', re.I)
REFERENCES = re.compile(r'^#{1,3}\s*(?:[IVX\d.]+\s*)?(?:References|Notes and references|Notes|Bibliography|Discussion|'
                        r'Acknowledge?ments?|Author information|Conflicts? of interest|Funding)\b', re.I)


def procedure_text(text):
    """The document without what is never a procedure: characterisation paragraphs, reference lists (to the next
    heading), and paragraphs that are mostly numbers (spectra). Only for Markdown text (paragraphs between blank
    lines); plain text is read whole."""
    if '\n\n' not in text:
        return text
    out, skipping = [], False
    for para in text.split('\n\n'):
        p = para.strip()
        if REFERENCES.match(p):
            skipping = True
            continue
        if p.startswith('#'):
            skipping = False
        if skipping or not p or DATA_LINE.match(p) or all(ln.startswith('|') for ln in p.splitlines()):   # tables too
            continue
        letters = sum(ch.isalpha() for ch in p)
        if len(p) > 40 and letters < 0.3 * len(p):
            continue
        out.append(para)
    return '\n\n'.join(out)


# Structures are not asked for: a model of this size writes plausible but wrong SMILES (tested: an acetate for a
# methyl ester, isobutane for toluene), which would link entries to the wrong documents. Compounds are linked by name.
# Writing is most of the time a reading takes (tested: 493 of 552 s for an SI, at about 20 tokens/s), so the model
# writes only what the notebook cannot take from the text: the start of each heading (to find the procedure; its text,
# title and yield are then copied from the document), the conditions in a line, and the compounds other than the
# product (the product is the heading; OPSIN gives its structure from there). The limits are enforced by the schema.
PROCEDURES = {
    'type': 'object',
    'properties': {
        'keywords': {'type': 'array', 'maxItems': 8, 'items': {'type': 'string', 'maxLength': 40},
                     'description': 'Topics of the chemistry: reaction types, compound classes, techniques; not the title or year'},
        'procedures': {'type': 'array', 'items': {
            'type': 'object',
            'properties': {
                'heading': {'type': 'string', 'maxLength': 60,
                            'description': 'The start of the first line of the procedure, copied exactly as written in the '
                                           'document (e.g. "2b: 6-fluorobenzo[d][1,2,3]triazin-4(3H)-one" or "Methyl 4-nitrobenzoate (3)."'},
                'conditions': {'type': 'string', 'description': 'Solvent, temperature, time, catalyst in at most 12 words, in the document\'s language, '
                                                                'e.g. "DMF, microwave, 220 °C, 20 min" (a hard length limit makes the model '
                                                                'break off mid-word, even in another language)'},
                'compounds': {'type': 'array', 'maxItems': 8, 'items': {'type': 'object', 'properties': {
                    'name': {'type': 'string', 'description': 'As written in the document, without its compound number'},
                    'role': {'type': 'string', 'enum': ['reactant', 'reagent', 'solvent', 'catalyst', 'other']}},
                    'required': ['name', 'role']},
                    'description': 'What is used: reactants, reagents, catalysts, solvents; not the product'},
            },
            'required': ['heading', 'conditions', 'compounds']}},
    },
    'required': ['keywords', 'procedures'],
}
SUMMARY = {'type': 'object', 'properties': {'summary': {'type': 'string'}}, 'required': ['summary']}


LABEL = r'(?:S?\d{1,3}[a-z]{0,2}|\d{1,2}[.\-]\d{1,3}[a-z]{0,2})'       # 2a, 12, S3; and a thesis's 2.12, 1-42


def candidates(chunk):
    """Where paragraphs start that look like a compound's procedure, with amounts and something done in it or in the
    paragraphs right after its heading: a name with its label ("…benzoate (29). The title compound was …", "… (2.19)"),
    a thesis's numbered compound heading ("9.16 2-Bromo-5-methoxybenzaldehyde, Compound 1-63"). (offset, key) pairs:
    the key is what the procedure's title then holds ("(2.19)", "9.16 ")."""
    out, pos = [], 0
    paras = chunk.split('\n\n')
    for k, para in enumerate(paras):
        head = para.lstrip('# ').strip()
        body = para if len(para) > 300 else ' '.join(paras[k:k + 4])    # a heading on its own line, then the text
        key = None
        m = re.match(r'[^\n]{4,300}?\((' + LABEL + r')\)(?:\s?[.:]|\s+[A-Z]|$)', head)
        if m:
            key = f'({m.group(1).lower()})'
        else:
            m = re.match(r'(\d{1,2}\.\d{1,2})\s+\S', head)
            if m and len(head) < 250 and CHEMICAL.search(head[len(m.group(1)):]) and not SECTION_WORDS.search(head):
                key = m.group(1) + ' '
        if key and PROCEDURE_WORDS[0].search(body) and PROCEDURE_WORDS[1].search(body):
            out.append((pos, key))
        pos += len(para) + 2
    return out


SECTION_WORDS = re.compile(r'\b(?:introduction|results|discussion|conclusions?|general|summary|outlook|optimi[sz]ation|'
                           r'studies|attempted|mechanism|background|introdu[cç][aã]o|resultados|discuss[aã]o)\b', re.I)


def read_part(system, head, n, total, chunk, depth=0, again=0):
    """The procedures of one part, each grounded in its text; a part the model cannot list within its limit is read
    again in two halves (twice at most), rather than failing the document. A model of this size stops listing early in
    a dense part (tested: 14 of 22 procedures of an SI part left out), so where paragraphs that look like procedures
    are left after what it listed, the part is read again from the first of them (three times at most)."""
    try:
        got = chat(system, f'{head} Part {n} of {total}.\nList every experimental procedure in this part (only those written '
                           f'here), each with the start of its heading copied exactly, its conditions, what it uses (compounds and their roles, '
                           f'not the product); and the topics '
                           f'(keywords) of the chemistry. Write the JSON compactly on one line, without indentation (it is read by a '
                           f'program).\n\n{chunk}', PROCEDURES)
    except LocalAIError as e:
        if 'more than it may' not in str(e) or depth >= 2 or len(chunk) < 2000:
            raise
        mid = chunk.rfind('\n', len(chunk) // 3, 2 * len(chunk) // 3)
        mid = mid if mid > 0 else len(chunk) // 2
        return read_part(system, head, n, total, chunk[:mid], depth + 1) + read_part(system, head, n, total, chunk[mid:], depth + 1)
    out = ground(got.get('procedures', []), chunk)
    if out:
        out[0]['_keywords'] = got.get('keywords', [])
    listed = ' '.join(_squash(p.get('title', '')) for p in out if p.get('checked'))
    missing = [i for i, key in candidates(chunk) if key not in ' ' + listed and ' ' + key not in ' ' + listed]
    if missing and again < 3 and len(chunk) - missing[0] > 300 and missing[0] > 0:
        out += [p for p, _c in read_part(system, head, n, total, chunk[missing[0]:], depth, again + 1)]
    return [(p, chunk) for p in out]


def extract(doc, system):
    """Summary, keywords and procedures of a document, read part by part."""
    text = doc.text.strip()
    if not text:
        raise LocalAIError('No text to read (a scanned PDF needs its text first).')
    head = f'Document: "{doc.title}" ({doc.get_kind_display()}{f", {doc.year}" if doc.year else ""}).'
    chunks = [c for c in parts(procedure_text(text)) if has_procedure(c)]

    def summary():
        return chat(system, f'{head}\nIn 3-6 sentences, in the language the document is written in: what is it about and what did it find?\n\n{text[:PART]}',
                    SUMMARY, limit=800)['summary']

    # requests at once (Ollama's OLLAMA_NUM_PARALLEL): the graphics card writes for two at little more than the cost
    # of one, as writing is limited by its memory speed, not its arithmetic
    from concurrent.futures import ThreadPoolExecutor
    with ThreadPoolExecutor(max_workers=PARALLEL) as pool:
        jobs = [pool.submit(summary)] + [pool.submit(read_part, system, head, n, len(chunks), chunk)
                                         for n, chunk in enumerate(chunks, 1)]
        results = [j.result() for j in jobs]
    summary = results[0]
    procedures, keywords, seen = [], [], set()
    for got in results[1:]:
        for p, piece in got:
            for c in p.get('compounds', []):
                c['smiles'] = ''                                 # see PROCEDURES: by name only
            key = re.sub(r'\W+', ' ', (p.get('text') or p.get('title') or '')[:300].lower()).strip()
            if key and key not in seen:
                seen.add(key)
                procedures.append(p)
            keywords += [k for k in p.pop('_keywords', []) if k not in keywords and k.lower() not in doc.title.lower() and not k.isdigit()]
    # an unchecked entry that names a procedure found in another part is that one again (listed from memory): dropped
    found = [_squash(p['title']) for p in procedures if p.get('checked')]
    procedures = [p for p in procedures if p.get('checked') or not any(
        _starts_word(f, _squash(p.get('title', ''))[:25]) or _starts_word(_squash(p.get('title', '')), f[:25]) for f in found)]
    return {'summary': summary, 'keywords': keywords[:20], 'procedures': procedures}


def _squash(t):
    return re.sub(r'\s+', ' ', t).strip().lower()


def _tight(t):
    """_squash, and a name split at a line end joined again: "2,4- dimethylpyrrole" -> "2,4-dimethylpyrrole"."""
    return re.sub(r'(?<=[\w,)\]])- (?=\w)', '-', _squash(t))


AMOUNT_AFTER = re.compile(r'([^\s()][^()]{0,70}?)\s*\((?=[^()]{0,80}?\d\s*(?:equiv|eq\b|mmol|[µμ]mol|mol\b|mg\b|g\b|mL\b|ml\b))')


def amounts_named(span):
    """Compounds the text gives an amount for ("2,4- dimethylpyrrole (5 equiv.)", "N-Phenylhydroxylamine (13.5 mg, …)"),
    each as the last one to four words before the bracket: add_structures keeps those OPSIN can read and drops the
    rest, so a reagent the model left out is still drawn when its name is systematic."""
    out = []
    workup = re.search(r'(?i)\b(?:evaporat|concentrat|lyophili|freeze-dr|chromatograph|purifi|extract|washed|dried over|'
                       r'filtered|quench|recrystalli)', span)     # the reaction only: not the water of a work-up
    span = span[:workup.start()] if workup else span
    for m in AMOUNT_AFTER.finditer(re.sub(r'(?<=[\w,)\]])- (?=\w)', '-', span)):
        words = m.group(1).split()
        tries = [' '.join(words[-k:]) for k in range(1, min(4, len(words)) + 1)]
        tries = [t.strip(' ,;:') for t in tries if not re.match(r'(?i)(?:of|with|and|or|in|to|a|an|the|then|was|were)\b', t)]
        if tries:
            out.append({'name': tries[0], 'role': 'reagent', 'from_text': tries})
    return out


def _starts_word(hay, needle):
    """Whether `needle` is in `hay` starting at a word ("ethyl benzoate" is not in "methyl benzoate")."""
    return bool(needle) and re.search(r'(?<![\w-])' + re.escape(needle), hay) is not None


def _find(chunk_low, needle):
    """Where a heading starts in the part (whitespace and case ignored), or -1."""
    n = _squash(needle)
    for size in (60, 35, 20):                                    # the start of the heading; shorter if the model changed its end
        if len(n) >= min(size, 12):
            hits = list(re.finditer(r'(?<![\w-])' + re.escape(n[:size]), chunk_low))    # at a word's start: not "methyl" for "ethyl"
            if hits:
                for m in hits:                                   # where it is a heading of the text (its line ends in ¶)
                    rest = chunk_low[m.end():m.end() + 150]
                    k = rest.find('¶')
                    if k >= 0 and '. ' not in rest[:k]:
                        return m.start()
                return hits[0].start()
    return -1


# a procedure has amounts and something done with them (section titles, copies of spectra, crystal data do not)
# (English, and Portuguese and Spanish for the lab's own theses: "foram adicionados", "mantida", "centrifugada")
PROCEDURE_WORDS = (re.compile(r'\b\d+(?:[.,]\d+)? ?(?:mg|g|mmol|mol|mL|µL|μL|L|equiv)\b', re.I),
                   re.compile(r'\b(?:added|stirred|heated|dissolved|synthesi[sz]ed|prepared|following|according|obtained|'
                              r'purified|refluxed|irradiated|collected|cooled|washed|filtered|concentrated|injected|followed|gave|give|afforded|furnished|yielded|isolated|used|treated|charged)\b|'
                              r'\b(?:adicionad|agitad|aquecid|dissolvid|solubilizad|sintetizad|preparad|obtid|purificad|refluxad|irradiad|'
                              r'coletad|recolhid|resfriad|lavad|filtrad|concentrad|mantid|centrifugad|evaporad|extra[ií]d|secad|liofilizad|'
                              r'tratad|misturad|transferid|acidulad|ajustad|suspens|reunid|armazenad|añadid|calentad|enfriad)\w*', re.I))


def has_procedure(chunk):
    """Whether a part holds a paragraph with amounts and something done with them: without one, no procedure of it
    could pass the grounding, so the model need not read it (in a thesis, most of the discussion)."""
    return any(PROCEDURE_WORDS[0].search(p) and PROCEDURE_WORDS[1].search(p) for p in chunk.split('\n\n'))


SECTION = re.compile(r'^\W*(?:[IVX\d.]+\s*)?(?:general(?:\s+(?:information|remarks|methods|considerations|experimental|'
                     r'notes))?|materials?(?:\s+and\s+methods)?|instrumentation|experimental(?:\s+section)?|'
                     r'reagents(?:\s+and\s+solvents)?|chemicals)\W*$', re.I)   # a section of the document, not a procedure


def _heading(span):
    """The procedure's heading line: up to the first full stop or colon that is not right after a short label
    ("2d: 6-methoxy…" keeps its name), without a page number ("… S13")."""
    for m in re.finditer(r'[.:¶¦](?=\s)|\s(?=¦)|\s(?=The title compound|Following|To a |A solution|General procedure)|'
                         r'(?P<label>\((?:' + LABEL + r')\))(?=\s+[A-Z])', span[:300]):
        cut = m.end() if m.group('label') else m.start()
        if cut > 8:
            head = span[:cut]
            break
    else:
        head = span[:200]
    return re.sub(r'\s+S\d{1,3}$', '', head.strip().lstrip('#').strip())[:200]


def _by_label(low, text):
    """Where the compound labelled like the heading's "(9l)", "2b:" or "(S12)" is described: the start of the sentence
    or line that ends with that label, or -1."""
    for label in re.findall(r'\b(S?\d{1,3}[a-z]{0,2})\b', text.lower()):
        if not re.search(r'[a-z]', label) and len(label) < 2:
            continue
        m = re.search(r'\(' + re.escape(label) + r'\)\s?[.:]|(?<![\w-])' + re.escape(label) + r':\s', low)
        if m:
            start = max(low.rfind('. ', 0, m.start()), low.rfind(': ', 0, m.start()) if low[m.start():m.start() + 1] == '(' else -1)
            return start + 2 if start >= 0 and m.start() - start < 400 else max(0, m.start() - 200)
    return -1


def _yield(span):
    """The yield as written ('62%', or 'Run 1: 62%; Run 2: 60%'), from the procedure's own text."""
    found = (re.findall(r'(?:[Ii]solated yield|[Yy]ield|[Rr]endimento):[^%\n]{0,60}?(\d{1,3}(?:[.,]\d)?) ?%', span) or
             re.findall(r'(\d{1,3}(?:[.,]\d)?) ?% (?:isolated )?yield', span) or re.findall(r'\((\d{1,3}(?:[.,]\d)?) ?%\)', span)
             or re.findall(r'\d m?g, (\d{1,3}(?:[.,]\d)?) ?%', span)
             or re.findall(r'(?:[Yy]ield|[Rr]endimento)[^%\n]{0,60}?\(\s*[^()%]*?,\s*(\d{1,3}(?:[.,]\d)?) ?%\)', span)
             or re.findall(r'\(\s*\d[^()%]*?(?:mg|g|mmol)[^()%]*?,\s*(\d{1,3}(?:[.,]\d)?) ?%\)', span)                    # "(44 mg, 51%)"
             or re.findall(r'(?:[Rr]endimento|[Rr]endimiento)(?: (?:de|foi de|obtido de|global de))?:? ?(\d{1,3}(?:[.,]\d)?) ?%', span)
             or re.findall(r'(\d{1,3}(?:[.,]\d)?) ?% de rendimiento|(\d{1,3}(?:[.,]\d)?) ?% de rendimento', span))
    found = [f if isinstance(f, str) else next(x for x in f if x) for f in found]     # (the last pattern has two groups)
    if not found:
        return ''
    return '; '.join(f'{v} %' for v in dict.fromkeys(found[:3]))


CHEMICAL = re.compile(r'\d|[\[\]()]|\w-\w|(?:ol|one|ona|ate|ato|ine|ina|ide|ido|ane|ano|ene|eno|yl|ila|ic acid|amide|amida|'
                      r'ester|Bx|Beet)\b', re.I)                # looks like a compound's name


def _product(title):
    """The compound a procedure's heading names ("2n: 3-benzyl-…-one" -> "3-benzyl-…-one"; "Synthesis of methyl
    benzoate (2a)" -> "methyl benzoate"), or '' for a heading that names a method ("General Procedure 3 (GP-3)")."""
    t = re.sub(r'^\s*(?:S?\d{1,3}[a-z]{0,2}\s*:\s*)', '', title)
    numbered = re.match(r'^\s*\d{1,2}(?:[-.]\d{1,2}){1,3}\.?\s+', t)               # a thesis's section number: "1-4.2."
    t = t[numbered.end():] if numbered else t
    made = re.match(r'^(?:(?:(?:Semi-?|Total\s+)?[Ss]ynthesis|Preparation)\s+of|(?:Semiss[ií]ntese|S[ií]ntese|Prepara[cç][aã]o|Obten[cç][aã]o|Isolamento)\s+(?:d[eoa]s?|da|do))\s+',
                    t, flags=re.I)
    t = t[made.end():] if made else t
    if numbered and not made and not CHEMICAL.search(t):         # "1-4.9. Voltametria cíclica": a method, not a compound
        return ''
    t = re.sub(r'\s*\((?:' + LABEL + r'|[^)]*\d[a-z]?)\)\s*[.,:]?\s*$', '', t).strip(' .:,')
    t = re.sub(r',?\s*Compound\s+' + LABEL + r'\s*$', '', t, flags=re.I).strip(' .:,')        # "…, Compound 1-42\"
    if (len(t) < 3 or len(t.split()) > 12
            or re.search(r'\b(?:general|procedure|method|GP-?\d|setup|synthesis|preparation|solu[cç][oõ]es|m[ée]todos?|geral|'
                         r'determina[cç][aã]o|espectroscopia|cin[ée]tica|titula[cç][aã]o|an[aá]lise|fases?|m[oó]veis|'
                         r'medidas|voltametria|microscopia|fluoresc[eê]ncia|absor[cç][aã]o|isoterma|misturas?|assays?|spectroscopy|spectrometry|cytometry|viability|toxicity|coefficients?|voltammetry|measurements?|simulations?|capacity|kinetics|titrations?|analys[ie]s|microscopy|NMR|EPR|HPLC|cultures?|cells?)\b', t, re.I)):
        return ''
    return t


def _products(name):
    """The compounds a heading names together: "DA-Bx, DOPA-Bx e Tyr-Bx" -> three; "Pro-Bx e Pyr-Bx" -> two. A name
    with commas of its own ("2,4-dimethyl…", "N,N-dimethyl…") stays one."""
    if not name:
        return []
    bits = [b.strip() for b in re.split(r',\s+|\s+(?:e|and|y)\s+', name) if b.strip()]
    if len(bits) > 1 and all(len(b.split()) <= 3 and not re.match(r'^\d', b) for b in bits):
        return bits
    return [name]


OPENERS = re.compile(r'(?:to a |a (?:solution|round|dry|flame|stirred|mixture|suspension|flask|vial|schlenk)|the (?:title|crude|reaction)|'
                     r'in a |into a |under |em um |a uma |uma solu|ao |à )', re.I)


def _back_to_heading(low, i):
    """When the model gave a procedure's first sentence ("To a solution of …") and the compound's heading with its
    label stands just before it ("2-Bromo-N-methylaniline (2.19)"), the procedure starts at that heading."""
    if not (OPENERS.match(low[i:i + 30]) or PROCEDURE_WORDS[0].search(low[i:i + 80])):   # a sentence, not a heading
        return i
    k = low.rfind('¦', max(0, i - 300), i)                     # the paragraph break before it
    if k < 0:
        return i
    prev = low.rfind('¦', max(0, k - 300), k)                  # the heading paragraph: "… (2.19)"
    head = low[prev + 1:k]
    if re.search(r'\(' + LABEL + r'\)[ .:,¶]*$', head.strip()) and not PROCEDURE_WORDS[0].search(head):
        return prev + 1 + (len(head) - len(head.lstrip()))
    return i


def ground(procedures, chunk):
    """Keep what the document says, not what the model remembers: each procedure's text is the passage of the part that
    starts at its heading (copied, not rewritten), its title that heading line, its yield read from that passage. A model of
    this size copies values between similar entries (tested on ACS SIs: products 2a-2h all given 2i's name, three yields
    copied from a neighbour), so a procedure whose heading cannot be found is kept but marked unchecked."""
    chunk = re.sub(r'(?m)^#{1,6}[ \t]*(.+?)[ \t]*$', '\\1 ¶', chunk)      # "## Procedure (Note 1)" -> "Procedure (Note 1) ¶"
    chunk = re.sub(r'\n[ \t]*\n', ' ¦ ', chunk)                    # paragraph breaks, kept as a mark
    low = _squash(chunk)
    flat = re.sub(r'\s+', ' ', chunk).strip()
    located = []
    for p in procedures:
        i = -1
        p = {**p, 'heading': p.get('heading', '').lstrip('# ')}  # Markdown marks copied by the model: not in the text searched
        for cand in (p['heading'], p.get('title', '').removeprefix('Synthesis of ').removeprefix('Preparation of ')):
            if cand and (i := _find(low, cand)) >= 0:
                break
        if i < 0:
            i = _by_label(low, p.get('heading', '') + ' ' + p.get('title', ''))
        if i >= 0:
            i = _back_to_heading(low, i)
        located.append((i, p))
    starts = sorted({i for i, _p in located if i >= 0})
    out, used = [], set()
    for i, p in located:
        if i < 0:
            out.append({**p, 'title': p.get('title') or p.get('heading', ''), 'checked': False})
            continue
        if i in used:                                             # two entries for one place in the text: one is invented
            continue
        used.add(i)
        end = next((j for j in starts if j > i), len(flat))
        span = flat[i:min(end, i + 3000)].strip()
        if ('¶' in span[:200] and not PROCEDURE_WORDS[0].search(span[:span.index('¶')])
                and re.match(r'\s*[^¶]{4,300}?\((?:' + LABEL + r')\)', span[span.index('¶') + 1:])):
            span = span[span.index('¶') + 1:].strip()             # a section title above a compound's procedure
        heading = _heading(span)
        span = re.sub(r'\s*[¶¦]\s*', ' ', span).strip()
        if (SECTION.match(heading) or SECTION.match(p.get('heading', '')) or '|' in heading
                or re.search(r'\b(?:Fig(?:ure)?s?|Scheme|Table|Figuras?|Esquemas?|Tabelas?|Tablas?|Anexos?|Gr[aá]ficos?)\b', heading[:60])
                or not PROCEDURE_WORDS[0].search(span) or not PROCEDURE_WORDS[1].search(span)):
            continue                                             # a section title, spectra or crystal data: not a procedure
        tight = _tight(span)
        names = [c for c in p.get('compounds', []) if _tight(re.sub(r'\s*\([^)]*\)', '', c.get('name', ''))) in tight]
        extra = [c['from_text'] for c in amounts_named(span)          # named with an amount, left out by the model
                 if not any(_tight(t) == _tight(n.get('name', '')) for t in c['from_text'] for n in names)]
        title = heading.strip(' .:¦¶') or p.get('title', '')
        made = _product(title)
        names = [c for c in names if not (c.get('role') == 'product' and _squash(c.get('name', '')) == _squash(title)
                                          and _squash(made) != _squash(title))]    # "Semisynthesis of X", "MTT assay": not a compound
        for product in _products(made):
            same = [c for c in names if _squash(c.get('name', '')) == _squash(product)]
            for c in same:
                c['role'] = 'product'                            # the model may list it as a reactant of its own synthesis
            if not same:
                names.append({'name': product, 'role': 'product'})   # what the heading names, as the document writes it
        names = [c for c in names if not (c.get('role') == 'product' and re.search(r',| e | and | y ', c.get('name', ''))
                                          and _products(c['name']) != [c['name']])]     # "DA-Bx, DOPA-Bx e Tyr-Bx": the three
        whole = flat[i:min(end, i + 10_000)].replace('¶', '')      # a long procedure (Org. Synth.) gives its yield pages on
        out.append({**p, 'title': title, 'text': span, 'yield': _yield(span) or _yield(whole) or '', 'compounds': names, 'checked': True,
                    **({'from_text': extra} if extra else {})})
    return out


STOP = set("""a an and are as at be by for from how in into is it of on or the to was were what which with this that these
those than then there their its used use using was obtained obtain give gave yield yields compound compounds procedure
procedures reaction reactions general described does did do made make when where who why whose""".split())
WINDOW, STEP = 1500, 1000                                       # characters per passage, and how far the next one starts


def tokens(text):
    """Words, numbers and compound labels ("2n", "9b", "gp-3", "12"): lowercase, without the common words."""
    out = []
    for t in re.findall(r'[a-z0-9]+(?:-[a-z0-9]+)*', text.lower()):
        out.append(t)
        if '-' in t:
            out += t.split('-')
    return [t for t in out if t not in STOP and (len(t) > 1 or t.isdigit())]


def labels(question):
    """Compound labels the question names: "2n", "9b", "(9)", "12", "GP-3", "S12"."""
    found = set(re.findall(r'\b(\d{1,3}[a-z]{1,2}|gp-?\d+|s\d{1,3})\b', question.lower()))
    found |= set(re.findall(r'\((\d{1,3}[a-z]{0,2})\)', question.lower()))
    found |= {x for pair in re.findall(r'\((\d{1,2}[.-]\d{1,3}[a-z]?)\)|compound\s+(\d{1,2}[.-]\d{1,3}[a-z]?)\b', question.lower())
              for x in pair if x}                                # a thesis's (1-53), (2.19), compound 5-24
    found |= set(re.findall(r'(?:compound|product|adduct|cycloadduct|entry|ester|amide|azahomocubane|benzotriazinone)\s+(\d{1,3}[a-z]{0,2})\b(?![.-]\d)', question.lower()))
    return {l.replace('gp', 'gp-').replace('gp--', 'gp-') for l in found}


def passages(docs, question, budget=24_000):
    """The passages of the library that answer the question best, up to `budget` characters, by BM25 (rare words of
    the question count more than common ones), with three boosts: a compound label of the question written as a label
    in the passage ("(2n)", "2n:", "GP-3"), the words of the question in the document's title and summary (the
    question is probably about that document), and passages next to a strong one (a procedure continues)."""
    import math
    q = tokens(question)
    if not q:
        return []
    want = labels(question)
    phrases = {m.group(0) for m in re.finditer(r'[a-z][a-z\]\[+-]{3,} \(?\d{1,3}[a-z]{0,2}\)?(?![\w])', question.lower())}
    wins = []                                                   # (doc index, start, text, tokens)
    for i, d in enumerate(docs):
        flat = re.sub(r'[ \t]+', ' ', d.text)
        for start in range(0, max(1, len(flat) - WINDOW // 2), STEP):
            w = flat[start:start + WINDOW]
            wins.append((i, start, w, tokens(w)))
    if not wins:
        return []
    n = len(wins)
    avg = sum(len(t) for *_x, t in wins) / n or 1
    df = {}
    for *_x, t in wins:
        for term in set(t):
            df[term] = df.get(term, 0) + 1
    title_terms = [set(tokens(f'{d.title} {d.summary} {" ".join((d.extracted or {}).get("keywords", []))}')) for d in docs]
    doc_prior = [sum(1 for term in set(q) if term in tt) for tt in title_terms]
    best_doc = max(doc_prior) if doc_prior else 0
    scored = []
    for k, (i, start, w, t) in enumerate(wins):
        tf = {}
        for term in t:
            tf[term] = tf.get(term, 0) + 1
        score = 0.0
        for term in set(q):
            if term in tf:
                idf = math.log(1 + (n - df[term] + 0.5) / (df[term] + 0.5))
                score += idf * tf[term] * 2.2 / (tf[term] + 1.2 * (0.25 + 0.75 * len(t) / avg))
        low = w.lower()
        for label in want:                                      # the compound itself, not just its number in passing
            if re.search(r'\(' + re.escape(label) + r'\)|(?<![\w-])' + re.escape(label) + r'[:.]\s|(?<![\w-])' + re.escape(label) + r'\b', low):
                score += 6 if re.search(r'\(' + re.escape(label) + r'\)|(?<![\w-])' + re.escape(label) + r':|compound\s+'
                                        + re.escape(label) + r'\b', low) else 2
        for phrase in phrases:                                  # "cycloadduct 12" as the question says it
            if phrase in low:
                score += 8
        if best_doc and doc_prior[i] == best_doc:
            score *= 1.6                                        # the document the question is about
        scored.append((score, k))
    scored.sort(reverse=True)
    keep, size = set(), 0
    # the strongest passages first with the one after each (a procedure goes on: its yield, its data), then the rest
    for rank_, (score, k) in enumerate(scored):
        if score <= 0 or size + WINDOW > budget:
            break
        nxt = [k + 1] if rank_ < 3 and k + 1 < n and wins[k + 1][0] == wins[k][0] else []
        for j in [k] + nxt:
            if j not in keep and size + WINDOW <= budget:
                keep.add(j)
                size += WINDOW
    # in document order, overlapping windows joined: the model reads continuous text
    out = []
    for k in sorted(keep):
        i, start, w, _t = wins[k]
        if out and out[-1][0] == i and start < out[-1][2]:
            prev_i, prev_start, prev_end, text = out[-1]
            out[-1] = (i, prev_start, start + len(w), text + w[prev_end - start:])
        else:
            out.append((i, start, start + len(w), w))
    return [(i, text.strip()) for i, _s, _e, text in out]


ANSWER_LIMIT = 4500                                             # tokens the model may think and answer in
CHARS_PER_TOKEN = 1.9                                           # chemistry text (names, numbers): about 2 (measured on SIs)


def ask(question, docs):
    # the passages must fit the model's window with its thinking and answer: Ollama otherwise cuts the prompt from
    # the front, instructions first (seen: 13,000-token prompts cut to 6,146)
    picked = passages(docs, question, budget=int((CONTEXT - ANSWER_LIMIT - 700) * CHARS_PER_TOKEN))
    if not picked:
        return None, []
    sources = sorted({i for i, _ in picked})
    numbered = {i: n + 1 for n, i in enumerate(sources)}
    context = '\n\n'.join(f'[{numbered[i]}] ({docs[i].title}{f", {docs[i].year}" if docs[i].year else ""}): {para}' for i, para in picked)
    answer = chat('You answer questions of a chemistry research group from passages of its own documents (supporting '
                  'information, theses, procedures). Answer only from the passages and cite them as [1], [2] …. Compound '
                  'numbers (2n, 9b, 12) belong to one document: use the passage of the document the question is about, not a '
                  'compound with the same number elsewhere. Give the exact values written (amounts, yields, wavelengths), and '
                  'name each reagent by the role the document gives it. '
                  'Say plainly when the passages do not answer. Answer briefly, in the language of the question.',
                  f'Passages:\n{context}\n\nQuestion: {question}', limit=ANSWER_LIMIT, think=True)
    cited = {int(n) for n in re.findall(r'\[(\d+)\]', answer)}
    return answer.strip(), [(docs[i], numbered[i] in cited) for i in sources]
