"""
The archive of a signed entry: one zip made at the moment of signing and never changed, holding

    entry.html     the page as it was signed (readable in any browser, images included)
    entry.json     everything about it: text, drawing, stoichiometry, procedure, samples, signatures, history
    scheme.png     the reaction as drawn (when the browser sent it)
    files/...      every file placed in the entry and every raw instrument file of its samples
    MANIFEST.txt   the SHA-256 of each of these

The SHA-256 of the zip itself is kept with the entry and shown on the page: anyone can check a copy of the archive
(sha256sum, Get-FileHash) against it, years later, without the notebook.
"""
import base64
import hashlib
import html
import json
import re
import tempfile
import zipfile

from django.core.files import File
from django.utils import timezone

from .models import AuditEvent, Dataset


def _inline(n):
    if n.get('type') == 'hardBreak':
        return '<br>'
    if n.get('type') == 'citation':
        from .textutil import citation_text
        return html.escape(citation_text(n.get('attrs') or {}))
    if n.get('type') != 'text':
        return ''.join(_inline(c) for c in n.get('content') or [])
    t = html.escape(n.get('text', ''))
    for m in n.get('marks') or []:
        tag = {'bold': 'b', 'italic': 'i', 'underline': 'u', 'strike': 's', 'subscript': 'sub', 'superscript': 'sup'}.get(m.get('type'))
        if tag:
            t = f'<{tag}>{t}</{tag}>'
    return t


def _html(n, files):
    t = n.get('type')
    kids = ''.join(_html(c, files) for c in n.get('content') or [])
    a = n.get('attrs') or {}
    if t == 'doc':
        return kids
    if t == 'heading':
        return f"<h{a.get('level', 2) + 1}>{_inline(n)}</h{a.get('level', 2) + 1}>"
    if t == 'paragraph':
        return f'<p>{_inline(n)}</p>'
    if t in ('bulletList', 'orderedList'):
        tag = 'ul' if t == 'bulletList' else 'ol'
        return f'<{tag}>{kids}</{tag}>'
    if t == 'listItem':
        return f'<li>{kids}</li>'
    if t == 'taskList':
        return f'<ul class="tasks">{kids}</ul>'
    if t == 'taskItem':
        from .textutil import task_line
        text = ' '.join(_inline(c) for c in n.get('content') or [])            # (escaped already)
        when = task_line(n, '')[4:].strip()                                     # '(2026-11-20 10:32 UTC, Ana)'
        return f'<li>{"☑" if (n.get("attrs") or {}).get("checked") else "☐"} {text} <span class="when">{html.escape(when)}</span></li>'
    if t == 'blockquote':
        return f'<blockquote>{kids}</blockquote>'
    if t == 'table':
        return f'<table>{kids}</table>'
    if t == 'tableRow':
        return f'<tr>{kids}</tr>'
    if t in ('tableCell', 'tableHeader'):
        tag = 'th' if t == 'tableHeader' else 'td'
        return f'<{tag}>{"".join(_inline(c) for c in n.get("content") or [])}</{tag}>'
    if t == 'dateStamp':
        return f'<p class="date">— {html.escape(str(a.get("date", ""))[:10])} · {html.escape(a.get("author", ""))} —</p>'
    if t == 'fileEmbed':
        path = files.get(('attachment', a.get('id')))
        if path and str(a.get('contentType', '')).startswith('image/'):
            return f'<figure><img src="{html.escape(path)}" alt=""><figcaption>{html.escape(a.get("name", ""))}</figcaption></figure>'
        return f'<p class="file">[file: <a href="{html.escape(path or "")}">{html.escape(a.get("name", ""))}</a>]</p>'
    if t == 'timer':
        from .textutil import timer_line
        return f'<p class="file">⏱ {html.escape(timer_line(a)[1:-1])}</p>'
    if t == 'solution':
        from .textutil import solution_line
        return f'<p class="file">⚗ {html.escape(solution_line(a)[1:-1])}</p>'
    if t == 'datasetEmbed':
        path = files.get(('dataset', a.get('id')))
        return f'<p class="file">[data: <a href="{html.escape(path or "")}">{html.escape(a.get("name", ""))}</a>]</p>'
    return kids


def _safe(name):
    """A file name inside the archive that cannot point elsewhere when it is unpacked (Windows also reads backslashes and colons)."""
    return re.sub(r'[\\/:*?"<>|\x00-\x1f]', '_', name).strip(' .') or 'file'


