"""The knowledge library: the lab's past work (group papers, theses, old procedures, notes) added by administrators, so
that newer entries are linked to what the lab already did.

Without AI: the text of each document is read on upload (PDF, Word, text) and searched; an entry shows the documents
that mention its compounds or words. With the AI assistant (AI_ASSISTANT=on in .env) a model reads a document and lists
its procedures and compounds (with SMILES where the text gives the structure), and answers questions about the
library, citing the documents. AI_PROVIDER=local (the default) runs an open model on the server itself (ai_local.py:
free, nothing leaves the machine); AI_PROVIDER=anthropic uses Claude through Anthropic's API (ANTHROPIC_API_KEY; the
documents are sent to Anthropic, billed per use).

    /knowledge/?q=                     the library (members of a document's project, or everyone for lab-wide ones)
    POST /knowledge/                   add a document (administrators): file, title, kind, authors, year, doi, project
    POST /knowledge/<id>/analyse/      the AI reads it (administrators; in the background)
    GET  /knowledge/<id>/file/         the original file
    GET  /knowledge/related/?experiment=<id>   the documents an entry relates to
    POST /knowledge/ask/ {question}    an answer from the library, with the documents it used
    GET  /knowledge/settings/          whether the AI assistant is on
"""
import hashlib
import io
import json
import logging
import os
import re
import threading

from django.db import close_old_connections
from django.db.models import Q
from django.utils import timezone
from rest_framework import serializers, status, viewsets
from rest_framework.decorators import action, api_view
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError
from rest_framework.response import Response

from .models import Experiment, KnowledgeDoc, Project, audit
from .permissions import visible_projects
from .serializers import UserSerializer

log = logging.getLogger('notebook')
MODEL = 'claude-opus-5-5'
MAX_UPLOAD = 100 * 1024 * 1024
MAX_TEXT = 600_000                    # characters kept for search (a thesis fits); the AI reads the whole PDF itself


def provider():
    return 'anthropic' if os.environ.get('AI_PROVIDER', 'local').strip().lower() == 'anthropic' else 'local'


def ai_on():
    on = os.environ.get('AI_ASSISTANT', '').strip().lower() in ('on', '1', 'yes', 'true')
    return on and (provider() == 'local' or bool(os.environ.get('ANTHROPIC_API_KEY')))


def model_name():
    from .ai_local import LOCAL_MODEL
    return f'{LOCAL_MODEL} (on this server)' if provider() == 'local' else MODEL


def visible_docs(user):
    """The whole lab's documents, the research group's (a group library: those of one's own group; all, for someone in
    no group), and those of the projects one reads."""
    from .models import group_of
    g = group_of(user)
    lab = Q(project__isnull=True) & (Q(group__isnull=True) | Q(group_id=g) if g is not None else Q())
    return KnowledgeDoc.objects.filter(lab | Q(project__in=visible_projects(user)))


# --------------------------------------------------------------------------------------------------- reading text
IMAGES = ('.png', '.jpg', '.jpeg', '.tif', '.tiff')


def read_text(data, name, ocr=None, info=None):
    """The words of a PDF, Word, text or image file ('' when it has none we can read). ocr: None (no OCR: the upload
    is answered at once), 'auto' or 'all' (see pdf_markdown.to_markdown). info gets pages, scanned and ocr_pages."""
    ext = os.path.splitext(name)[1].lower()
    try:
        if ext == '.pdf':
            return pdf_text(data, ocr, info)
        if ext in IMAGES:                                          # a photo or scan of a page: only OCR can read it
            if info is not None:
                info.update(pages=1, scanned=1, ocr_pages=0, image=True)
            if not ocr:
                return ''
            from .pdf_markdown import image_markdown
            text = image_markdown(data, name)
            if info is not None and text.strip():
                info['ocr_pages'] = 1
            return text
        if ext == '.docx':
            return docx_markdown(data)
        if ext in ('.txt', '.md', '.csv'):
            return data.decode('utf-8', errors='replace')
    except Exception as e:                                         # a damaged file: kept, not read
        log.warning('knowledge: could not read %s: %s', name, e)
    return ''


def docx_markdown(data):
    """A Word file as Markdown, in the document's order: headings (Title, Heading 1-3) marked, paragraphs, and tables
    in their place as Markdown tables (a merged cell once)."""
    from docx import Document
    from docx.table import Table
    from docx.text.paragraph import Paragraph
    d = Document(io.BytesIO(data))
    out = []
    for child in d.element.body.iterchildren():
        tag = child.tag.rsplit('}', 1)[-1]
        if tag == 'p':
            p = Paragraph(child, d)
            text = p.text.strip()
            if not text:
                continue
            style = (p.style.name if p.style is not None else '') or ''
            m = re.match(r'Heading (\d)', style)
            level = 1 if style == 'Title' else min(int(m.group(1)), 3) if m else 0
            out.append(('#' * level + ' ' + text) if level else text)
        elif tag == 'tbl':
            rows = []
            for r in Table(child, d).rows:
                cells, seen = [], set()
                for c in r.cells:
                    if id(c._tc) in seen:                        # a merged cell repeats: once
                        continue
                    seen.add(id(c._tc))
                    cells.append(re.sub(r'\s+', ' ', c.text).strip().replace('|', '/'))
                rows.append(cells)
            if rows:
                n = max(len(r) for r in rows)
                rows = [r + [''] * (n - len(r)) for r in rows]
                out.append('\n'.join(['| ' + ' | '.join(rows[0]) + ' |', '|' + ' --- |' * n] + ['| ' + ' | '.join(r) + ' |' for r in rows[1:]]))
    return '\n\n'.join(out)


