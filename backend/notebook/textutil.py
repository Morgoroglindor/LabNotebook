"""
The words of an entry (for search) and the codes written in it (for links): BT-001 is entry 1 of project BT,
BT-001-1 sample 1 of that entry, BT-S002 sample 2 of the project itself.
"""
import re

from .models import EntryLink, Experiment, Project, Sample


def plain_text(doc):
    """The text of an editor document, one line per block; crossed-out text is kept (it is still in the record)."""
    lines = []

    def inline(n):
        if n.get('type') == 'text':
            return n.get('text', '')
        if n.get('type') == 'hardBreak':
            return ' '
        if n.get('type') == 'citation':
            return citation_text(n.get('attrs') or {})
        return ''.join(inline(c) for c in n.get('content') or [])

    def walk(n):
        t = n.get('type')
        if t in ('heading', 'paragraph'):
            lines.append(inline(n))
        elif t == 'tableRow':
            lines.append(' | '.join(inline(c) for c in n.get('content') or []))
        elif t == 'fileEmbed':
            lines.append(f"[file: {(n.get('attrs') or {}).get('name', '')}]")
        elif t == 'datasetEmbed':
            lines.append(f"[data: {(n.get('attrs') or {}).get('name', '')}]")
        elif t == 'timer':
            lines.append(timer_line(n.get('attrs') or {}))
        elif t == 'solution':
            lines.append(solution_line(n.get('attrs') or {}))
        elif t == 'taskItem':
            lines.append(task_line(n, ' '.join(inline(c) for c in n.get('content') or [])))
        else:
            for c in n.get('content') or []:
                walk(c)

    walk(doc or {})
    return '\n'.join(line for line in lines if line.strip())


def _pattern(codes):
    alt = '|'.join(sorted((re.escape(c) for c in codes), key=len, reverse=True))
    num = r'(\d{3}|[1-9]\d{3,})'                # 001 ... 999, then 1000 ... (no leading zero beyond three digits)
    edge = r'A-Za-z0-9-'                        # an underscore separates: BT-001-1_run2.lcd names BT-001-1
    return re.compile(rf'(?<![{edge}])({alt})-(?:{num}(?:-([1-9]\d*))?|S{num})(?![{edge}])')


def find_codes(text, projects=None):
    """[(code, project code, entry number or None, sample number or None, project-sample number or None)]."""
    codes = list((projects or Project.objects.all()).values_list('code', flat=True))
    if not codes or not text:
        return []
    out = []
    for m in _pattern(codes).finditer(text):
        p, entry, sample, psample = m.group(1), m.group(2), m.group(3), m.group(4)
        out.append((m.group(0), p, int(entry) if entry else None, int(sample) if sample else None,
                    int(psample) if psample else None))
    return out


def resolve(code_tuple):
    """The entry or sample a found code names (None when there is no such record)."""
    _code, p, entry, sample, psample = code_tuple
    if psample is not None:
        return Sample.objects.filter(project__code=p, experiment__isnull=True, number=psample).first()
    exp = Experiment.objects.filter(project__code=p, number=entry).first()
    if exp is None or sample is None:
        return exp
    return Sample.objects.filter(experiment=exp, number=sample).first()


def update_links(exp):
    """Rebuild the entry's links from the codes in its text (its own code is not a link)."""
    found = {}
    for c in find_codes(exp.text):
        if c[0] != exp.code:
            found[c[0]] = resolve(c)
    EntryLink.objects.filter(source=exp).exclude(code__in=found).delete()
    for code, target in found.items():
        EntryLink.objects.update_or_create(source=exp, code=code, defaults=dict(
            experiment=target if isinstance(target, Experiment) else None,
            sample=target if isinstance(target, Sample) else None))


def timer_line(a):
    """'[timer: Reflux, 180 min, 2026-11-20 10:02 → 13:02]' for search and archives."""
    import datetime
    out = f"[timer: {a.get('label', '')}, {float(a.get('minutes') or 0):g} min"
    try:
        start = datetime.datetime.fromisoformat(str(a['startedAt']).replace('Z', '+00:00'))
        stop = a.get('stoppedAt')
        end = (datetime.datetime.fromisoformat(str(stop).replace('Z', '+00:00')) if stop
               else start + datetime.timedelta(minutes=float(a.get('minutes') or 0)))
        out += f", {start:%Y-%m-%d %H:%M} → {end:%H:%M} UTC" + (' (stopped early)' if stop else '')
    except (KeyError, TypeError, ValueError):
        out += ', not started'
    return out + (f", {a['by']}" if a.get('by') else '') + ']'


def task_line(n, text):
    """'[x] add the catalyst (2026-11-20 10:32 UTC, Ana)' or '[ ] start heating': a checklist step and when it was ticked."""
    a = n.get('attrs') or {}
    if not a.get('checked'):
        return f'[ ] {text}'
    when = str(a.get('checkedAt') or '')[:16].replace('T', ' ')
    extra = ', '.join(x for x in ((when + ' UTC') if when else '', a.get('by') or '') if x)
    return f'[x] {text}' + (f' ({extra})' if extra else '')


def citation_text(a):
    """'(Smith et al. 2021, doi:10.1021/jacs.1c01234)': the DOI stays in the words, so search and the reference list
    find the entries citing a paper."""
    return f"({a.get('label') or 'ref'}, doi:{a.get('doi', '')})"


def solution_line(a):
    """'[solution: 10 mM benzoic acid in MeCN, 25 mL: weigh 30.53 mg (M 122.12 g/mol)]' for search and archives."""
    return f"[solution: {a.get('summary') or a.get('label') or ''}]"


def strip_for_repeat(doc):
    """An entry's text for a repeat: the plan without what belonged to the first run (dates, files, data, crossings-out)."""
    def clean(n):
        if n.get('type') in ('dateStamp', 'fileEmbed', 'datasetEmbed'):
            return None
        if n.get('type') == 'taskItem':                               # the steps stay, unticked
            n = {**n, 'attrs': {**(n.get('attrs') or {}), 'checked': False, 'checkedAt': None, 'by': ''}}
        if n.get('type') == 'timer':                                  # the plan keeps the timer, not its run
            return {**n, 'attrs': {**(n.get('attrs') or {}), 'id': '', 'startedAt': None, 'stoppedAt': None, 'by': ''}}
        if n.get('type') == 'text':
            return None if any(m.get('type') == 'strike' for m in n.get('marks') or []) else n
        if 'content' in n:
            return {**n, 'content': [c for c in (clean(x) for x in n['content']) if c is not None]}
        return n
    return clean(doc or {'type': 'doc', 'content': []}) or {'type': 'doc', 'content': []}