def build(exp, scheme_png=None):
    """Make the archive of a (just signed) entry, store it, return its SHA-256."""
    # written to a temporary file, the stored files copied in pieces: a signed entry with large data files does not
    # have to fit in the server's memory
    buf, manifest, files = tempfile.TemporaryFile(), [], {}
    z = zipfile.ZipFile(buf, 'w', zipfile.ZIP_DEFLATED, allowZip64=True)

    def put(name, data):
        z.writestr(name, data)
        manifest.append(f'{hashlib.sha256(data).hexdigest()}  {name}')

    def put_file(name, field):
        h = hashlib.sha256()
        with field.open('rb') as src, z.open(name, 'w', force_zip64=True) as dst:
            for chunk in iter(lambda: src.read(1 << 20), b''):
                h.update(chunk)
                dst.write(chunk)
        manifest.append(f'{h.hexdigest()}  {name}')

    for a in exp.attachments.all():
        name = f'files/attachments/{a.pk}-{_safe(a.original_name)}'
        put_file(name, a.file)
        files[('attachment', a.pk)] = name
    from django.db.models import Q
    datasets = Dataset.objects.filter(Q(experiment=exp) | Q(experiment__isnull=True, sample__experiment=exp)).select_related(
        'project', 'experiment__project', 'sample__project', 'sample__experiment__project')
    for d in datasets:
        name = f'files/data/{d.label}/{d.pk}-{_safe(d.original_name)}'
        put_file(name, d.file)
        files[('dataset', d.pk)] = name
    if scheme_png and scheme_png.startswith('data:image/png;base64,'):
        put('scheme.png', base64.b64decode(scheme_png.split(',', 1)[1]))

    who = lambda u: (u.get_full_name() or u.username) if u else None
    when = lambda t: timezone.localtime(t).isoformat() if t else None
    record = dict(
        code=exp.code, project=dict(code=exp.project.code, name=exp.project.name), title=exp.title, status=exp.status,
        started=when(exp.created_at), author=who(exp.created_by), version=exp.version,
        signed_by=who(exp.signed_by), signed_at=when(exp.signed_at),
        body=exp.body, drawing=exp.drawing, smiles=exp.smiles, molecules=exp.molecules, stoich=exp.stoich,
        procedure=exp.procedure, repeat_of=exp.repeat_of.code if exp.repeat_of_id else None,
        samples=[dict(code=s.code, name=s.name, smiles=s.smiles, inchikey=s.inchikey, notes=s.notes) for s in exp.samples.all()],
        data_files=[dict(sample=d.sample.code if d.sample_id else '', name=d.original_name, sha256=d.sha256, reader=d.reader, technique=d.technique,
                         summary=d.summary, file=files[('dataset', d.pk)]) for d in datasets],
        attachments=[dict(name=a.original_name, sha256=a.sha256, file=files[('attachment', a.pk)]) for a in exp.attachments.all()],
        history=[dict(at=when(e.at), user=who(e.user), action=e.action, detail=e.detail, version=e.version)
                 for e in AuditEvent.objects.filter(experiment=exp).select_related('user').order_by('at', 'id')],
    )
    put('entry.json', json.dumps(record, indent=2, ensure_ascii=False, default=str).encode())
    page = f"""<!doctype html><html><head><meta charset="utf-8"><title>{html.escape(exp.code)} {html.escape(exp.title)}</title>
<style>body{{font-family:Segoe UI,Calibri,sans-serif;max-width:820px;margin:2rem auto;line-height:1.5;color:#1e2226}}
img{{max-width:100%}} table{{border-collapse:collapse}} td,th{{border:1px solid #ccc;padding:.2rem .5rem}}
.meta{{color:#666}} .date{{color:#3a3f47;font-weight:600}} .sig{{margin-top:2rem;border-top:2px solid #ddd;padding-top:.6rem}}</style></head><body>
<p class="meta">{html.escape(exp.project.code)} · {html.escape(exp.project.name)} · {html.escape(exp.code)} · version {exp.version}</p>
<p class="date">{html.escape(record['started'][:10])}</p><h1>{html.escape(exp.title)}</h1>
<p class="meta">by {html.escape(record['author'] or '')}</p>
{'<img src="scheme.png" alt="Reaction scheme">' if 'scheme.png' in z.namelist() else ''}
{_html(exp.body or {}, files)}
<div class="sig">Signed by <b>{html.escape(record['signed_by'] or '')}</b> on {html.escape(record['signed_at'] or '')}</div>
</body></html>"""
    put('entry.html', page.encode())
    z.writestr('MANIFEST.txt', f'Archive of {exp.code} "{exp.title}", signed by {record["signed_by"]} on {record["signed_at"]}\n'
                               f'SHA-256 of each file:\n' + '\n'.join(manifest) + '\n')
    z.close()
    buf.seek(0)
    h = hashlib.sha256()
    for chunk in iter(lambda: buf.read(1 << 20), b''):
        h.update(chunk)
    digest = h.hexdigest()
    buf.seek(0)
    exp.archive.save(f'{exp.project.code}/{exp.code}-v{exp.version}.zip', File(buf), save=False)
    buf.close()
    exp.archive_sha256 = digest
    exp.save(update_fields=['archive', 'archive_sha256'])
    return digest
