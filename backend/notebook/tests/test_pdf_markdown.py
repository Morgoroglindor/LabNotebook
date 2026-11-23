"""The notebook's own PDF reader (pdf_markdown.py), on PDFs written here line by line, as a journal's would be."""
import pytest

pytest.importorskip('pdfminer')
from notebook.pdf_markdown import to_markdown  # noqa: E402


@pytest.fixture(autouse=True, params=['pdfium', 'pdfminer'])
def reader(request, monkeypatch):
    """Every test with both readers: pdfium (the default, fast) and pdfminer (the fallback)."""
    if request.param == 'pdfium':
        pytest.importorskip('pypdfium2')
    monkeypatch.setenv('READER', request.param)
    return request.param


def make_pdf(pages):
    """A PDF of letter pages; each page a list of (x, y, size, bold, text). Helvetica, so no font files are needed."""
    objs = ['<< /Type /Catalog /Pages 2 0 R >>', None,
            '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>']
    kids = []
    for lines in pages:
        ops = ''.join(f'BT /{"F2" if bold else "F1"} {size} Tf {x} {y} Td ({text.replace("(", chr(92) + "(").replace(")", chr(92) + ")")}) Tj ET\n'
                      for x, y, size, bold, text in lines)
        objs.append(f'<< /Length {len(ops)} >>\nstream\n{ops}endstream')
        objs.append(f'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents {len(objs)} 0 R '
                    f'/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> >>')
        kids.append(len(objs))
    objs[1] = f'<< /Type /Pages /Kids [{" ".join(f"{k} 0 R" for k in kids)}] /Count {len(kids)} >>'
    out, offsets = '%PDF-1.4\n', []
    for i, o in enumerate(objs, 1):
        offsets.append(len(out))
        out += f'{i} 0 obj\n{o}\nendobj\n'
    xref = len(out)
    out += f'xref\n0 {len(objs) + 1}\n0000000000 65535 f \n' + ''.join(f'{o:010d} 00000 n \n' for o in offsets)
    out += f'trailer\n<< /Size {len(objs) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n'
    return out.encode('latin-1')


def page(n, body):
    return [(72, 750, 9, False, 'J. Org. Lab. 2026, 12, 345-360'), *body, (300, 40, 9, False, f'S{n}')]


def test_paragraphs_headings_and_page_furniture():
    p1 = page(1, [
        (72, 700, 16, True, 'Supporting Information'),
        (72, 660, 11, True, 'General Procedure A'),
        (90, 640, 11, False, 'To a solution of the acid (1.0 mmol) in THF (5 mL) was added ethyl chloro-'),
        (72, 626, 11, False, 'formate (1.2 mmol), and the mixture was stirred at 0 C for 2 h. The reac-'),
        (72, 612, 11, False, 'tion was then quenched with water.'),
        (90, 590, 11, True, 'Methyl 4-(6-phenoxyhexyl)tetrahydro-2H-'),
        (72, 576, 11, False, 'thiopyran-4-carboxylate (9). Prepared by General Procedure A from the acid'),
        (72, 562, 11, False, '(296 mg, 1.00 mmol), which gave the ester (300 mg, 96%) as a colourless oil. The reaction was'),
        (72, 548, 11, False, 'complete after 24 h and the product was purified by chromatography on silica gel, eluting'),
    ])
    p2 = page(2, [
        (72, 700, 11, False, 'with hexanes and ethyl acetate.'),
        (90, 680, 11, False, '1H NMR (400 MHz, CDCl3) d 7.26 (m, 2H).'),
    ])
    p3 = page(3, [(90, 700, 11, False, 'The reaction was repeated on a larger scale and gave the same result.')])
    md = to_markdown(make_pdf([p1, p2, p3]))
    assert '# Supporting Information' in md
    assert '### General Procedure A\n\nTo a solution' in md                      # a bold line on its own: a heading
    assert 'ethyl chloroformate (1.2 mmol)' in md and 'The reaction was then quenched' in md   # words broken at line ends
    assert 'Methyl 4-(6-phenoxyhexyl)tetrahydro-2H-thiopyran-4-carboxylate (9). Prepared' in md  # a name keeps its hyphen
    assert 'eluting with hexanes and ethyl acetate.' in md                       # a paragraph goes on over the page break
    assert '\n\n1H NMR (400 MHz' in md                                           # an indented line starts a paragraph
    assert 'J. Org. Lab.' not in md and '\nS1\n' not in md and 'S2' not in md   # running head and page numbers left out


def test_two_columns_are_read_one_after_the_other():
    left = [(50, 700 - 14 * i, 10, False, f'Left column line {i} of the article text, which goes on') for i in range(8)]
    right = [(320, 700 - 14 * i, 10, False, f'Right column line {i} of the article text, which goes on') for i in range(8)]
    md = to_markdown(make_pdf([[(50, 740, 14, False, 'A title across the page'), *left, *right]]))
    assert md.index('Left column line 7') < md.index('Right column line 0')
    assert 'Left column line 0 of the article text, which goes on Right column line 0' not in md   # not side by side


def test_a_table_stays_a_table():
    rows = [('entry', 'catalyst', 'yield'), ('1', 'FeCl2', '85%'), ('2', 'FeBr2', '62%')]
    lines = [(x, 600 - 16 * r, 10, False, cell) for r, row in enumerate(rows) for x, cell in zip((72, 200, 330), row)]
    md = to_markdown(make_pdf([[(72, 650, 10, False, 'Table S1. Effect of the catalyst.'), *lines]]))
    assert '| entry | catalyst | yield |' in md and '| 2 | FeBr2 | 62% |' in md


def test_a_word_file_in_its_order(reader):
    import io
    import docx
    from notebook.views_knowledge import docx_markdown
    d = docx.Document()
    d.add_heading('Experimental part', level=1)
    d.add_paragraph('Methyl benzoate (2a). Benzoic acid (1.22 g) in MeOH was heated.')
    t = d.add_table(rows=2, cols=3)
    for cell, text in zip(t.rows[0].cells + t.rows[1].cells, ['entry', 'catalyst', 'yield', '1', 'H2SO4', '81%']):
        cell.text = text
    d.add_paragraph('The ester was distilled.')
    buf = io.BytesIO()
    d.save(buf)
    md = docx_markdown(buf.getvalue())
    assert md.startswith('# Experimental part\n\nMethyl benzoate (2a).')
    assert md.index('| entry | catalyst | yield |') < md.index('The ester was distilled.')     # the table in its place
    assert '| 1 | H2SO4 | 81% |' in md


def test_a_heading_broken_at_a_hyphen_is_one_heading_again():
    from notebook.pdf_markdown import rejoin
    text = ('9.2 1,5-Bis(3-methoxyphenyl)penta-1,4-dien-3-\n\n### one, Compound 1-53\n\nProcedure:\n\n'
            '| a | b- |\n\n| c |\n\nA well-\n\nknown fact.\n\nEnd -\n\nmore')
    out = rejoin(text)
    assert '### 9.2 1,5-Bis(3-methoxyphenyl)penta-1,4-dien-3-one, Compound 1-53' in out
    assert '| a | b- |\n\n| c |' in out and 'A well-known fact.' in out and 'End -\n\nmore' in out   # tables and dashes stay