def pdf_text(data, ocr=None, info=None):
    """A PDF's text as Markdown (the notebook's own reader, pdf_markdown.py): paragraphs whole, headings and tables
    kept, page headers and footers left out, which the AI reads far better than the PDF's broken lines. pypdf's plain
    text when a PDF cannot be laid out (damaged, or not a text PDF)."""
    from .pdf_markdown import to_markdown
    try:
        return to_markdown(data, ocr=ocr, info=info)
    except Exception as e:                                       # pdfminer is strict about broken files; pypdf less so
        log.warning('pdf_markdown: %s; plain text instead', e)
        from pypdf import PdfReader
        return '\n'.join((p.extract_text() or '') for p in PdfReader(io.BytesIO(data)).pages)


# ---------------------------------------------------------------------------------------------------- AI reading
SCHEMA = {
    'type': 'object',
    'properties': {
        'summary': {'type': 'string', 'description': 'What the document is about and what it found, 3-6 sentences'},
        'keywords': {'type': 'array', 'items': {'type': 'string'}, 'description': 'Reactions, compound classes, techniques, topics'},
        'procedures': {'type': 'array', 'items': {
            'type': 'object',
            'properties': {
                'title': {'type': 'string', 'description': 'What is made or done, e.g. "Synthesis of methyl benzoate (2a)"'},
                'text': {'type': 'string', 'description': 'The procedure as written in the document (amounts, steps, work-up), verbatim where possible'},
                'conditions': {'type': 'string', 'description': 'Solvent, temperature, time, atmosphere, catalyst, in one line'},
                'yield': {'type': 'string', 'description': 'The yield as stated, or empty'},
                'compounds': {'type': 'array', 'items': {
                    'type': 'object',
                    'properties': {
                        'name': {'type': 'string'},
                        'role': {'type': 'string', 'enum': ['reactant', 'reagent', 'product', 'other']},
                        'smiles': {'type': 'string', 'description': 'Only when the structure is certain from the document; else empty'},
                    },
                    'required': ['name', 'role', 'smiles'], 'additionalProperties': False}},
            },
            'required': ['title', 'text', 'conditions', 'yield', 'compounds'], 'additionalProperties': False}},
    },
    'required': ['summary', 'keywords', 'procedures'],
    'additionalProperties': False,
}

SYSTEM = ('You read documents of a chemistry research group (papers, theses, procedures, notes) for its electronic lab '
          'notebook, which links them to the group\'s new experiments. List every experimental procedure the document '
          'describes, with the compounds involved. Give a SMILES only when the document makes the structure certain (a '
          'drawn or fully named structure); otherwise leave it empty rather than guessing. Copy procedures faithfully.')


def _client():
    import anthropic
    return anthropic.Anthropic(timeout=600.0)


def analyse(doc):
    """The model reads the document and returns summary, keywords, procedures: the local one reads its text in parts;
    Claude reads the PDF itself (or its text)."""
    if provider() == 'local':
        from . import ai_local
        return ai_local.extract(doc, SYSTEM), model_name()
    if doc.original_name.lower().endswith('.pdf') and doc.file and doc.size <= 30 * 1024 * 1024:
        import base64
        with doc.file.open('rb') as f:
            source = {'type': 'document', 'source': {'type': 'base64', 'media_type': 'application/pdf',
                                                     'data': base64.standard_b64encode(f.read()).decode()}}
    elif doc.text.strip():
        source = {'type': 'document', 'source': {'type': 'text', 'media_type': 'text/plain', 'data': doc.text}}
    else:
        raise ValueError('No text to read (a scanned PDF needs its text first).')
    r = _client().beta.messages.create(
        model=MODEL, max_tokens=16000, system=SYSTEM,
        betas=['server-side-fallback-2026-07-01'], fallbacks='default',       # a declined request is retried on another model
        output_config={'format': {'type': 'json_schema', 'schema': SCHEMA}},
        messages=[{'role': 'user', 'content': [source, {'type': 'text', 'text':
                   f'Document: "{doc.title}" ({doc.get_kind_display()}{f", {doc.year}" if doc.year else ""}). List its procedures.'}]}],
    )
    if r.stop_reason == 'refusal':
        raise ValueError('The AI declined to read this document.')
    if r.stop_reason == 'max_tokens':
        raise ValueError('The document has more procedures than one reading can list: split it into parts.')
    return json.loads(next(b.text for b in r.content if b.type == 'text')), r.model


