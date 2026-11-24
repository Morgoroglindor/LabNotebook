"""
The notebook's connections and team work:

    POST /experiments/<id>/repeat/          a new entry of today repeating this one (drawing, amounts, plan)
    GET  /experiments/<id>/related/         repeats, links to and from it, and where its compounds were made / used
    GET  /resolve/?code=BT-001-1            what a code written in a text points to
    /templates/                             starting pages of the lab or of a project
    GET/POST /experiments/<id>/comments/    remarks on an entry (POST {id, resolve} closes one)
    POST /experiments/<id>/request_witness/ ask someone to witness a signed entry
    /notifications/                         what is new for me; POST /notifications/read/
    GET  /search/?q=                        entries, samples, files and results (purity>95, lmax:480, rt:21.1)
    GET  /experiments/<id>/archive/         the archive made when the entry was signed
"""
import re

from django.contrib.auth import get_user_model
from django.db.models import Q
from django.utils import timezone
from rest_framework import mixins, serializers, status, viewsets
from rest_framework.decorators import action, api_view
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response

from .models import (Profile, supervised, Attachment, Comment, Dataset, Experiment, Membership, Notification, Sample, Template, audit, notify)
from .permissions import can_write, visible_projects
from .serializers import UserSerializer
from .textutil import find_codes, resolve as resolve_code, strip_for_repeat

User = get_user_model()


def _entry(e):
    return dict(id=e.id, code=e.code, title=e.title, created_at=e.created_at, status=e.status, locked=e.locked,
                author=e.created_by.get_full_name() or e.created_by.username)


def _visible_experiment(request, pk):
    try:
        return Experiment.objects.select_related('project', 'created_by').get(pk=pk, project__in=visible_projects(request.user))
    except (Experiment.DoesNotExist, ValueError):
        raise ValidationError('Unknown entry, or not in one of your projects.')


# ------------------------------------------------------------------------------------------------- repeat, related
def repeat(request, exp):
    if not can_write(request.user, exp.project):
        raise PermissionDenied('You can read this project but not write in it.')
    body = strip_for_repeat(exp.body)
    note = {'type': 'paragraph', 'content': [{'type': 'text', 'text': f'Repeat of {exp.code} ({exp.title}).'}]}
    body = {**body, 'content': [note, *(body.get('content') or [])]}
    title = (request.data.get('title') or '').strip() or f'Repeat of {exp.title}'
    new = Experiment.create_next(exp.project, title=title[:300], created_by=request.user, body=body,
                                 status=Experiment.DRAFT, drawing=exp.drawing, smiles=exp.smiles,
                                 inchikeys=exp.inchikeys, molecules=exp.molecules, stoich=exp.stoich, repeat_of=exp,
                                 type=exp.type)
    from .textutil import plain_text, update_links
    new.text = plain_text(new.body)
    new.save(update_fields=['text'])
    update_links(new)
    audit(request.user, 'entry created', experiment=new, version=new.version, title=new.title, repeat_of=exp.code)
    audit(request.user, 'repeated', experiment=exp, new=new.code)
    return new


def related(request, exp):
    projects = visible_projects(request.user)
    seen = Experiment.objects.filter(project__in=projects).select_related('project', 'created_by')
    out = dict(
        repeat_of=_entry(exp.repeat_of) if exp.repeat_of_id and exp.repeat_of.project in projects else None,
        repeats=[_entry(e) for e in seen.filter(repeat_of=exp)],
        # a code written in the text names an entry or sample of any project; only those one may see are shown
        links_out=[dict(code=l.code, entry=_entry(l.experiment) if l.experiment_id and l.experiment.project in projects else None,
                        sample=dict(id=l.sample.id, code=l.sample.code, name=l.sample.name) if l.sample_id and l.sample.project in projects else None)
                   for l in exp.links_out.select_related('experiment__project', 'experiment__created_by', 'sample__project', 'sample__experiment__project')],
        links_in=[_entry(l.source) for l in exp.links_in.select_related('source__project', 'source__created_by')
                  if l.source.project in projects],
        compounds=[],
    )
    for m in exp.molecules or []:
        key = m.get('inchikey')
        if not key:
            continue
        made, used = [], []
        for e in seen.filter(inchikeys__contains=key).exclude(pk=exp.pk):
            for om in e.molecules or []:
                if om.get('inchikey') == key:
                    (made if om.get('role') == 'product' else used if om.get('role') == 'reactant' else []).append(_entry(e))
        samples = [dict(id=s.id, code=s.code, name=s.name) for s in Sample.objects.filter(project__in=projects, inchikey=key)
                   .select_related('project', 'experiment__project')]
        out['compounds'].append(dict(inchikey=key, formula=m.get('formula'), role=m.get('role'), made_in=made, used_in=used,
                                     samples=samples))
    return out


