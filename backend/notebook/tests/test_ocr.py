"""OCR of scanned library documents: Tesseract's output turned into text (with chemistry's usual misreadings
corrected and the labels of drawn structures left out), scanned uploads read in the background, and a real OCR run
where the server has Tesseract (the Docker image)."""
import subprocess
import types

import pytest
from django.contrib.auth.models import User
from django.core.files.uploadedfile import SimpleUploadedFile
from rest_framework.test import APIClient

from notebook import pdf_markdown, views_knowledge
from notebook.models import KnowledgeDoc

pdfium = pytest.importorskip('pypdfium2')
pytestmark = pytest.mark.django_db


@pytest.fixture(autouse=True)
def media(tmp_path, settings):
    settings.MEDIA_ROOT = tmp_path / 'media'


def as_scan(pdf_bytes, dpi=200):
    """A PDF turned into pictures of its pages (no text left), as a scanner gives."""
    import io
    src = pdfium.PdfDocument(pdf_bytes)
    scan = pdfium.PdfDocument.new()
    for k in range(len(src)):
        w, h = src[k].get_size()
        page = scan.new_page(w, h)
        img = pdfium.PdfImage.new(scan)
        img.set_bitmap(src[k].render(scale=dpi / 72, grayscale=True))
        img.set_matrix(pdfium.PdfMatrix().scale(w, h))
        page.insert_obj(img)
        page.gen_content()
    buf = io.BytesIO()
    scan.save(buf)
    return buf.getvalue()


def scanned_pdf(pages=2):
    from notebook.tests.test_pdf_markdown import make_pdf
    return as_scan(make_pdf([[(72, 700, 11, False, 'x')] for _ in range(pages)]), dpi=30)


TSV = '\n'.join(['level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext',
                 '1\t1\t0\t0\t0\t0\t0\t0\t2550\t3300\t-1\t'] + [
    f'5\t1\t1\t1\t{ln}\t{i}\t{300 + 160 * i}\t{400 + 60 * ln}\t140\t40\t{conf}\t{w}'
    for ln, words, conf in [
        (1, 'Methyl benzoate (2a). The acid (1.22 g) in MeOH was heated', 92),
        (2, 'and dried over MgSO, in CDCls; 81% yield.', 90),
        (3, "'H NMR (400 MHz) δ 8.04 (d, 2H).", 88),
        (5, 'H Cl Ee cl A N. NH', 70),                     # a drawn structure's labels
        (7, 'blurred smudge text here', 20)]                # Tesseract unsure
    for i, w in enumerate(words.split(), 1)])


def test_tesseract_words_become_lines_with_chemistry_corrected(monkeypatch):
    monkeypatch.setattr(subprocess, 'run', lambda *a, **k: types.SimpleNamespace(returncode=0, stdout=TSV, stderr=''))
    lines, height, width = pdf_markdown._tesseract('page.pgm', 792, 612, normal=11.0)
    text = ' '.join(l.text for l in lines)
    assert 'MgSO4 in CDCl3;' in text and '1H NMR (400 MHz)' in text          # "MgSO," "CDCls" "'H NMR"
    assert 'Ee cl' not in text and 'smudge' not in text                      # labels of a drawing, unsure words
    assert all(l.size == 11.0 for l in lines) and 0 < lines[0].y0 < lines[0].y1 <= height


def test_a_scanned_upload_is_read_by_ocr_in_the_background(monkeypatch):
    ana = User.objects.create_user('ana', password='a-long-password-1', is_staff=True)
    c = APIClient()
    c.force_authenticate(ana)
    monkeypatch.delenv('AI_ASSISTANT', raising=False)
    monkeypatch.setattr(pdf_markdown, 'ocr_available', lambda: True)
    page = [pdf_markdown.Line(72, 500, 700, 712, 'Methyl benzoate (2a). The acid (1.22 g) was heated; 81% yield.', 11, False)]
    monkeypatch.setattr(pdf_markdown, 'ocr_pages', lambda data, indices, normal=10.0: {i: list(page) for i in indices})
    later = []
    monkeypatch.setattr(views_knowledge, '_ocr_later', lambda doc_id, analyse=False, mode='auto': later.append((doc_id, mode)))
    r = c.post('/api/knowledge/', {'file': SimpleUploadedFile('thesis.pdf', scanned_pdf(), content_type='application/pdf'),
                                   'title': 'Old thesis'}, format='multipart')
    assert r.status_code == 201 and r.data['status'] == 'reading' and later == [(r.data['id'], 'auto')]   # answered at once
    views_knowledge._ocr_now(*later[0])                                       # what the background thread does
    doc = KnowledgeDoc.objects.get(pk=r.data['id'])
    assert doc.status == 'read' and doc.ocr_pages == 2 and 'Methyl benzoate (2a)' in doc.text
    assert c.get(f'/api/knowledge/{doc.id}/').data['ocr_pages'] == 2
    assert c.get('/api/knowledge/settings/').data['ocr'] is True
    # read again on request (every scanned page); not by a member who is not an administrator
    eve = User.objects.create_user('eve', password='a-long-password-2')
    e = APIClient()
    e.force_authenticate(eve)
    assert e.post(f'/api/knowledge/{doc.id}/ocr/', {}, format='json').status_code == 403
    assert c.post(f'/api/knowledge/{doc.id}/ocr/', {}, format='json').data['status'] == 'reading' and later[-1] == (doc.id, 'all')
    # a restart while it is read puts it back, to be read again
    from django.core.management import call_command
    call_command('read_pending')
    doc.refresh_from_db()
    assert doc.status == 'read' and 'restarted' in doc.error


def test_without_ocr_a_scan_is_kept_unread(monkeypatch):
    ana = User.objects.create_user('ana', password='a-long-password-1', is_staff=True)
    c = APIClient()
    c.force_authenticate(ana)
    monkeypatch.setattr(pdf_markdown, 'ocr_available', lambda: False)
    r = c.post('/api/knowledge/', {'file': SimpleUploadedFile('page.png', b'\x89PNG\r\n\x1a\n', content_type='image/png'),
                                   'title': 'A photo of a page'}, format='multipart')
    assert r.status_code == 201 and r.data['status'] == 'stored' and r.data['has_text'] is False
    assert c.post(f"/api/knowledge/{r.data['id']}/ocr/", {}, format='json').status_code == 400


@pytest.mark.skipif(not pdf_markdown.ocr_available(), reason='no Tesseract here (the Docker image has it)')
def test_real_ocr_of_a_drawn_page():
    from notebook.tests.test_pdf_markdown import make_pdf
    text = make_pdf([[(72, 700, 12, False, 'Methyl benzoate (2a). Benzoic acid (1.22 g, 10.0 mmol) in methanol'),
                      (72, 684, 12, False, 'was heated under reflux for 4 h, which gave the ester (1.09 g, 81% yield).')]])
    info = {}
    md = pdf_markdown.to_markdown(as_scan(text), ocr='auto', info=info)
    assert info['ocr_pages'] == 1
    assert 'Methyl benzoate (2a)' in md and '81% yield' in md and '10.0 mmol' in md