def _needs_ocr(info, text):
    """Whether an upload is a scan to read by OCR (in the background): an image, or a PDF most of whose pages are
    images without text (or with no text at all), on a server that has Tesseract."""
    from .pdf_markdown import ocr_available
    scanned = info.get('scanned', 0)
    return bool(scanned) and ocr_available() and (info.get('image') or not text.strip() or scanned >= 0.5 * info.get('pages', 1))


def _ocr_now(doc_id, analyse=False, mode='auto'):
    """The text of a scanned document by OCR (minutes for a long thesis), then the AI reading if it was asked for."""
    close_old_connections()
    doc = KnowledgeDoc.objects.get(pk=doc_id)
    try:
        with doc.file.open('rb') as f:
            data = f.read()
        info = {}
        text = read_text(data, doc.original_name, ocr=mode, info=info).replace(chr(0), '')[:MAX_TEXT]
        if text.strip():
            doc.text = text
        doc.ocr_pages = info.get('ocr_pages', 0)
        doc.error = '' if doc.text.strip() else 'No text found, even by OCR.'
    except Exception as e:                                         # the file and any text it had stay
        doc.error = f'OCR failed: {e}'[:500]
        log.warning('knowledge: OCR of %s failed: %s', doc_id, e)
    doc.status = 'read' if doc.text.strip() else 'stored'
    doc.save()
    close_old_connections()
    if analyse and doc.status == 'read' and ai_on():
        doc.status = 'analysing'
        doc.save(update_fields=['status'])
        _analyse_now(doc_id)


def _ocr_later(doc_id, analyse=False, mode='auto'):
    threading.Thread(target=_ocr_now, args=(doc_id, analyse, mode), daemon=True).start()


def _analyse_later(doc_id, user_id):
    threading.Thread(target=_analyse_now, args=(doc_id,), daemon=True).start()


def _analyse_now(doc_id):
    """The AI reading of a document: summary, keywords, procedures (with structures from OPSIN)."""
    close_old_connections()
    doc = KnowledgeDoc.objects.get(pk=doc_id)
    try:
        data, model = analyse(doc)
        doc.summary = data.get('summary', '')
        from .opsin import add_structures
        doc.extracted = add_structures({'procedures': data.get('procedures', []), 'keywords': data.get('keywords', [])})
        doc.status, doc.error, doc.analysed_by, doc.analysed_at = 'analysed', '', model, timezone.now()
    except Exception as e:                                     # shown on the document; the file and text stay
        import anthropic
        doc.status = 'failed'
        doc.error = ('The AI service refused the API key (check ANTHROPIC_API_KEY).' if isinstance(e, anthropic.AuthenticationError)
                     else 'The AI service is busy: try again in a while.' if isinstance(e, (anthropic.RateLimitError, anthropic.APIConnectionError))
                     else str(e)[:500])
        log.warning('knowledge: analysis of %s failed: %s', doc_id, e)
    doc.save()
    close_old_connections()


# ---------------------------------------------------------------------------------------------------------- views
class KnowledgeSerializer(serializers.ModelSerializer):
    uploaded_by = UserSerializer(read_only=True)
    project_code = serializers.CharField(source='project.code', read_only=True, default=None)
    group_name = serializers.CharField(source='group.name', read_only=True, default=None)
    can_change = serializers.SerializerMethodField()
    kind_label = serializers.CharField(source='get_kind_display', read_only=True)
    has_text = serializers.SerializerMethodField()

    class Meta:
        model = KnowledgeDoc
        fields = ['id', 'can_change', 'project', 'project_code', 'group', 'group_name', 'title', 'kind', 'kind_label', 'authors', 'year', 'doi', 'original_name',
                  'size', 'sha256', 'summary', 'extracted', 'status', 'error', 'analysed_by', 'analysed_at', 'uploaded_by',
                  'uploaded_at', 'has_text', 'ocr_pages']
        read_only_fields = ['original_name', 'size', 'sha256', 'summary', 'status', 'error', 'analysed_by', 'analysed_at', 'ocr_pages']

    def get_has_text(self, d):
        return bool(d.text.strip())

    def get_can_change(self, d):
        """Whether the person asking may read it again, read its scans or remove it (see _may_change)."""
        request = self.context.get('request')
        if request is None:
            return False
        try:
            _may_change(request, d)
            return True
        except PermissionDenied:
            return False


def _admin(request):
    from .models import keeps_library
    if not keeps_library(request.user) or request.auth is not None:
        raise PermissionDenied('PIs, lab managers and administrators add and change library documents.')


def _writes_in(user, project):
    """Whether someone may add to a project's own library: one who writes in the project (owner or member) and is not
    supervised (undergraduates and visitors read the library only)."""
    from .models import Membership, supervised
    return project is not None and not supervised(user) and project.role_of(user) in (Membership.OWNER, Membership.MEMBER)


