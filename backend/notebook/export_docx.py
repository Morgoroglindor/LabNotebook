"""
The final procedure of an entry as a Word document: title, reaction scheme, reagents table, the procedure text
(the editor's JSON: headings, paragraphs with bold / italic / sub- and superscript, lists, tables, images placed in
it), and a line saying which notebook entry and version it comes from.
"""
import base64
import io

from docx import Document
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.shared import Cm, Pt, RGBColor

from .models import Attachment

GREY = RGBColor(0x66, 0x70, 0x7A)


def _runs(par, nodes, base=None):
    for n in nodes or []:
        if n.get('type') == 'hardBreak':
            par.add_run().add_break()
            continue
        if n.get('type') != 'text':
            continue
        marks = {m['type'] for m in n.get('marks') or []} | set(base or ())
        if 'strike' in marks:                                       # crossed out in the notebook: not in the procedure
            continue
        r = par.add_run(n.get('text', ''))
        r.bold = 'bold' in marks or None
        r.italic = 'italic' in marks or None
        r.underline = 'underline' in marks or None
        if 'subscript' in marks:                                    # (both share one Word property: set only the one used)
            r.font.subscript = True
        elif 'superscript' in marks:
            r.font.superscript = True


def _blocks(doc, nodes, experiment, list_style=None):
    for n in nodes or []:
        t = n.get('type')
        if t == 'heading':
            h = doc.add_heading(level=min(int((n.get('attrs') or {}).get('level', 2)), 3))
            _runs(h, n.get('content'))
        elif t == 'paragraph':
            p = doc.add_paragraph(style=list_style) if list_style else doc.add_paragraph()
            _runs(p, n.get('content'))
        elif t in ('bulletList', 'orderedList'):
            style = 'List Bullet' if t == 'bulletList' else 'List Number'
            for item in n.get('content') or []:
                _blocks(doc, item.get('content'), experiment, style)
        elif t == 'blockquote':
            _blocks(doc, n.get('content'), experiment)
        elif t == 'table':
            rows = n.get('content') or []
            cols = max((len(r.get('content') or []) for r in rows), default=0)
            if not cols:
                continue
            table = doc.add_table(rows=len(rows), cols=cols)
            table.style = 'Light Grid Accent 1'
            for i, row in enumerate(rows):
                for j, cell in enumerate(row.get('content') or []):
                    c = table.cell(i, j)
                    c.paragraphs[0].text = ''
                    for k, para in enumerate(cell.get('content') or []):
                        p = c.paragraphs[0] if k == 0 else c.add_paragraph()
                        _runs(p, para.get('content'), ['bold'] if cell.get('type') == 'tableHeader' else None)
        elif t == 'fileEmbed':
            a = Attachment.objects.filter(pk=(n.get('attrs') or {}).get('id'), experiment=experiment).first()
            if a and a.is_image:
                with a.file.open('rb') as f:
                    doc.add_picture(io.BytesIO(f.read()), width=Cm(8))
                cap = doc.add_paragraph(a.original_name)
                cap.runs[0].font.size, cap.runs[0].font.color.rgb = Pt(8), GREY
        # date stamps and data cards are notebook bookkeeping: not part of a procedure


def _document():
    doc = Document()
    st = doc.styles['Normal']
    st.font.name, st.font.size = 'Calibri', Pt(11)
    for s in doc.sections:
        s.left_margin = s.right_margin = Cm(2.2)
    return doc


def procedure_docx(experiment, title, scheme, reagents, body, source):
    doc = _document()
    _procedure(doc, experiment, title, scheme, reagents, body, source, level=1)
    out = io.BytesIO()
    doc.save(out)
    return out.getvalue()


def si_docx(title, intro, parts):
    """Several final procedures in one document: a paper's or a chapter's Supporting Information."""
    doc = _document()
    doc.add_heading(title, level=0)
    for para in (intro or '').split(chr(10) * 2):
        if para.strip():
            doc.add_paragraph(para.strip())
    for i, p in enumerate(parts):
        if i:
            doc.add_paragraph()
        _procedure(doc, p['experiment'], p['heading'], p['scheme'], p['reagents'], p['body'], p['source'], level=2)
    out = io.BytesIO()
    doc.save(out)
    return out.getvalue()