@api_view(['GET'])
def resolve_view(request):
    """What a code written in a text points to: {kind: 'experiment' | 'sample', id} or 404."""
    found = find_codes(request.query_params.get('code', ''), visible_projects(request.user))
    target = resolve_code(found[0]) if found else None
    if isinstance(target, Experiment) and target.project in visible_projects(request.user):
        return Response(dict(kind='experiment', id=target.id, code=target.code, title=target.title))
    if isinstance(target, Sample) and target.project in visible_projects(request.user):
        return Response(dict(kind='sample', id=target.id, code=target.code, title=target.name))
    return Response({'detail': 'No such entry or sample'}, status=status.HTTP_404_NOT_FOUND)


# --------------------------------------------------------------------------------------------------------- templates
class TemplateSerializer(serializers.ModelSerializer):
    created_by = UserSerializer(read_only=True)

    class Meta:
        model = Template
        fields = ['id', 'name', 'description', 'project', 'body', 'created_by', 'created_at', 'archived']
        read_only_fields = ['created_at']


class TemplateViewSet(mixins.ListModelMixin, mixins.RetrieveModelMixin, mixins.CreateModelMixin, mixins.UpdateModelMixin,
                      viewsets.GenericViewSet):
    """Templates of the whole lab (project empty) and of one's projects. ?project=<id> lists those usable there."""
    serializer_class = TemplateSerializer

    def get_queryset(self):
        qs = Template.objects.filter(Q(project__isnull=True) | Q(project__in=visible_projects(self.request.user)))
        if self.request.query_params.get('project'):
            qs = qs.filter(Q(project__isnull=True) | Q(project_id=self.request.query_params['project']))
        if self.action == 'list':
            qs = qs.filter(archived=False)
        return qs.select_related('created_by')

    def perform_create(self, serializer):
        project = serializer.validated_data.get('project')
        if project is not None and not can_write(self.request.user, project):
            raise PermissionDenied('You can read this project but not write in it.')
        t = serializer.save(created_by=self.request.user)
        audit(self.request.user, 'template created', project=project, name=t.name)

    def perform_update(self, serializer):
        t = serializer.instance
        if t.created_by_id != self.request.user.id and not self.request.user.is_staff:
            raise PermissionDenied('Only its author (or an administrator) changes a template.')
        serializer.validated_data.pop('project', None)               # a template stays where it was made
        serializer.save()
        audit(self.request.user, 'template changed', project=t.project, name=t.name, archived=t.archived)


# ---------------------------------------------------------------------------------------------- comments, witnesses
def comment_data(c):
    return dict(id=c.id, body=c.body, created_at=c.created_at, author=UserSerializer(c.author).data,
                resolved_at=c.resolved_at, resolved_by=UserSerializer(c.resolved_by).data if c.resolved_by_id else None)


def comments(request, exp):
    if request.method == 'GET':
        return Response([comment_data(c) for c in exp.comments.select_related('author', 'resolved_by')])
    if exp.project.role_of(request.user) is None:
        raise PermissionDenied('Only project members comment.')
    if request.data.get('resolve'):
        c = exp.comments.filter(pk=request.data['resolve']).first()
        if not c:
            raise ValidationError('No such comment.')
        c.resolved_by, c.resolved_at = request.user, timezone.now()
        c.save(update_fields=['resolved_by', 'resolved_at'])
        audit(request.user, 'comment resolved', experiment=exp, comment=c.pk)
        return Response(comment_data(c))
    body = (request.data.get('body') or '').strip()
    if not body:
        raise ValidationError({'body': 'Write the comment first.'})
    c = Comment.objects.create(experiment=exp, author=request.user, body=body[:5000])
    audit(request.user, 'comment added', experiment=exp, comment=c.pk, text=body[:200])
    who = (request.user.get_full_name() or request.user.username)
    told = set()
    for u in [exp.created_by, *[x.author for x in exp.comments.select_related('author')]]:
        if u.pk not in told:
            told.add(u.pk)
            notify(u, request.user, 'comment', f'{who} commented on {exp.code} {exp.title}: {body[:120]}', exp)
    for name in set(re.findall(r'@([\w.\-]+)', body)):                 # @username in a comment
        u = User.objects.filter(username=name).first()
        if u and u.pk not in told and exp.project.role_of(u):
            notify(u, request.user, 'mention', f'{who} mentioned you on {exp.code}: {body[:120]}', exp)
    return Response(comment_data(c), status=status.HTTP_201_CREATED)