def _may_change(request, doc):
    """Those who keep the library change any document; one who writes in a project changes the documents they added
    to its library, and the project's owner all of them."""
    from .models import Membership, keeps_library
    if request.auth is not None:
        raise PermissionDenied('An access key cannot change the library.')
    if keeps_library(request.user):
        return
    if doc.project_id and _writes_in(request.user, doc.project) and (
            doc.uploaded_by_id == request.user.id or doc.project.role_of(request.user) == Membership.OWNER):
        return
    raise PermissionDenied('PIs, lab managers and administrators change the library; you change what you added to your projects.')


class KnowledgeViewSet(viewsets.ModelViewSet):
    serializer_class = KnowledgeSerializer
    http_method_names = ['get', 'post', 'patch', 'delete']

    def get_queryset(self):
        qs = visible_docs(self.request.user).select_related('uploaded_by', 'project')
        q = (self.request.query_params.get('q') or '').strip()
        for w in q.split()[:8]:
            qs = qs.filter(Q(title__icontains=w) | Q(text__icontains=w) | Q(summary__icontains=w) | Q(authors__icontains=w))
        return qs.select_related('group').defer('text')

    def create(self, request, *args, **kwargs):
        from .models import keeps_library
        if request.auth is not None:
            raise PermissionDenied('An access key cannot add to the library.')
        keeper = keeps_library(request.user)
        up = request.FILES.get('file')
        d = request.data
        if not up and not (d.get('text') or '').strip():
            raise ValidationError({'file': 'Choose a file (PDF, Word, text or a scan), or paste the text.'})
        if up and up.size > MAX_UPLOAD:
            raise ValidationError({'file': 'Larger than 100 MB.'})
        project, group = None, None
        if d.get('project') == 'group':                            # the uploader's research group's library
            from .models import ResearchGroup, group_of
            group = ResearchGroup.objects.filter(pk=group_of(request.user)).first()
            if group is None:
                raise ValidationError({'project': 'You are in no research group: choose the whole lab or a project.'})
        elif d.get('project'):
            project = Project.objects.filter(pk=d['project']).first()
            if project is None:
                raise ValidationError({'project': 'No such project.'})
        # a graduate student (postdoc, technician) adds to the library of a project they write in; the whole lab's and a
        # group's library are kept by PIs, lab managers and administrators
        if not keeper and not _writes_in(request.user, project):
            raise PermissionDenied('You can add documents to the library of a project you write in; the whole lab’s and '
                                   'the group’s libraries are kept by PIs, lab managers and administrators.')
        data = up.read() if up else b''
        name = os.path.basename(up.name) if up else ''
        doc = KnowledgeDoc(project=project, group=group, title=(d.get('title') or os.path.splitext(name)[0] or 'Untitled')[:400],
                           kind=d.get('kind') if d.get('kind') in dict(KnowledgeDoc.KINDS) else 'paper',
                           authors=(d.get('authors') or '')[:400], doi=(d.get('doi') or '')[:200],
                           year=int(d['year']) if str(d.get('year') or '').isdigit() else None,
                           original_name=name, size=len(data), sha256=hashlib.sha256(data).hexdigest() if data else '',
                           uploaded_by=request.user)
        info = {}
        doc.text = (read_text(data, name, info=info) if data else d.get('text', '')).replace(chr(0), '')[:MAX_TEXT]   # (PostgreSQL refuses NUL)
        scanned = bool(data) and _needs_ocr(info, doc.text)
        doc.status = 'reading' if scanned else 'read' if doc.text.strip() else 'stored'
        if up:
            from django.core.files.base import ContentFile
            doc.file.save(name, ContentFile(data), save=False)
        doc.save()
        audit(request.user, 'library document added', project=project, title=doc.title, sha256=doc.sha256)
        wants = ai_on() and d.get('analyse') in (True, 'true', '1', 'on')
        if scanned:                                                # OCR, then the AI reading, in the background
            _ocr_later(doc.id, analyse=wants)
        elif wants:
            doc.status = 'analysing'
            doc.save(update_fields=['status'])
            _analyse_later(doc.id, request.user.id)
        return Response(KnowledgeSerializer(doc, context={'request': request}).data, status=status.HTTP_201_CREATED)

    def perform_update(self, serializer):
        _may_change(self.request, serializer.instance)
        project = serializer.validated_data.get('project', serializer.instance.project)
        if 'project' in serializer.validated_data or 'group' in serializer.validated_data:
            from .models import keeps_library
            if not keeps_library(self.request.user) and (not _writes_in(self.request.user, project)
                                                          or serializer.validated_data.get('group') is not None):
                raise PermissionDenied('You can move a document only to a project you write in.')
        serializer.save()

    def perform_destroy(self, instance):
        _may_change(self.request, instance)
        audit(self.request.user, 'library document removed', project=instance.project, title=instance.title)
        if instance.file:
            instance.file.delete(save=False)
        instance.delete()

    @action(detail=True, methods=['post'])
    def analyse(self, request, pk=None):
        if not ai_on():
            raise ValidationError({'detail': 'The AI assistant is off (AI_ASSISTANT=on in .env).'})
        doc = self.get_object()
        _may_change(request, doc)
        doc.status, doc.error = 'analysing', ''
        doc.save(update_fields=['status', 'error'])
        audit(request.user, 'library document read by the AI', title=doc.title, model=model_name())
        _analyse_later(doc.id, request.user.id)
        return Response(KnowledgeSerializer(doc, context={'request': request}).data)

    @action(detail=True, methods=['post'])
    def ocr(self, request, pk=None):
        """Read a document's scanned pages by OCR (all of them, even in a mostly digital PDF), in the background."""
        from .pdf_markdown import ocr_available
        if not ocr_available():
            raise ValidationError({'detail': 'This server has no OCR (Tesseract): see the README.'})
        doc = self.get_object()
        _may_change(request, doc)
        if not doc.file or not doc.original_name.lower().endswith(('.pdf',) + IMAGES):
            raise ValidationError({'detail': 'Only a PDF or a picture of a page can be read by OCR.'})
        if doc.status in ('reading', 'analysing'):
            raise ValidationError({'detail': 'It is being read already.'})
        doc.status, doc.error = 'reading', ''
        doc.save(update_fields=['status', 'error'])
        audit(request.user, 'library document read by OCR', title=doc.title)
        _ocr_later(doc.id, mode='all')
        return Response(KnowledgeSerializer(doc, context={'request': request}).data)

    @action(detail=True, methods=['post'])
    def compounds(self, request, pk=None):
        """The browser (RDKit) adds the InChIKeys of the compounds the AI gave SMILES for: {keys: {"p.c": inchikey}}."""
        doc = self.get_object()
        ex = doc.extracted or {}
        for ref, key in (request.data.get('keys') or {}).items():
            try:
                p, c = (int(x) for x in str(ref).split('.'))
                comp = ex['procedures'][p]['compounds'][c]
            except (ValueError, KeyError, IndexError, TypeError):
                continue
            if re.fullmatch(r'[A-Z]{14}-[A-Z]{10}-[A-Z]', str(key)):
                comp['inchikey'] = key
        doc.extracted = ex
        doc.save(update_fields=['extracted'])
        return Response(KnowledgeSerializer(doc, context={'request': request}).data)

    @action(detail=True)
    def file(self, request, pk=None):
        from .files import serve
        doc = self.get_object()
        if not doc.file:
            raise NotFound('This document was pasted as text.')
        return serve(doc.file, doc.original_name)

    @action(detail=True, url_path='text')
    def text_view(self, request, pk=None):
        return Response({'text': self.get_object().text})


