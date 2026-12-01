"""HPLC methods, the plan board, the Supporting Information builder, the lab's reactions ("done before") and sample
family trees.

    /lc-methods/?project=                      HPLC methods (CRUD; writers of the project)
    /plate-layouts/?project=                   plate layouts kept for the next plates
    /plan/?project=&who=me|all                 plan cards of the visible projects; POST /plan/<id>/start/ makes the entry
    POST /si/  {project, title, entries: [...]} the SI of a paper or chapter as one Word document
    GET  /lab-reactions/?exclude=<entry id>    every reaction of the visible projects (for "the lab has done this before")
    GET  /samples/<id>/family/                 where a sample came from and what was made from it
"""
import re

from django.http import HttpResponse
from django.utils import timezone
from rest_framework import serializers, viewsets
from rest_framework.decorators import action, api_view
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError
from rest_framework.response import Response

from .models import Experiment, LCMethod, PlanCard, PlateLayout, Sample, audit
from .permissions import can_write, visible_projects
from .serializers import UserSerializer


def _writable(request, project):
    if project is None or not visible_projects(request.user).filter(pk=project.pk).exists():
        raise ValidationError({'project': 'Not one of your projects.'})
    if not can_write(request.user, project):
        raise PermissionDenied('You can read this project but not write in it.')


# ---------------------------------------------------------------------------------------------------- HPLC methods
class LCMethodSerializer(serializers.ModelSerializer):
    created_by = UserSerializer(read_only=True)
    runs = serializers.IntegerField(source='runs.count', read_only=True)

    class Meta:
        model = LCMethod
        fields = ['id', 'project', 'name', 'column', 'eluents', 'gradient', 'flow', 'temperature', 'detection', 'injection',
                  'notes', 'archived', 'created_by', 'created_at', 'runs']
        read_only_fields = ['created_by', 'created_at']


class LCMethodViewSet(viewsets.ModelViewSet):
    serializer_class = LCMethodSerializer
    http_method_names = ['get', 'post', 'patch']

    def get_queryset(self):
        qs = LCMethod.objects.filter(project__in=visible_projects(self.request.user)).select_related('created_by')
        if self.request.query_params.get('project'):
            qs = qs.filter(project_id=self.request.query_params['project'])
        if self.request.query_params.get('sample'):                  # the methods usable for a sample's runs
            qs = qs.filter(project__samples=self.request.query_params['sample'])
        return qs

    def perform_create(self, serializer):
        _writable(self.request, serializer.validated_data.get('project'))
        m = serializer.save(created_by=self.request.user)
        audit(self.request.user, 'HPLC method made', project=m.project, name=m.name)

    def perform_update(self, serializer):
        _writable(self.request, serializer.instance.project)
        serializer.validated_data.pop('project', None)
        m = serializer.save()
        audit(self.request.user, 'HPLC method changed', project=m.project, name=m.name)


# ---------------------------------------------------------------------------------------------------- plate layouts
class PlateLayoutSerializer(serializers.ModelSerializer):
    created_by = UserSerializer(read_only=True)

    class Meta:
        model = PlateLayout
        fields = ['id', 'project', 'name', 'form', 'created_by', 'created_at']
        read_only_fields = ['created_by', 'created_at']

    def validate_form(self, v):
        if not isinstance(v, dict) or len(str(v)) > 20000:
            raise serializers.ValidationError('A plate layout: the form of the plate view.')
        return v


class PlateLayoutViewSet(viewsets.ModelViewSet):
    """/plate-layouts/?project=: the project's kept plate layouts; writers add and remove them."""
    serializer_class = PlateLayoutSerializer
    http_method_names = ['get', 'post', 'delete']

    def get_queryset(self):
        qs = PlateLayout.objects.filter(project__in=visible_projects(self.request.user)).select_related('created_by')
        if self.request.query_params.get('project'):
            qs = qs.filter(project_id=self.request.query_params['project'])
        return qs

    def perform_create(self, serializer):
        _writable(self.request, serializer.validated_data.get('project'))
        t = serializer.save(created_by=self.request.user)
        audit(self.request.user, 'plate layout kept', project=t.project, name=t.name)

    def perform_destroy(self, instance):
        _writable(self.request, instance.project)
        audit(self.request.user, 'plate layout removed', project=instance.project, name=instance.name)
        instance.delete()