def request_witness(request, exp):
    if not exp.locked:
        raise ValidationError('Sign the entry first.')
    u = User.objects.filter(username=request.data.get('username', '')).first()
    if not u or exp.project.role_of(u) is None or u.pk == exp.created_by_id:
        raise ValidationError({'username': 'Choose a project member other than the author.'})
    if supervised(exp.created_by) and supervised(u):
        raise ValidationError({'username': 'Choose a graduate student, a postdoc, a PI or an administrator: they approve this entry.'})
    who = request.user.get_full_name() or request.user.username
    notify(u, request.user, 'witness', f'{who} asks you to witness {exp.code} {exp.title}', exp)
    audit(request.user, 'witness requested', experiment=exp, witness=u.username)
    return Response(status=status.HTTP_204_NO_CONTENT)


def ask_approval(request, exp):
    """An undergraduate signed an entry: the project's graduate students, owners and PIs who are members are asked to
    approve it (the lab's PIs when the project has none of them)."""
    who = request.user.get_full_name() or request.user.username
    people = [m.user for m in exp.project.memberships.select_related('user') if m.user_id != exp.created_by_id
              and m.user.is_active and m.role != 'viewer' and not supervised(m.user)]
    if not people:
        pis = Profile.objects.filter(category=Profile.PI, user__is_active=True).select_related('user')
        if exp.project.group_id:                                  # the PIs of the project's research group
            pis = pis.filter(group_id=exp.project.group_id) or pis
        people = [p.user for p in pis]
    for u in people:
        notify(u, request.user, 'witness', f'{who} signed {exp.code} {exp.title}: please approve it', exp)
    audit(request.user, 'approval requested', experiment=exp, of=[u.username for u in people])


class NotificationViewSet(mixins.ListModelMixin, viewsets.GenericViewSet):
    def get_queryset(self):
        return Notification.objects.filter(user=self.request.user).select_related('actor', 'experiment__project')

    def list(self, request, *args, **kwargs):
        from .views_people import remind_endings
        remind_endings()                                           # a week before someone's last day (once an hour at most)
        qs = self.get_queryset()
        return Response(dict(unread=qs.filter(read_at__isnull=True).count(), items=[
            dict(id=n.id, kind=n.kind, text=n.text, created_at=n.created_at, read=n.read_at is not None,
                 experiment=n.experiment_id, actor=UserSerializer(n.actor).data if n.actor_id else None) for n in qs[:50]]))

    @action(detail=False, methods=['post'])
    def read(self, request):
        qs = self.get_queryset().filter(read_at__isnull=True)
        if request.data.get('ids'):
            qs = qs.filter(pk__in=request.data['ids'])
        n = qs.update(read_at=timezone.now())
        return Response(dict(marked=n))


# ------------------------------------------------------------------------------------------------------------ search
FILTER = re.compile(r'\b(purity|area|lmax|λmax|rt|em)\s*(>=|<=|>|<|:|=)\s*(\d+(?:[.,]\d+)?)(?:\s*-\s*(\d+(?:[.,]\d+)?))?', re.I)


OUTCOME = re.compile(r'\b(outcome|reason):("[^"]*"|\S+)', re.I)        # outcome:failed, reason:"side products"
OUTCOME_WORDS = {'worked': 'worked', 'ok': 'worked', 'partly': 'partly', 'partial': 'partly', 'failed': 'failed', 'fail': 'failed'}


def _results_match(d, filters):
    """Does a dataset's summary meet every result filter? purity / area: main peak area %; rt: main peak time (±0.2 min
    with ':'); lmax: lambda max of a spectrum (±5 nm with ':'); em: fluorescence emission maximum."""
    s = d.summary or {}
    for key, op, a, b in filters:
        key = {'area': 'purity', 'λmax': 'lmax'}.get(key.lower(), key.lower())
        if key in ('purity', 'rt'):
            m = s.get('main_peak') or {}
            v = m.get('area_pct' if key == 'purity' else 'rt')
            tol = 0.2 if key == 'rt' else 0.5
        else:
            traces = s.get('traces') or []
            want = 'fluorescence' if key == 'em' else None
            vals = [t.get('lambda_max') for t in traces if t.get('lambda_max') and (want is None or t.get('kind') == want)]
            v = vals[0] if vals else None
            tol = 5.0
        if v is None:
            return False
        a = float(a.replace(',', '.'))
        if b:
            if not (a <= v <= float(b.replace(',', '.'))):
                return False
        elif op in (':', '=') and abs(v - a) > tol:
            return False
        elif (op == '>' and not v > a) or (op == '<' and not v < a) or (op == '>=' and not v >= a) or (op == '<=' and not v <= a):
            return False
    return True