def _doc_ref(d, why):
    return dict(id=d.id, title=d.title, kind=d.get_kind_display(), year=d.year, authors=d.authors, why=why)


@api_view(['GET'])
def related(request):
    """The library documents an entry relates to: same compounds (InChIKey skeleton) first, then its words."""
    e = Experiment.objects.filter(pk=request.query_params.get('experiment'), project__in=visible_projects(request.user)).first()
    if e is None:
        raise NotFound()
    keys = {m.get('inchikey', '').split('-')[0] for m in e.molecules or [] if m.get('inchikey')}
    keys |= {s.inchikey.split('-')[0] for s in e.samples.all() if s.inchikey}
    keys.discard('')
    sample_names = [_norm(s.name) for s in e.samples.all() if s.name]
    out, seen = [], set()
    docs = list(visible_docs(request.user))
    for d in docs:
        for p in (d.extracted or {}).get('procedures', []):
            hit = [c['name'] for c in p.get('compounds', []) if c.get('inchikey', '').split('-')[0] in keys
                   or (c.get('role') in ('product', 'reactant') and _named(c.get('name', ''), sample_names))]
            if hit and d.id not in seen:
                out.append({**_doc_ref(d, f'same compound: {", ".join(sorted(set(hit))[:3])}'), 'procedure': p.get('title', '')})
                seen.add(d.id)
                break
    names = [s.name for s in e.samples.all() if len(s.name) > 4] + [e.title]
    words = [w for w in re.findall(r'[\w-]{6,}', ' '.join(names).lower()) if w not in STOP][:12]
    scored = []
    for d in docs:
        if d.id in seen:
            continue
        text = (d.title + ' ' + d.summary + ' ' + ' '.join((d.extracted or {}).get('keywords', [])) + ' ' + d.text[:200_000]).lower()
        found = [w for w in words if w in text]
        if len(found) >= 2 or (found and any(w in d.title.lower() for w in found)):
            scored.append((len(found), d, found))
    for _n, d, found in sorted(scored, key=lambda x: -x[0])[:6]:
        out.append(_doc_ref(d, f'mentions {", ".join(found[:4])}'))
    return Response(out[:10])