# ------------------------------------------------------------------------------------------------------ plan board
class PlanCardSerializer(serializers.ModelSerializer):
    owner = UserSerializer(read_only=True)
    entry_code = serializers.CharField(source='entry.code', read_only=True, default=None)
    project_code = serializers.CharField(source='project.code', read_only=True)
    repeat_of_code = serializers.CharField(source='repeat_of.code', read_only=True, default=None)

    class Meta:
        model = PlanCard
        fields = ['id', 'project', 'project_code', 'owner', 'title', 'plan', 'day', 'position', 'template', 'repeat_of',
                  'repeat_of_code', 'entry', 'entry_code', 'created_at', 'done_at']
        read_only_fields = ['entry', 'created_at', 'done_at']

    def validate(self, d):
        project = d.get('project') or getattr(self.instance, 'project', None)
        for f in ('repeat_of',):
            x = d.get(f)
            if x is not None and project is not None and x.project_id != project.id:
                raise serializers.ValidationError({f: 'An entry of the same project.'})
        t = d.get('template')
        if t is not None and t.project_id not in (None, getattr(project, 'id', None)):
            raise serializers.ValidationError({'template': 'A template of the lab or of this project.'})
        return d


class PlanCardViewSet(viewsets.ModelViewSet):
    serializer_class = PlanCardSerializer

    def get_queryset(self):
        qs = PlanCard.objects.filter(project__in=visible_projects(self.request.user)).select_related('owner', 'entry__project', 'project', 'repeat_of__project')
        p = self.request.query_params
        if p.get('project'):
            qs = qs.filter(project_id=p['project'])
        if p.get('who', 'me') == 'me':
            qs = qs.filter(owner=self.request.user)
        return qs

    def _mine(self, card):
        if card.owner_id != self.request.user.id and not can_write(self.request.user, card.project):
            raise PermissionDenied('Only its owner (or a member of the project) changes a plan card.')

    def perform_create(self, serializer):
        _writable(self.request, serializer.validated_data.get('project'))
        serializer.save(owner=self.request.user)

    def perform_update(self, serializer):
        self._mine(serializer.instance)
        serializer.validated_data.pop('project', None)
        serializer.save()

    def perform_destroy(self, instance):
        self._mine(instance)
        instance.delete()

    @action(detail=True, methods=['post'])
    def start(self, request, pk=None):
        """The card becomes an entry of today (a repeat, a template or the usual sections), with the plan written in."""
        from .textutil import plain_text, update_links
        from .views import template_body
        from .views_more import repeat
        card = self.get_object()
        self._mine(card)
        _writable(request, card.project)
        if card.entry_id:
            return Response(dict(entry=card.entry_id, code=card.entry.code))
        plan = [{'type': 'heading', 'attrs': {'level': 2}, 'content': [{'type': 'text', 'text': 'Plan'}]}] + [
            {'type': 'paragraph', 'content': [{'type': 'text', 'text': line}]} if line.strip() else {'type': 'paragraph'}
            for line in (card.plan or '').splitlines()]
        if card.repeat_of_id:
            class _Req:
                user, data = request.user, {'title': card.title}
            e = repeat(_Req, card.repeat_of)
        else:
            body = card.template.body if card.template_id else template_body()
            e = Experiment.create_next(card.project, title=card.title[:300], created_by=request.user, body=body, status=Experiment.DRAFT)
            audit(request.user, 'entry created', experiment=e, version=e.version, title=e.title, plan=card.id)
        if card.plan.strip():
            e.body = {**(e.body or {}), 'content': plan + list((e.body or {}).get('content') or [])}
            e.text = plain_text(e.body)
            e.save(update_fields=['body', 'text'])
            update_links(e)
        card.entry, card.done_at, card.day = e, timezone.now(), card.day or timezone.localdate()
        card.save(update_fields=['entry', 'done_at', 'day'])
        return Response(dict(entry=e.id, code=e.code))


# -------------------------------------------------------------------------------------------- Supporting Information
@api_view(['POST'])
def si_export(request):
    """The Supporting Information of a paper or thesis chapter: for each chosen entry, in order, its compound number and
    name, scheme, reagents table and procedure with characterisation (the browser sends what each final procedure
    shows); one Word document. Recorded in each entry's history."""
    from .export_docx import si_docx
    d = request.data
    entries = d.get('entries') or []
    if not entries:
        raise ValidationError({'entries': 'Choose the entries.'})
    projects = visible_projects(request.user)
    exps = {e.id: e for e in Experiment.objects.filter(pk__in=[x.get('experiment') for x in entries], project__in=projects)}
    if len(exps) != len({x.get('experiment') for x in entries}):
        raise ValidationError({'entries': 'Entries of your projects only.'})
    parts = [dict(experiment=exps[x['experiment']], heading=str(x.get('heading') or '')[:300], scheme=x.get('scheme'),
                  reagents=x.get('reagents') or [], body=x.get('body') or {}, source=str(x.get('source') or '')[:300]) for x in entries]
    content = si_docx(str(d.get('title') or 'Supporting Information')[:300], str(d.get('intro') or '')[:5000], parts)
    for p in parts:
        audit(request.user, 'procedure exported', experiment=p['experiment'], format='docx (SI)', version=p['experiment'].version)
    name = re.sub(r'[^\w\- ]+', '', str(d.get('title') or 'Supporting Information')).strip()[:80] or 'Supporting Information'
    r = HttpResponse(content, content_type='application/vnd.openxmlformats-officedocument.wordprocessingml.document')
    r['Content-Disposition'] = f'attachment; filename="{name}.docx"'
    return r