def all_words_entries(qs, words):
    for w in words:
        qs = qs.filter(Q(title__icontains=w) | Q(text__icontains=w) | Q(smiles__icontains=w) | Q(inchikeys__icontains=w))
    return qs


@api_view(['GET'])
def search(request):
    q = (request.query_params.get('q') or '').strip()
    outcome = [(k.lower(), v.strip('"').lower()) for k, v in OUTCOME.findall(q)]
    q = OUTCOME.sub(' ', q)
    filters = FILTER.findall(q)
    words = [w for w in FILTER.sub(' ', q).split() if w]
    projects = visible_projects(request.user)
    out = dict(entries=[], samples=[], data=[], files=[], filters=[f'{k}{o}{a}{"-" + b if b else ""}' for k, o, a, b in filters]
               + [f'{k}:{v}' for k, v in outcome])
    if not words and not filters and not outcome:
        return Response(out)
    if outcome:                                    # entries by how they turned out (see the entry's Outcome)
        qs = Experiment.objects.filter(project__in=projects)
        for k, v in outcome:
            qs = (qs.filter(conditions__outcome=OUTCOME_WORDS.get(v, v)) if k == 'outcome'
                  else qs.filter(conditions__outcome_reason__icontains=v))
        for e in all_words_entries(qs, words).select_related('project', 'created_by').order_by('-created_at')[:100]:
            c = e.conditions or {}
            out['entries'].append({**_entry(e), 'snippet': ' · '.join(x for x in (c.get('outcome'), c.get('outcome_reason')) if x)})
        return Response(out)

    def all_words(qs, fields):
        for w in words:
            cond = Q()
            for f in fields:
                cond |= Q(**{f'{f}__icontains': w})
            qs = qs.filter(cond)
        return qs

    if words:
        for e in all_words(Experiment.objects.filter(project__in=projects), ['title', 'text', 'smiles', 'inchikeys']).select_related('project', 'created_by')[:50]:
            snippet = ''
            low = e.text.lower()
            i = low.find(words[0].lower())
            if i >= 0:
                snippet = ('…' if i > 60 else '') + e.text[max(0, i - 60):i + 120].replace('\n', ' ') + '…'
            out['entries'].append({**_entry(e), 'snippet': snippet})
        for s in all_words(Sample.objects.filter(project__in=projects), ['name', 'notes', 'smiles', 'inchikey']).select_related('project', 'experiment__project')[:50]:
            out['samples'].append(dict(id=s.id, code=s.code, name=s.name, smiles=s.smiles))
        for a in all_words(Attachment.objects.filter(experiment__project__in=projects), ['original_name']).select_related('experiment__project')[:50]:
            out['files'].append(dict(id=a.id, name=a.original_name, experiment=a.experiment_id, code=a.experiment.code, is_image=a.is_image))
    data = Dataset.objects.filter(project__in=projects, status=Dataset.PARSED).select_related('project', 'experiment__project', 'sample__project', 'sample__experiment__project')
    if words:
        data = all_words(data, ['original_name', 'notes', 'sample__name'])
    for d in data[:2000]:
        if filters and not _results_match(d, filters):
            continue
        s = d.summary or {}
        m = s.get('main_peak') or {}
        t = (s.get('traces') or [{}])[0]
        out['data'].append(dict(id=d.id, sample=d.sample_id, sample_code=d.label, experiment=d.experiment_id, name=d.original_name, technique=d.technique,
                                main_rt=m.get('rt'), purity=m.get('area_pct'), lambda_max=t.get('lambda_max')))
        if len(out['data']) >= 100:
            break
    return Response(out)


def archive_file(request, exp):
    if not exp.archive:
        raise ValidationError('This entry has no archive: it is made when the entry is signed.')
    from .files import serve
    return serve(exp.archive, f'{exp.code} signed archive.zip', inline_wanted=False)