# ---------------------------------------------------------------------------------- procedures into the notebook
def procedure_blocks(doc, proc):
    """A library procedure as text for an entry: the procedure quoted (as the document wrote it), its conditions and
    yield, and where it comes from."""
    def para(text, italic=False):
        node = {'type': 'text', 'text': text}
        if italic:
            node['marks'] = [{'type': 'italic'}]
        return {'type': 'paragraph', 'content': [node]} if text else {'type': 'paragraph'}
    quote = [para(t.strip()) for t in re.split(r'\n{2,}', proc.get('text') or proc.get('title') or '') if t.strip()]
    extra = '; '.join(x for x in (f"conditions: {proc['conditions']}" if proc.get('conditions') else '',
                                    f"yield: {proc['yield']}" if proc.get('yield') else '') if x)
    if extra:
        quote.append(para(extra[0].upper() + extra[1:] + '.', italic=True))
    where = f'From the library: {doc.title}' + (f' ({doc.year})' if doc.year else '') + f', “{proc.get("title", "")}”'
    if proc.get('checked') is False:
        where += ' (the AI listed it, but it was not found in the document: check it)'
    return [{'type': 'blockquote', 'content': quote or [para('')]}, para(where, italic=True)]


UNITS = {'kg': ('mass', 1e3), 'g': ('mass', 1), 'mg': ('mass', 1e-3), 'µg': ('mass', 1e-6), 'μg': ('mass', 1e-6),
         'mol': ('moles', 1), 'mmol': ('moles', 1e-3), 'µmol': ('moles', 1e-6), 'μmol': ('moles', 1e-6),
         'l': ('volume', 1e3), 'ml': ('volume', 1), 'µl': ('volume', 1e-3), 'μl': ('volume', 1e-3)}
AMOUNT = re.compile(r'(\d+(?:[.,]\d+)?)\s*(kg|mg|µg|μg|g|mmol|µmol|μmol|mol|mL|µL|μL|L|equiv)\b\.?', re.I)


def amounts_of(text, name):
    """What a procedure says of one compound: the bracket after its name ("2-bromoaniline (860 mg, 5.00 mmol)",
    "acetone (4.60 mL, 62.6 mmol)", "NH4OH (5 equiv)"), as {mass: g, moles: mol, volume: mL, equiv}."""
    if not name or len(name) < 2:
        return {}
    flat = re.sub(r'(?<=[\w,)\]])- (?=\w)', '-', re.sub(r'\s+', ' ', text))    # "2,4- dimethylpyrrole": split at a line end
    m = re.search(r'(?<![\w-])' + re.escape(re.sub(r'\s+', ' ', name)) + r'(?:\s+\d{1,2}[.-]?\d{0,3}[a-z]?)?\s*\(([^()]{3,120})\)', flat, re.I)
    if not m:
        return {}
    out = {}
    for value, unit in AMOUNT.findall(m.group(1)):
        v = float(value.replace(',', '.'))
        if unit.lower() == 'equiv':
            out.setdefault('equiv', v)
        else:
            kind, factor = UNITS[unit.lower()]
            if unit.lower() == 'l' and v > 5:                  # "11 L": a µL whose µ the PDF lost, not 11 litres
                continue
            out.setdefault(kind, v * factor)
    return out


def product_amount(text):
    """The product's measured mass where the procedure gives it with its yield: "(218 mg, 78%)", "Isolated yield:
    0.027 g (0.11 mmol, 38%)" -> {measured: g}."""
    flat = re.sub(r'\s+', ' ', text)
    m = (re.search(r'(?:[Ii]solated yield|[Yy]ield|[Rr]endimento):?\s*(\d+(?:[.,]\d+)?)\s*(mg|g)\b', flat)
         or re.search(r'\((?:[^()\d][^()]{0,60}?,\s*)?(\d+(?:[.,]\d+)?)\s*(mg|g)\b[^()%]{0,40}?\d{1,3}(?:[.,]\d)?\s*%\)', flat))
    # the second also takes "(phenylhydroxylamine-betaxanthin, 3.8 mg, 50%)": another name for it first
    if not m:
        return {}
    return {'measured': float(m.group(1).replace(',', '.')) * UNITS[m.group(2).lower()][1]}


def _proc_hit(d, i, proc, why=''):
    """A procedure as the notebook offers it: its text (quoted), and its compounds with what is known of each (the
    structure from OPSIN, the amounts the text gives), so an entry can draw the reaction and fill its table."""
    text = proc.get('text') or ''
    structures = [dict(name=c.get('name', ''), role=c.get('role', ''), smiles=c.get('smiles', ''), inchikey=c.get('inchikey', ''),
                       amounts=amounts_of(text, c.get('name', '')) if c.get('role') != 'product' else product_amount(text))
                  for c in proc.get('compounds', [])][:12]
    return dict(doc=_doc_ref(d, why), index=i, title=proc.get('title', ''), yield_=proc.get('yield', ''),
                conditions=proc.get('conditions', ''), checked=proc.get('checked', True), text=text[:1200],
                compounds=[c.get('name', '') for c in proc.get('compounds', [])][:8], structures=structures,
                blocks=procedure_blocks(d, proc))


