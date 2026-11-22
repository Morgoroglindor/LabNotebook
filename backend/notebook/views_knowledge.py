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
    return KnowledgeDoc.objects.filter(Q(project__isnull=True) | Q(project__in=visible_projects(user)))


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
            from docx import Document
            d = Document(io.BytesIO(data))
            parts = [p.text for p in d.paragraphs]
            for t in d.tables:
                parts += [' | '.join(c.text for c in r.cells) for r in t.rows]
            return '\n'.join(parts)
        if ext in ('.txt', '.md', '.csv'):
            return data.decode('utf-8', errors='replace')
    except Exception as e:                                         # a damaged file: kept, not read
        log.warning('knowledge: could not read %s: %s', name, e)
    return ''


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
    kind_label = serializers.CharField(source='get_kind_display', read_only=True)
    has_text = serializers.SerializerMethodField()

    class Meta:
        model = KnowledgeDoc
        fields = ['id', 'project', 'project_code', 'title', 'kind', 'kind_label', 'authors', 'year', 'doi', 'original_name',
                  'size', 'sha256', 'summary', 'extracted', 'status', 'error', 'analysed_by', 'analysed_at', 'uploaded_by',
                  'uploaded_at', 'has_text', 'ocr_pages']
        read_only_fields = ['original_name', 'size', 'sha256', 'summary', 'status', 'error', 'analysed_by', 'analysed_at', 'ocr_pages']

    def get_has_text(self, d):
        return bool(d.text.strip())


def _admin(request):
    from .models import keeps_library
    if not keeps_library(request.user) or request.auth is not None:
        raise PermissionDenied('PIs, lab managers and administrators add and change library documents.')


class KnowledgeViewSet(viewsets.ModelViewSet):
    serializer_class = KnowledgeSerializer
    http_method_names = ['get', 'post', 'patch', 'delete']

    def get_queryset(self):
        qs = visible_docs(self.request.user).select_related('uploaded_by', 'project')
        q = (self.request.query_params.get('q') or '').strip()
        for w in q.split()[:8]:
            qs = qs.filter(Q(title__icontains=w) | Q(text__icontains=w) | Q(summary__icontains=w) | Q(authors__icontains=w))
        return qs.defer('text')

    def create(self, request, *args, **kwargs):
        _admin(request)
        up = request.FILES.get('file')
        d = request.data
        if not up and not (d.get('text') or '').strip():
            raise ValidationError({'file': 'Choose a file (PDF, Word, text or a scan), or paste the text.'})
        if up and up.size > MAX_UPLOAD:
            raise ValidationError({'file': 'Larger than 100 MB.'})
        project = None
        if d.get('project'):
            project = Project.objects.filter(pk=d['project']).first()
            if project is None:
                raise ValidationError({'project': 'No such project.'})
        data = up.read() if up else b''
        name = os.path.basename(up.name) if up else ''
        doc = KnowledgeDoc(project=project, title=(d.get('title') or os.path.splitext(name)[0] or 'Untitled')[:400],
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
        return Response(KnowledgeSerializer(doc).data, status=status.HTTP_201_CREATED)

    def perform_update(self, serializer):
        _admin(self.request)
        serializer.save()

    def perform_destroy(self, instance):
        _admin(self.request)
        audit(self.request.user, 'library document removed', project=instance.project, title=instance.title)
        if instance.file:
            instance.file.delete(save=False)
        instance.delete()

    @action(detail=True, methods=['post'])
    def analyse(self, request, pk=None):
        _admin(request)
        if not ai_on():
            raise ValidationError({'detail': 'The AI assistant is off (AI_ASSISTANT=on in .env).'})
        doc = self.get_object()
        doc.status, doc.error = 'analysing', ''
        doc.save(update_fields=['status', 'error'])
        audit(request.user, 'library document read by the AI', title=doc.title, model=model_name())
        _analyse_later(doc.id, request.user.id)
        return Response(KnowledgeSerializer(doc).data)

    @action(detail=True, methods=['post'])
    def ocr(self, request, pk=None):
        """Read a document's scanned pages by OCR (all of them, even in a mostly digital PDF), in the background."""
        _admin(request)
        from .pdf_markdown import ocr_available
        if not ocr_available():
            raise ValidationError({'detail': 'This server has no OCR (Tesseract): see the README.'})
        doc = self.get_object()
        if not doc.file or not doc.original_name.lower().endswith(('.pdf',) + IMAGES):
            raise ValidationError({'detail': 'Only a PDF or a picture of a page can be read by OCR.'})
        if doc.status in ('reading', 'analysing'):
            raise ValidationError({'detail': 'It is being read already.'})
        doc.status, doc.error = 'reading', ''
        doc.save(update_fields=['status', 'error'])
        audit(request.user, 'library document read by OCR', title=doc.title)
        _ocr_later(doc.id, mode='all')
        return Response(KnowledgeSerializer(doc).data)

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
        return Response(KnowledgeSerializer(doc).data)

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
    from .models import keeps_library
    from .pdf_markdown import ocr_available
    return Response(dict(ai=ai_on(), provider=provider() if ai_on() else None, model=model_name() if ai_on() else None,
                         admin=keeps_library(request.user), ocr=ocr_available()))