@api_view(['POST'])
def thesis_export(request):
    """A thesis's chemistry as one Word document: {title, author, degree, institution, year, chapters: [{title, intro,
    entries: [as for the SI]}]}: a title page, each chapter with its entries' procedures, and the references cited in
    them (by DOI, in the order first cited). Recorded in each entry's history."""
    from .export_docx import thesis_docx
    from .models import Reference
    from .views_science import formatted
    d = request.data
    chapters_in = [c for c in (d.get('chapters') or []) if c.get('entries')]
    if not chapters_in:
        raise ValidationError({'chapters': 'Put entries into at least one chapter.'})
    wanted = [x.get('experiment') for c in chapters_in for x in c['entries']]
    exps = {e.id: e for e in Experiment.objects.filter(pk__in=wanted, project__in=visible_projects(request.user)).select_related('project')}
    if len(exps) != len(set(wanted)):
        raise ValidationError({'chapters': 'Entries of your projects only.'})
    chapters, cited, seen = [], [], set()
    refs = {}
    for r in Reference.objects.filter(project__in={e.project_id for e in exps.values()}):
        refs.setdefault(r.project_id, []).append(r)
    for c in chapters_in:
        parts = []
        for x in c['entries']:
            e = exps[x['experiment']]
            parts.append(dict(experiment=e, heading=str(x.get('heading') or e.title)[:300], scheme=x.get('scheme'),
                              reagents=x.get('reagents') or [], body=x.get('body') or {}, source=str(x.get('source') or '')[:300]))
            text = (e.text or '').lower()
            for r in refs.get(e.project_id, []):                      # the references this entry cites
                if r.doi.lower() in text and r.doi.lower() not in seen:
                    seen.add(r.doi.lower())
                    cited.append(formatted(r.csl, r.doi))
        chapters.append(dict(title=str(c.get('title') or '')[:200], intro=str(c.get('intro') or '')[:20000], parts=parts))
    meta = {k: str(d.get(k) or '')[:300] for k in ('title', 'author', 'degree', 'institution', 'year')}
    content = thesis_docx(meta, chapters, cited)
    for c in chapters:
        for p in c['parts']:
            audit(request.user, 'procedure exported', experiment=p['experiment'], format='docx (thesis)', version=p['experiment'].version)
    name = re.sub(r'[^\w\- ]+', '', meta['title'] or 'Thesis').strip()[:80] or 'Thesis'
    r = HttpResponse(content, content_type='application/vnd.openxmlformats-officedocument.wordprocessingml.document')
    r['Content-Disposition'] = f'attachment; filename="{name}.docx"'
    return r


# ------------------------------------------------------------------------------------------- the lab's reactions
@api_view(['GET'])
def lab_reactions(request):
    from .views_lab import reactions
    qs = Experiment.objects.filter(project__in=visible_projects(request.user)).exclude(molecules=[])
    if request.query_params.get('exclude'):
        qs = qs.exclude(pk=request.query_params['exclude'])
    return reactions(request, None, qs=qs)


# ---------------------------------------------------------------------------------------------- sample family tree
@api_view(['GET'])
def sample_family(request, pk):
    projects = visible_projects(request.user)
    s = Sample.objects.filter(pk=pk, project__in=projects).select_related('project', 'experiment__project').first()
    if s is None:
        raise NotFound()

    def node(x):
        return dict(id=x.id, code=x.code, name=x.name, amount=x.amount, appearance=x.appearance)

    ancestors, p, seen = [], s.parent, {s.pk}
    while p is not None and p.pk not in seen:
        ancestors.insert(0, node(p))
        seen.add(p.pk)
        p = p.parent

    def tree(x, depth=0):
        kids = [] if depth > 12 else [tree(c, depth + 1) for c in x.children.select_related('project', 'experiment__project').order_by('created_at')]
        return {**node(x), 'children': kids}
    return Response(dict(ancestors=ancestors, tree=tree(s)))