@api_view(['GET'])
def procedures(request):
    """Procedures of the library one may read: ?q= words (in their titles, text and compounds), or ?experiment= the
    ones about that entry's compounds (when no words are given)."""
    q = (request.query_params.get('q') or '').strip().lower()
    words = [w for w in re.findall(r'[\w-]{3,}', q) if w not in STOP][:8]
    docs = list(visible_docs(request.user))
    hits = []
    if words:
        for d in docs:
            for i, proc in enumerate((d.extracted or {}).get('procedures', [])):
                hay = ' '.join([proc.get('title', ''), proc.get('text', ''), proc.get('conditions', ''),
                                ' '.join(c.get('name', '') for c in proc.get('compounds', []))]).lower()
                n = sum(1 for w in words if w in hay)
                if n:
                    hits.append((n + (2 if all(w in proc.get('title', '').lower() for w in words) else 0), d, i, proc))
        hits.sort(key=lambda h: -h[0])
        return Response([_proc_hit(d, i, proc) for _n, d, i, proc in hits[:30]])
    e = Experiment.objects.filter(pk=request.query_params.get('experiment'), project__in=visible_projects(request.user)).first()
    if e is None:
        return Response([])
    keys = {m.get('inchikey', '').split('-')[0] for m in e.molecules or [] if m.get('inchikey')}
    keys |= {s.inchikey.split('-')[0] for s in e.samples.all() if s.inchikey}
    keys.discard('')
    names = [_norm(s.name) for s in e.samples.all() if s.name] + [_norm(m.get('name', '')) for m in e.molecules or [] if m.get('name')]
    out = []
    for d in docs:
        for i, proc in enumerate((d.extracted or {}).get('procedures', [])):
            hit = [c['name'] for c in proc.get('compounds', []) if c.get('inchikey', '').split('-')[0] in keys
                   or _named(c.get('name', ''), names)]
            if hit:
                out.append(_proc_hit(d, i, proc, f'same compound: {", ".join(sorted(set(hit))[:3])}'))
    return Response(out[:20])


@api_view(['POST'])
def start_entry(request, pk):
    """{procedure: index, project}: a new entry of today in the project, with the usual sections and the library
    procedure quoted in its Procedure section (to repeat or adapt it)."""
    from .permissions import can_write
    from .textutil import plain_text, update_links
    from .views import TEMPLATE_SECTIONS, template_body
    d = visible_docs(request.user).filter(pk=pk).first()
    if d is None:
        raise NotFound()
    procs = (d.extracted or {}).get('procedures', [])
    try:
        proc = procs[int(request.data.get('procedure'))]
    except (TypeError, ValueError, IndexError):
        raise ValidationError({'procedure': 'No such procedure in the document.'})
    project = visible_projects(request.user).filter(pk=request.data.get('project')).first()
    if project is None or not can_write(request.user, project):
        raise ValidationError({'project': 'Choose a project you write in.'})
    body = template_body()
    content = body['content']
    at = next((k for k, n in enumerate(content) if n.get('type') == 'heading'
               and (n.get('content') or [{}])[0].get('text') == TEMPLATE_SECTIONS[2]), len(content) - 1)
    content[at + 1:at + 2] = procedure_blocks(d, proc) + [{'type': 'paragraph'}]
    e = Experiment.create_next(project, title=(re.sub(r'^\s*\d{1,2}(?:\.\d{1,2}){0,3}\.?\s+(?=\D)', '', proc.get('title') or '') or d.title)[:300], created_by=request.user, body=body,
                               status=Experiment.DRAFT)
    e.text = plain_text(e.body)
    e.save(update_fields=['text'])
    update_links(e)
    audit(request.user, 'entry created', experiment=e, version=e.version, title=e.title, from_library=d.title,
          procedure=proc.get('title', ''))
    hit = _proc_hit(d, int(request.data.get('procedure')), proc)          # its compounds: the page draws the reaction
    return Response(dict(entry=e.id, code=e.code, version=e.version, structures=hit['structures'], conditions=hit['conditions'],
                         text=hit['text']),
                    status=status.HTTP_201_CREATED)


def _norm(name):
    """'Methyl 4-nitrobenzoate (2a), after work-up' -> 'methyl 4 nitrobenzoate 2a after work up'."""
    return ' ' + re.sub(r'[^a-z0-9]+', ' ', name.lower()).strip() + ' '