def thesis_docx(meta, chapters, references):
    """A thesis's experimental part (or the whole of its chemistry): a title page, then each chapter with its opening
    text and its entries' procedures (scheme, reagents, procedure, characterisation), then the references cited in
    those entries, numbered in the order they are first cited."""
    from docx.enum.text import WD_BREAK
    doc = _document()
    for _ in range(6):
        doc.add_paragraph()
    t = doc.add_paragraph()
    t.alignment = WD_ALIGN_PARAGRAPH.CENTER
    run = t.add_run(meta.get('title') or 'Thesis')
    run.bold, run.font.size = True, Pt(22)
    for line, size in ((meta.get('author'), 14), (meta.get('degree'), 12), (meta.get('institution'), 12), (meta.get('year'), 12)):
        if line:
            p = doc.add_paragraph()
            p.alignment = WD_ALIGN_PARAGRAPH.CENTER
            p.add_run(str(line)).font.size = Pt(size)
    doc.paragraphs[-1].add_run().add_break(WD_BREAK.PAGE)
    for n, ch in enumerate(chapters, 1):
        doc.add_heading(f"{n}. {ch.get('title') or 'Chapter'}", level=1)
        for para in (ch.get('intro') or '').split(chr(10) * 2):
            if para.strip():
                doc.add_paragraph(para.strip())
        for i, part in enumerate(ch.get('parts') or []):
            if i:
                doc.add_paragraph()
            _procedure(doc, part['experiment'], part['heading'], part['scheme'], part['reagents'], part['body'], part['source'], level=2)
        if n < len(chapters):
            doc.add_paragraph().add_run().add_break(WD_BREAK.PAGE)
    if references:
        doc.add_heading('References', level=1)
        for i, text in enumerate(references, 1):
            p = doc.add_paragraph()
            p.add_run(f'({i}) ').bold = True
            p.add_run(text)
    out = io.BytesIO()
    doc.save(out)
    return out.getvalue()


def _procedure(doc, experiment, title, scheme, reagents, body, source, level=1):
    doc.add_heading(title, level=level)
    if scheme and isinstance(scheme, str) and scheme.startswith('data:image/png;base64,'):
        doc.add_picture(io.BytesIO(base64.b64decode(scheme.split(',', 1)[1])), width=Cm(15))
        doc.paragraphs[-1].alignment = WD_ALIGN_PARAGRAPH.CENTER
    if reagents:
        heads = ['Compound', 'MW (g/mol)', 'Amount', 'n', 'Equiv.']
        table = doc.add_table(rows=1, cols=len(heads))
        table.style = 'Light List Accent 1'
        table.alignment = WD_TABLE_ALIGNMENT.CENTER
        for c, text in zip(table.rows[0].cells, heads):
            c.paragraphs[0].add_run(text).bold = True
        for r in reagents:
            cells = table.add_row().cells
            _formula(cells[0].paragraphs[0], r.get('name') or r.get('formula') or '')
            for c, key in zip(cells[1:], ('mw', 'amount', 'moles', 'equiv')):
                c.paragraphs[0].add_run(str(r.get(key) or ''))
                c.paragraphs[0].alignment = WD_ALIGN_PARAGRAPH.RIGHT
        doc.add_paragraph()
    _blocks(doc, (body or {}).get('content'), experiment)
    if source:
        p = doc.add_paragraph()
        r = p.add_run(source)
        r.font.size, r.font.color.rgb, r.italic = Pt(8), GREY, True


def _formula(par, text):
    """C9H9NO4 with the digits as subscripts (a name with digits, like 'cyclo-DOPA 2', is left as it is)."""
    import re
    if not re.fullmatch(r'(?:[A-Z][a-z]?\d*|\(|\)\d*)+[+-]?', text):
        par.add_run(text)
        return
    for part in re.findall(r'\d+|\D+', text):
        r = par.add_run(part)
        r.font.subscript = part.isdigit() or None