COMMON = {'water', 'methanol', 'ethanol', 'acetone', 'toluene', 'hexane', 'ethyl acetate', 'dichloromethane', 'brine',
          'sodium sulfate', 'magnesium sulfate', 'hydrogen', 'nitrogen', 'argon', 'sulfuric acid', 'hydrochloric acid',
          'sodium bicarbonate', 'sodium hydrogen carbonate', 'sodium chloride', 'sodium hydroxide', 'potassium carbonate',
          'triethylamine', 'tetrahydrofuran', 'acetonitrile', 'dimethylformamide', 'dimethyl sulfoxide', 'diethyl ether', 'chloroform',
          'ammonium chloride', 'silica gel', 'celite', 'palladium on carbon'}


def _named(name, sample_names):
    """Whether a compound named in a document is one of an entry's samples (its whole name inside a sample's name)."""
    n = re.sub(r'\s*\([^)]*\)', '', name).strip()             # without its number: "methyl 4-nitrobenzoate (2a)"
    key = _norm(n)
    return len(key.strip()) >= 10 and key.strip() not in COMMON and any(key in s for s in sample_names)


STOP = {'experiment', 'synthesis', 'reaction', 'product', 'sample', 'repeat', 'compound', 'scale', 'crude', 'purified', 'after'}


@api_view(['POST'])
def ask(request):
    """A question about the lab's past work, answered by the AI from the library documents most related to it."""
    if not ai_on():
        raise ValidationError({'detail': 'The AI assistant is off (AI_ASSISTANT=on in .env).'})
    if request.auth is not None:
        raise PermissionDenied('Ask from the notebook page.')
    question = (request.data.get('question') or '').strip()[:2000]
    if len(question) < 5:
        raise ValidationError({'question': 'Ask a question.'})
    words = [w for w in re.findall(r'[\w-]{4,}', question.lower()) if w not in STOP]
    docs = []
    for d in visible_docs(request.user).exclude(text=''):
        blob = (d.title + ' ' + d.summary + ' ' + d.text).lower()
        score = sum(blob.count(w) for w in words)
        if score:
            docs.append((score, d))
    docs = [d for _s, d in sorted(docs, key=lambda x: -x[0])[:5]]
    if not docs:
        return Response(dict(answer='No document of the library mentions this. Try other words, or add the documents first.', sources=[]))
    if provider() == 'local':
        from . import ai_local
        try:
            answer, used = ai_local.ask(question, docs)
        except ai_local.LocalAIError as e:
            return Response({'detail': str(e)}, status=status.HTTP_503_SERVICE_UNAVAILABLE)
        if answer is None:
            return Response(dict(answer='No passage of the library answers this. Try other words.', sources=[]))
        audit(request.user, 'library question', question=question[:300], documents=[d.id for d, _c in used], model=model_name())
        return Response(dict(answer=answer, sources=[dict(id=d.id, title=d.title, year=d.year, cited=c) for d, c in used]))
    content = [{'type': 'document', 'source': {'type': 'text', 'media_type': 'text/plain', 'data': d.text[:150_000]},
                'title': f'[{i + 1}] {d.title}' + (f' ({d.year})' if d.year else ''), 'citations': {'enabled': True}}
               for i, d in enumerate(docs)]
    content.append({'type': 'text', 'text': question})
    import anthropic
    try:
        r = _client().beta.messages.create(
            model=MODEL, max_tokens=8000, betas=['server-side-fallback-2026-07-01'], fallbacks='default',
            system=('You answer questions of a chemistry research group from its own documents (given). Answer only from '
                    'them, cite them, and say plainly when they do not answer the question.'),
            messages=[{'role': 'user', 'content': content}])
    except anthropic.AuthenticationError:
        raise ValidationError({'detail': 'The AI service refused the API key (check ANTHROPIC_API_KEY).'})
    except (anthropic.RateLimitError, anthropic.APIConnectionError):
        return Response({'detail': 'The AI service is busy: try again in a while.'}, status=status.HTTP_503_SERVICE_UNAVAILABLE)
    if r.stop_reason == 'refusal':
        return Response(dict(answer='The AI declined to answer this question.', sources=[]))
    parts, cited = [], set()
    for b in r.content:
        if b.type == 'text':
            parts.append(b.text)
            for c in getattr(b, 'citations', None) or []:
                cited.add(c.document_index)
    audit(request.user, 'library question', question=question[:300], documents=[d.id for d in docs], model=r.model)
    return Response(dict(answer=''.join(parts), sources=[dict(id=d.id, title=d.title, year=d.year, cited=i in cited)
                                                          for i, d in enumerate(docs)]))


@api_view(['GET'])
def settings_view(request):
    from .known import pubchem_on
    from .models import Membership, keeps_library, supervised
    from .pdf_markdown import ocr_available
    return Response(dict(ai=ai_on(), provider=provider() if ai_on() else None, model=model_name() if ai_on() else None,
                         admin=keeps_library(request.user), ocr=ocr_available(), pubchem=pubchem_on(),
                         adds=keeps_library(request.user) or (not supervised(request.user) and Membership.objects.filter(
                             user=request.user, role__in=[Membership.OWNER, Membership.MEMBER]).exists()),
                         figures=bool(os.environ.get('STRUCTURE_READER_URL', ''))))
