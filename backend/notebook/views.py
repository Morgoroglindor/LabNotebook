import hashlib
import re
import logging
import os
import shutil
import tempfile

from django.conf import settings
from django.contrib.auth import get_user_model, logout
from django.core.files import File
from django.db import transaction
from django.db.models import Count, Q
from django.middleware.csrf import get_token
from django.utils import timezone
from rest_framework import mixins, status, viewsets
from rest_framework.decorators import action, api_view, permission_classes
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

from . import archive as entry_archive, derived, files, instruments, reading, views_more
from .textutil import plain_text, update_links
from .instruments import lc, spectra
from .models import (supervised, Addendum, Attachment, AuditEvent, Dataset, Experiment, ExperimentVersion, Membership, Project,
                     Sample, Template, audit, notify)
from .permissions import ProjectRole, can_write, visible_projects
from .serializers import (AddendumSerializer, AttachmentSerializer, AuditEventSerializer, DatasetListSerializer,
                          DatasetSerializer, ExperimentListSerializer, ExperimentSerializer,
                          ExperimentVersionSerializer, MembershipSerializer, ProjectSerializer, SampleSerializer,
                          UserSerializer)

log = logging.getLogger('notebook')
User = get_user_model()

# The sections a new entry starts with: those of a paper notebook page.
TEMPLATE_SECTIONS = ['Aim', 'Materials and methods', 'Procedure and observations', 'Results', 'Conclusion']
TRACKED = ('title', 'status', 'body', 'drawing', 'stoich', 'procedure', 'conditions')        # what a version records as changed


def template_body(headings=None):
    content = []
    for h in headings or TEMPLATE_SECTIONS:
        content += [{'type': 'heading', 'attrs': {'level': 2}, 'content': [{'type': 'text', 'text': h}]},
                    {'type': 'paragraph'}]
    return {'type': 'doc', 'content': content}


def embedded(body, node_type):
    """The ids of the files / datasets placed in an entry's text (editor nodes fileEmbed / datasetEmbed)."""
    found, stack = set(), [body or {}]
    while stack:
        n = stack.pop()
        if isinstance(n, dict):
            if n.get('type') == node_type and (n.get('attrs') or {}).get('id') is not None:
                found.add(int(n['attrs']['id']))
            stack.extend(n.get('content') or [])
    return found


def check_password(user, request):
    if not user.check_password(request.data.get('password') or ''):
        raise ValidationError({'password': 'Wrong password: signing needs your password, as a signature does.'})


# ------------------------------------------------------------------------------------------------------------ login
@api_view(['GET'])
@permission_classes([AllowAny])
def me(request):
    """Who is logged in (or null); also sets the CSRF cookie the browser app sends back on every change."""
    get_token(request)
    return Response({'user': UserSerializer(request.user).data if request.user.is_authenticated else None})


@api_view(['POST'])
def logout_view(request):
    logout(request)
    return Response({'user': None})


@api_view(['GET'])
def users(request):
    """Everyone with an account (to add project members)."""
    return Response(UserSerializer(User.objects.filter(is_active=True).order_by('username'), many=True).data)


# ---------------------------------------------------------------------------------------------------------- helpers
def require_write(user, project):
    if not can_write(user, project):
        raise PermissionDenied('You can read this project but not change it.')


def project_from(request, field='project'):
    pid = request.data.get(field) or request.query_params.get(field)
    try:
        return visible_projects(request.user).get(pk=pid)
    except (Project.DoesNotExist, ValueError, TypeError):
        raise ValidationError({field: 'Unknown project, or not one of yours.'})


# --------------------------------------------------------------------------------------------------------- projects
class ProjectViewSet(viewsets.ModelViewSet):
    serializer_class = ProjectSerializer
    permission_classes = [ProjectRole]

    def get_queryset(self):
        if self.action == 'list' and self.request.query_params.get('all') and self.request.user.is_staff:
            # every project's name and code, for administrators adding people to projects (Accounts page)
            return Project.objects.all().annotate(experiment_count=Count('experiments', distinct=True), sample_count=Count('samples', distinct=True))
        return visible_projects(self.request.user).annotate(
            experiment_count=Count('experiments', distinct=True), sample_count=Count('samples', distinct=True))

    def perform_create(self, serializer):
        if supervised(self.request.user):
            raise PermissionDenied('Undergraduates and visitors work in projects others add them to '
                                   '(a demo project to practise on is fine).')
        from .models import group_of
        p = serializer.save(created_by=self.request.user, group_id=group_of(self.request.user))   # the maker's research group
        Membership.objects.create(project=p, user=self.request.user, role=Membership.OWNER)
        audit(self.request.user, 'project created', project=p, code=p.code, name=p.name)
        # shared from the start: two graduate students (or more) in one project, as co-owners or members
        role = self.request.data.get('shared_role') or Membership.OWNER
        if role not in (Membership.OWNER, Membership.MEMBER, Membership.VIEWER):
            role = Membership.MEMBER
        names = self.request.data.get('shared_with') or []
        for other in User.objects.filter(username__in=[n for n in names if isinstance(n, str)][:30], is_active=True).exclude(pk=self.request.user.pk):
            theirs = Membership.MEMBER if role == Membership.OWNER and supervised(other) else role   # a student is no co-owner
            Membership.objects.get_or_create(project=p, user=other, defaults={'role': theirs})
            audit(self.request.user, 'member added', project=p, member=other.username, role=theirs)

    def perform_update(self, serializer):
        before = {f: getattr(serializer.instance, f) for f in ('name', 'description', 'archived')}
        p = serializer.save()
        for f, old in before.items():
            if getattr(p, f) != old:
                audit(self.request.user, f'project {f} changed', project=p, **{'from': old, 'to': getattr(p, f)})

    def destroy(self, request, *args, **kwargs):
        raise PermissionDenied('Projects are archived, not deleted (set archived).')

    def check_object_permissions(self, request, obj):
        super().check_object_permissions(request, obj)
        if request.method not in ('GET', 'HEAD', 'OPTIONS') and obj.role_of(request.user) != Membership.OWNER:
            raise PermissionDenied('Only the project owners can change the project.')

    @action(detail=True)
    def structures(self, request, pk=None):
        """Every structure in the project (molecules drawn in experiments, samples' SMILES) for the structure search,
        which runs in the browser with RDKit.js."""
        project = self.get_object()
        out = []
        for e in project.experiments.exclude(smiles='').only('id', 'number', 'title', 'smiles', 'project'):
            for smi in dict.fromkeys(e.smiles.split('.')):
                if smi:
                    out.append(dict(kind='experiment', id=e.id, code=e.code, title=e.title, smiles=smi))
        for s in project.samples.exclude(smiles='').select_related('experiment__project', 'project'):
            out.append(dict(kind='sample', id=s.id, code=s.code, title=s.name, smiles=s.smiles))
        return Response(out)

    @action(detail=True, methods=['get', 'post', 'delete'])
    def members(self, request, pk=None):
        project = self.get_object()
        if request.method == 'GET':
            return Response(MembershipSerializer(project.memberships.select_related('user'), many=True).data)
        if project.role_of(request.user) != Membership.OWNER:
            raise PermissionDenied('Only the project owners can change who is in it.')
        if request.method == 'DELETE':
            for m in project.memberships.filter(pk=request.data.get('id')).exclude(user=request.user).select_related('user'):
                audit(request.user, 'member removed', project=project, member=m.user.username, role=m.role)
                m.delete()
            return Response(status=status.HTTP_204_NO_CONTENT)
        try:
            user = User.objects.get(username=request.data.get('username', ''))
        except User.DoesNotExist:
            raise ValidationError({'username': 'No such user. A lab administrator creates accounts.'})
        role = request.data.get('role', Membership.MEMBER)
        if role not in dict(Membership.ROLES):
            raise ValidationError({'role': 'owner, member or viewer'})
        m, created = Membership.objects.update_or_create(project=project, user=user, defaults={'role': role})
        audit(request.user, 'member added' if created else 'member role changed', project=project, member=user.username,
              role=role)
        return Response(MembershipSerializer(m).data, status=status.HTTP_201_CREATED)

    @action(detail=True)
    def reactions(self, request, pk=None):
        from .views_lab import reactions
        return reactions(request, self.get_object())

    @action(detail=True)
    def history(self, request, pk=None):
        """The project's audit trail (newest first; ?before=<event id> for the next page)."""
        project = self.get_object()
        qs = AuditEvent.objects.filter(project=project).select_related('user', 'experiment__project', 'sample__project',
                                                                        'sample__experiment__project', 'dataset')
        if request.query_params.get('before'):
            qs = qs.filter(id__lt=request.query_params['before'])
        return Response(AuditEventSerializer(qs[:200], many=True).data)


# ------------------------------------------------------------------------------------------------------ experiments
class ExperimentViewSet(mixins.ListModelMixin, mixins.RetrieveModelMixin, mixins.CreateModelMixin,
                        mixins.UpdateModelMixin, viewsets.GenericViewSet):
    """No delete: an experiment that went nowhere is marked done with a note, as in a paper notebook."""
    permission_classes = [ProjectRole]

    def get_serializer_class(self):
        return ExperimentListSerializer if self.action == 'list' else ExperimentSerializer

    def get_queryset(self):
        qs = Experiment.objects.filter(project__in=visible_projects(self.request.user)).select_related(
            'project', 'created_by', 'signed_by', 'witnessed_by').annotate(
            sample_count=Count('samples', distinct=True), attachment_count=Count('attachments', distinct=True))
        p = self.request.query_params
        if p.get('project'):
            qs = qs.filter(project_id=p['project'])
        if p.get('q'):
            q = p['q'].strip()
            qs = qs.filter(Q(title__icontains=q) | Q(smiles__icontains=q) | Q(inchikeys__icontains=q))
        return qs

    def create(self, request, *args, **kwargs):
        project = project_from(request)
        require_write(request.user, project)
        today = timezone.localdate()
        # As in a paper notebook the entry belongs to its day: "Experiment of 20 Nov 2026" until it gets a title.
        title = (request.data.get('title') or '').strip() or f'Experiment of {today:%d %b %Y}'.lstrip('0')
        tpl = request.data.get('template', True)
        template = None
        if (isinstance(tpl, int) and not isinstance(tpl, bool)) or (isinstance(tpl, str) and tpl.isdigit()):   # (True is an int too)
            template = Template.objects.filter(Q(project__isnull=True) | Q(project=project), pk=int(tpl)).first()
            if template is None:
                raise ValidationError({'template': 'Unknown template.'})
        # its type: as asked (an id or a key: 'assay'), else a synthesis, as every entry was before types
        from .models import ExperimentType
        from .views_types import project_types
        want = request.data.get('type')
        kind = None
        if want not in (None, ''):
            kinds = project_types(project)
            kind = kinds.filter(pk=int(want)).first() if str(want).isdigit() else kinds.filter(key=str(want)).first()
            if kind is None:
                raise ValidationError({'type': 'Not an experiment type of this project.'})
        kind = kind or ExperimentType.synthesis()
        body = request.data.get('body') or (template.body if template else template_body(kind.headings if kind else None)
                                            if tpl not in (False, 'false', 0) else {})
        exp = Experiment.create_next(project, title=title, created_by=request.user, body=body, status=Experiment.DRAFT, type=kind)
        exp.text = plain_text(exp.body)
        exp.save(update_fields=['text'])
        update_links(exp)
        audit(request.user, 'entry created', experiment=exp, version=exp.version, title=title,
              **({'template': template.name} if template else {}), **({'type': kind.name} if kind else {}))
        return Response(ExperimentSerializer(exp, context={'request': request}).data, status=status.HTTP_201_CREATED)

    def update(self, request, *args, **kwargs):
        exp = self.get_object()
        if exp.locked:
            who = exp.signed_by.get_full_name() or exp.signed_by.username
            raise PermissionDenied(f'Signed by {who} on {timezone.localtime(exp.signed_at):%d %b %Y}: '
                                   'the entry is locked. Add an addendum instead.')
        base = request.data.get('base_version')
        with transaction.atomic():
            exp = Experiment.objects.select_for_update().get(pk=exp.pk)
            if base is not None and int(base) < exp.version:
                last = exp.versions.first()
                if not (last and last.saved_by_id == request.user.id):        # someone else saved in between
                    return Response({'detail': 'Someone else saved this experiment while you were editing it.',
                                     'current': ExperimentSerializer(exp, context={'request': request}).data},
                                    status=status.HTTP_409_CONFLICT)
            ser = ExperimentSerializer(exp, data=request.data, partial=True, context={'request': request})
            ser.is_valid(raise_exception=True)
            ser.validated_data.pop('base_version', None)
            ser.validated_data.pop('project', None)                          # experiments do not move between projects
            before = {f: getattr(exp, f) for f in TRACKED}
            type_before = exp.type
            new_type = ser.validated_data.get('type', type_before)
            if 'type' in ser.validated_data and new_type is not None:
                from .views_types import project_types
                if not project_types(exp.project).filter(pk=new_type.pk).exists():
                    raise ValidationError({'type': 'Not an experiment type of this project.'})
            files_before, data_before = embedded(exp.body, 'fileEmbed'), embedded(exp.body, 'datasetEmbed')
            exp = ser.save()
            if 'body' in ser.validated_data or 'title' in ser.validated_data:
                exp.text = plain_text(exp.body)
                exp.save(update_fields=['text'])
                update_links(exp)
            if exp.type_id != (type_before.id if type_before else None):        # what kind of experiment it is
                audit(request.user, 'type changed', experiment=exp, version=exp.version,
                      **{'from': type_before.name if type_before else '', 'to': exp.type.name if exp.type else ''})
            changed = [f for f in TRACKED if getattr(exp, f) != before[f]]
            if changed:                                                      # every change is a version of its own
                v = exp.snapshot(request.user, changed).version
                for f in ('title', 'status'):
                    if f in changed:
                        audit(request.user, f'{f} changed', experiment=exp, version=v, **{'from': before[f], 'to': getattr(exp, f)})
                for f, what in (('body', 'text edited'), ('drawing', 'drawing edited'), ('stoich', 'stoichiometry edited'),
                                ('procedure', 'procedure edited'), ('conditions', 'conditions edited')):
                    if f in changed:
                        audit(request.user, what, experiment=exp, version=v)
                files_after, data_after = embedded(exp.body, 'fileEmbed'), embedded(exp.body, 'datasetEmbed')
                for a in Attachment.objects.filter(pk__in=files_before ^ files_after, experiment=exp):
                    audit(request.user, 'file placed in text' if a.pk in files_after else 'file taken out of text',
                          attachment=a, version=v, name=a.original_name)
                for d in Dataset.objects.filter(pk__in=data_before ^ data_after):
                    audit(request.user, 'data placed in text' if d.pk in data_after else 'data taken out of text',
                          experiment=exp, version=v, dataset=d, name=d.original_name)
            exp.refresh_from_db()
        return Response(ExperimentSerializer(exp, context={'request': request}).data)

    @action(detail=True)
    def versions(self, request, pk=None):
        exp = self.get_object()
        n = request.query_params.get('version')
        if n:
            v = exp.versions.filter(version=n).first()
            if not v:
                raise ValidationError({'version': 'No such version'})
            return Response(ExperimentVersionSerializer(v).data)
        return Response([{'version': v.version, 'title': v.title, 'saved_at': v.saved_at, 'changes': v.changes,
                          'saved_by': UserSerializer(v.saved_by).data if v.saved_by else None}
                         for v in exp.versions.select_related('saved_by')])

    @action(detail=True, methods=['post'])
    def restore(self, request, pk=None):
        """Bring back the content of an older version (text, drawing, stoichiometry, procedure, title). Nothing is
        erased: it becomes the next version, and the history says which one it came from."""
        exp = self.get_object()
        if exp.locked:
            raise PermissionDenied('The entry is signed: add an addendum instead.')
        require_write(request.user, exp.project)
        old = exp.versions.filter(version=request.data.get('version')).first()
        if old is None:
            raise ValidationError({'version': 'No such version.'})
        with transaction.atomic():
            before = {f: getattr(exp, f) for f in TRACKED}
            for f in ('title', 'body', 'drawing', 'stoich', 'procedure', 'conditions'):
                setattr(exp, f, getattr(old, f))
            exp.smiles = old.smiles
            exp.text = plain_text(exp.body)
            exp.save()
            update_links(exp)
            changed = [f for f in TRACKED if getattr(exp, f) != before[f]]
            v = exp.snapshot(request.user, changed).version
            audit(request.user, 'restored', experiment=exp, version=v, restored_from=old.version, fields=changed)
        exp.refresh_from_db()
        return Response(ExperimentSerializer(exp, context={'request': request}).data)

    @action(detail=True)
    def history(self, request, pk=None):
        """Everything that happened to the entry and its samples, files and data, newest first."""
        exp = self.get_object()
        qs = AuditEvent.objects.filter(experiment=exp).select_related('user', 'experiment__project', 'sample__project',
                                                                       'sample__experiment__project', 'dataset')
        return Response(AuditEventSerializer(qs[:500], many=True).data)

    @action(detail=True, methods=['post'])
    def sign(self, request, pk=None):
        """The author signs the finished entry (with their password): it is locked from then on."""
        exp = self.get_object()
        if exp.created_by_id != request.user.id:
            raise PermissionDenied('Only the author signs an entry; others can witness it after.')
        if exp.locked:
            raise ValidationError('Already signed.')
        check_password(request.user, request)
        student = supervised(request.user)
        with transaction.atomic():
            exp.signed_by, exp.signed_at = request.user, timezone.now()
            # an undergraduate's entry is done once approved (witnessed by a graduate student, a PI or an administrator)
            want = Experiment.ONGOING if student else Experiment.DONE
            if exp.status != want:
                exp.status = want
            exp.save()
            v = exp.snapshot(request.user, ['signed']).version
            audit(request.user, 'signed', experiment=exp, version=v)
            digest = entry_archive.build(exp, request.data.get('scheme'))
            audit(request.user, 'archive made', experiment=exp, version=v, sha256=digest)
        if student:
            views_more.ask_approval(request, exp)
        return Response(ExperimentSerializer(exp, context={'request': request}).data)

    @action(detail=True, methods=['post'])
    def witness(self, request, pk=None):
        """Another member confirms they read the signed entry (with their password)."""
        exp = self.get_object()
        if not exp.locked:
            raise ValidationError('The author signs the entry first.')
        if exp.witnessed_at:
            raise ValidationError('Already witnessed.')
        if request.user.id == exp.created_by_id:
            raise PermissionDenied('A witness is someone other than the author.')
        if exp.project.role_of(request.user) is None:
            raise PermissionDenied('Only project members can witness.')
        approval = supervised(exp.created_by)
        if approval and supervised(request.user):
            raise PermissionDenied("An undergraduate's or visitor's entry is approved by a graduate student, a postdoc, a PI or an administrator.")
        check_password(request.user, request)
        exp.witnessed_by, exp.witnessed_at = request.user, timezone.now()
        fields = ['witnessed_by', 'witnessed_at']
        if approval:
            exp.status = Experiment.DONE
            fields.append('status')
        exp.save(update_fields=fields)
        audit(request.user, 'approved' if approval else 'witnessed', experiment=exp)
        notify(exp.created_by, request.user, 'witnessed',
               f'{request.user.get_full_name() or request.user.username} {"approved" if approval else "witnessed"} {exp.code} {exp.title}', exp)
        return Response(ExperimentSerializer(exp, context={'request': request}).data)

    @action(detail=True, methods=['post'])
    def repeat(self, request, pk=None):
        new = views_more.repeat(request, self.get_object())
        return Response(ExperimentSerializer(new, context={'request': request}).data, status=status.HTTP_201_CREATED)

    @action(detail=True)
    def related(self, request, pk=None):
        return Response(views_more.related(request, self.get_object()))

    @action(detail=True, methods=['get', 'post'])
    def comments(self, request, pk=None):
        return views_more.comments(request, self.get_object())

    @action(detail=True, methods=['post'])
    def request_witness(self, request, pk=None):
        return views_more.request_witness(request, self.get_object())

    @action(detail=True, url_path='archive')
    def archive_download(self, request, pk=None):
        return views_more.archive_file(request, self.get_object())

    @action(detail=True, methods=['post'])
    def export(self, request, pk=None):
        """The final procedure as a Word document (the browser sends what it shows: title, scheme picture, reagents,
        the procedure text); recorded in the history."""
        from django.http import HttpResponse
        from .export_docx import procedure_docx
        exp = self.get_object()
        data = request.data
        content = procedure_docx(exp, title=data.get('title') or exp.title, scheme=data.get('scheme'),
                                 reagents=data.get('reagents') or [], body=data.get('body') or exp.procedure,
                                 source=data.get('source') or '')
        audit(request.user, 'procedure exported', experiment=exp, format='docx', version=exp.version)
        name = re.sub(r'[^\w\- ]+', '', f'{exp.code} {data.get("title") or exp.title}').strip()[:80] or exp.code
        r = HttpResponse(content, content_type='application/vnd.openxmlformats-officedocument.wordprocessingml.document')
        r['Content-Disposition'] = f'attachment; filename="{name}.docx"'
        return r

    @action(detail=True, methods=['post'])
    def note_export(self, request, pk=None):
        """Record an export the browser made itself (PDF by printing, text copied)."""
        exp = self.get_object()
        fmt = str(request.data.get('format', ''))[:20]
        audit(request.user, 'procedure exported', experiment=exp, format=fmt, version=exp.version)
        return Response(status=status.HTTP_204_NO_CONTENT)

    @action(detail=True, methods=['post'])
    def addenda(self, request, pk=None):
        """A dated note under a signed entry (the entry itself does not change)."""
        exp = self.get_object()
        require_write(request.user, exp.project)
        if not exp.locked:
            raise ValidationError('Write in the entry itself until it is signed.')
        body = request.data.get('body') or {}
        if not body.get('content'):
            raise ValidationError({'body': 'Write the addendum first.'})
        a = Addendum.objects.create(experiment=exp, body=body, author=request.user)
        audit(request.user, 'addendum added', experiment=exp, addendum=a.pk)
        return Response(AddendumSerializer(a).data, status=status.HTTP_201_CREATED)


# ---------------------------------------------------------------------------------------------------------- samples
class SampleViewSet(mixins.ListModelMixin, mixins.RetrieveModelMixin, mixins.CreateModelMixin,
                    mixins.UpdateModelMixin, viewsets.GenericViewSet):
    serializer_class = SampleSerializer
    permission_classes = [ProjectRole]

    def get_queryset(self):
        qs = Sample.objects.filter(project__in=visible_projects(self.request.user)).select_related(
            'project', 'experiment__project').annotate(dataset_count=Count('datasets'))
        p = self.request.query_params
        for f in ('project', 'experiment'):
            if p.get(f):
                qs = qs.filter(**{f'{f}_id': p[f]})
        if p.get('q'):
            q = p['q'].strip()
            qs = qs.filter(Q(name__icontains=q) | Q(smiles__icontains=q) | Q(inchikey__iexact=q) | Q(notes__icontains=q))
        return qs

    def create(self, request, *args, **kwargs):
        ser = self.get_serializer(data=request.data)
        ser.is_valid(raise_exception=True)
        d = dict(ser.validated_data)
        project, experiment = d.pop('project'), d.pop('experiment', None)
        if project not in visible_projects(request.user):
            raise ValidationError({'project': 'Not one of your projects.'})
        require_write(request.user, project)
        s = Sample.create_next(project, experiment, created_by=request.user, **d)
        audit(request.user, 'sample created', sample=s, code=s.code, name=s.name)
        s.dataset_count = 0
        return Response(self.get_serializer(s).data, status=status.HTTP_201_CREATED)

    def perform_update(self, serializer):
        serializer.validated_data.pop('project', None)
        serializer.validated_data.pop('experiment', None)        # the code depends on these: they stay
        before = {f: getattr(serializer.instance, f) for f in ('name', 'smiles', 'inchikey', 'notes', 'location', 'amount', 'appearance', 'parent')}
        s = serializer.save()
        for f, old in before.items():
            if getattr(s, f) != old:
                audit(self.request.user, f'sample {f} changed', sample=s, code=s.code, **{'from': old, 'to': getattr(s, f)})


# --------------------------------------------------------------------------------------------------------- datasets
class DatasetViewSet(mixins.ListModelMixin, mixins.RetrieveModelMixin, mixins.UpdateModelMixin, viewsets.GenericViewSet):
    """Upload an instrument file to an entry (POST multipart: experiment, and optionally the sample measured; or a
    sample alone, its entry following; file, hint), see what the reader found, download the raw file. Files are never
    deleted through the notebook."""
    permission_classes = [ProjectRole]

    def get_serializer_class(self):
        return DatasetListSerializer if self.action == 'list' else DatasetSerializer

    def get_queryset(self):
        qs = Dataset.objects.filter(project__in=visible_projects(self.request.user)).select_related(
            'project', 'experiment__project', 'sample__project', 'sample__experiment__project', 'uploaded_by')
        p = self.request.query_params
        if p.get('sample'):
            qs = qs.filter(sample_id=p['sample'])
        if p.get('experiment'):
            qs = qs.filter(Q(experiment_id=p['experiment']) | Q(experiment__isnull=True, sample__experiment_id=p['experiment']))
        if p.get('project'):
            qs = qs.filter(project_id=p['project'])
        if p.get('technique'):
            qs = qs.filter(technique=p['technique'])
        return qs

    def update(self, request, *args, **kwargs):
        ds = self.get_object()                                   # only the notes and the HPLC method can change
        old = ds.notes
        ds.notes = request.data.get('notes', ds.notes)
        ds.save(update_fields=['notes'])
        if ds.notes != old:
            audit(request.user, 'file notes changed', dataset=ds, name=ds.original_name, **{'from': old, 'to': ds.notes})
        if 'method' in request.data:
            from .models import LCMethod
            m = request.data.get('method')
            method = LCMethod.objects.filter(pk=m, project=ds.owner_project).first() if m else None
            if m and method is None:
                raise ValidationError({'method': 'No such method in this project.'})
            if method != ds.method:
                audit(request.user, 'file method set', dataset=ds, name=ds.original_name, method=method.name if method else None)
                ds.method = method
                ds.save(update_fields=['method'])
        return Response(DatasetSerializer(ds).data)

    def create(self, request, *args, **kwargs):
        mine = visible_projects(request.user)
        sample = experiment = None
        if request.data.get('sample') not in (None, '', 'null'):
            try:
                sample = Sample.objects.select_related('project', 'experiment').get(pk=request.data.get('sample'), project__in=mine)
            except (Sample.DoesNotExist, ValueError, TypeError):
                raise ValidationError({'sample': 'Unknown sample, or not in one of your projects.'})
        if request.data.get('experiment') not in (None, '', 'null'):
            try:
                experiment = Experiment.objects.select_related('project').get(pk=request.data.get('experiment'), project__in=mine)
            except (Experiment.DoesNotExist, ValueError, TypeError):
                raise ValidationError({'experiment': 'Unknown entry, or not in one of your projects.'})
        if sample is None and experiment is None:
            raise ValidationError({'experiment': 'Which entry is it data of?'})
        if sample is not None and experiment is not None and sample.project_id != experiment.project_id:
            raise ValidationError({'sample': 'That sample is of another project.'})
        require_write(request.user, (experiment or sample).project)
        up = request.FILES.get('file')
        if not up:
            raise ValidationError({'file': 'Choose a file.'})
        ds = store_upload(request, sample, up, request.data.get('hint', 'auto'), experiment=experiment)
        return Response(DatasetSerializer(ds).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=['post'])
    def reparse(self, request, pk=None):
        """Read the stored file again (after a reader was improved), optionally with another hint."""
        ds = self.get_object()
        require_write(request.user, ds.owner_project)
        tmp = tempfile.mkdtemp(prefix='reparse_')
        try:
            path = os.path.join(tmp, ds.original_name)
            with ds.file.open('rb') as src, open(path, 'wb') as out:
                shutil.copyfileobj(src, out)
            before = (ds.reader, ds.status)
            ds.hint = request.data.get('hint', 'auto') if request.data.get('hint') in ('auto', 'lc', 'spectrum', 'cv', 'plate', 'nmr') else 'auto'
            result = reading.read_now(ds, path, ds.hint)
            ds.save()
            reading.save_derived(ds, result)
            audit(request.user, 'data file read again', dataset=ds, name=ds.original_name,
                  **{'from': ' / '.join(before), 'to': f'{ds.reader} / {ds.status}'})
        finally:
            shutil.rmtree(tmp, ignore_errors=True)
        return Response(DatasetSerializer(ds).data)

    # ---- what the LC viewer and Xpectra pages ask for (from the derived data: no raw file reading)
    def _data(self, kind):
        ds = self.get_object()
        if ds.status != Dataset.PARSED:
            raise ValidationError('This file was not read.')
        if kind == 'lc' and ds.technique != Dataset.LC:
            raise ValidationError('Not a chromatogram.')
        try:
            return derived.load(ds)
        except instruments.ReadError as e:
            raise ValidationError(str(e))

    @action(detail=True, url_path='lc')
    def lc_view(self, request, pk=None):
        """Everything the LC viewer page starts with: the default chromatogram, the spectrum at its main peak, the TIC
        and the mass spectrum there."""
        arrays, meta = self._data('lc')
        nm = _float(request.query_params.get('nm'))
        if nm is None and len(arrays['wl']):
            nm = lc.default_channel(arrays['wl'])
        from .views_lab import library_of
        chrom = lc.chromatogram(arrays, nm, _float(request.query_params.get('bw')) or lc.BAND_NM,
                                library=library_of(self.get_object().owner_project))
        at = chrom['main_peak']['rt'] if chrom['main_peak'] else float(arrays['t'][len(arrays['t']) // 2])
        wl = arrays['wl']
        return Response(dict(
            meta=meta, chromatogram=chrom, spectrum=lc.spectrum_at(arrays, at), tic=lc.tic(arrays), ms=lc.ms_at(arrays, at),
            wavelengths=[float(wl.min()), float(wl.max())] if len(wl) >= lc.MIN_PDA_WAVELENGTHS else None,
            channels=[float(v) for v in wl] if 0 < len(wl) < lc.MIN_PDA_WAVELENGTHS else None,
            time_range=[float(arrays['t'][0]), float(arrays['t'][-1])]))

    @action(detail=True, url_path='lc/chromatogram')
    def lc_chromatogram(self, request, pk=None):
        from .views_lab import library_of
        arrays, _meta = self._data('lc')
        p = request.query_params
        return Response(lc.chromatogram(arrays, _float(p.get('nm')), _float(p.get('bw')) or lc.BAND_NM,
                                        library=library_of(self.get_object().owner_project)))

    @action(detail=True, url_path='lc/at')
    def lc_at(self, request, pk=None):
        """The UV-vis spectrum and the mass spectrum at a time (the cursor)."""
        arrays, _meta = self._data('lc')
        t = _float(request.query_params.get('t')) or 0.0
        ev = request.query_params.get('event')
        return Response(dict(spectrum=lc.spectrum_at(arrays, t), ms=lc.ms_at(arrays, t, ev)))

    @action(detail=True, url_path='lc/tic')
    def lc_tic(self, request, pk=None):
        arrays, _meta = self._data('lc')
        return Response(lc.tic(arrays, request.query_params.get('event')))

    @action(detail=True, url_path='results')
    def results_from_data(self, request, pk=None):
        """Rows for a kind's results table from what was read (GET ?type=<id>): λmax, E1/2, IC50 …"""
        from .from_data import proposals
        from .views_types import project_types
        ds = self.get_object()
        t = project_types(ds.owner_project).filter(pk=int(_float(request.query_params.get('type')) or 0)).first()
        if t is None:
            raise ValidationError({'type': 'Not a kind of this project.'})
        return Response(proposals(ds, t.columns) if ds.status == Dataset.PARSED else [])

    @action(detail=True, methods=['post'], url_path='plate')
    def plate_fit(self, request, pk=None):
        """A plate's layout (which wells are blanks, controls, which compound at which concentration) and the
        dose-response fits made from it, kept with the file."""
        from .instruments import plate
        ds = self.get_object()
        require_write(request.user, ds.owner_project)
        if ds.technique != Dataset.PLATE or ds.status != Dataset.PARSED:
            raise ValidationError('Not a read plate.')
        layout = request.data.get('layout')
        if not isinstance(layout, dict) or not isinstance(layout.get('wells'), dict) or len(layout['wells']) > 1536:
            raise ValidationError({'layout': 'Which wells are blanks, controls and samples.'})
        try:
            fit = plate.fit(ds.summary, layout)
        except ValueError as e:
            raise ValidationError(str(e))
        ds.analysis = dict(layout=layout, fit=fit)
        ds.save(update_fields=['analysis'])
        audit(request.user, 'plate analysed', dataset=ds, name=ds.original_name,
              ic50={g['name']: g.get('ic50') for g in fit['groups']})
        return Response(DatasetSerializer(ds).data)

    @action(detail=True, url_path='spectra')
    def spectra_view(self, request, pk=None):
        arrays, meta = self._data('spectra')
        return Response(spectra.all_data(arrays, meta))

    @action(detail=True)
    def download(self, request, pk=None):
        ds = self.get_object()
        return files.serve(ds.file, ds.original_name, inline_wanted=False)


# ------------------------------------------------------------------------------------------------------ attachments
class AttachmentViewSet(mixins.ListModelMixin, mixins.RetrieveModelMixin, viewsets.GenericViewSet):
    """Files placed in an entry's text: upload (POST multipart: experiment, file), list (?experiment=), view / download.
    Never deleted."""
    serializer_class = AttachmentSerializer
    permission_classes = [ProjectRole]

    def get_queryset(self):
        qs = Attachment.objects.filter(experiment__project__in=visible_projects(self.request.user)).select_related(
            'experiment__project', 'uploaded_by')
        if self.request.query_params.get('experiment'):
            qs = qs.filter(experiment_id=self.request.query_params['experiment'])
        return qs

    def create(self, request, *args, **kwargs):
        try:
            exp = Experiment.objects.select_related('project').get(pk=request.data.get('experiment'),
                                                                  project__in=visible_projects(request.user))
        except (Experiment.DoesNotExist, ValueError, TypeError):
            raise ValidationError({'experiment': 'Unknown entry, or not in one of your projects.'})
        require_write(request.user, exp.project)
        up = request.FILES.get('file')
        if not up:
            raise ValidationError({'file': 'Choose a file.'})
        if up.size > settings.MAX_UPLOAD_MB * 1024 * 1024:
            raise ValidationError({'file': f'Larger than {settings.MAX_UPLOAD_MB} MB.'})
        h = hashlib.sha256()
        for chunk in up.chunks():
            h.update(chunk)
        up.seek(0)
        a = Attachment(experiment=exp, original_name=os.path.basename(up.name), size=up.size, sha256=h.hexdigest(),
                       content_type=(up.content_type or '')[:120], uploaded_by=request.user)
        a.file.save(a.original_name, up, save=False)
        a.save()
        audit(request.user, 'file attached', attachment=a, name=a.original_name, sha256=a.sha256, size=a.size)
        return Response(AttachmentSerializer(a).data, status=status.HTTP_201_CREATED)

    @action(detail=True)
    def download(self, request, pk=None):
        a = self.get_object()
        # shown in the page only if it really is a picture (or PDF); never as a page of its own that could run scripts
        r = files.serve(a.file, a.original_name, inline_wanted=request.query_params.get('download') is None, svg_inline=True)
        r['Cache-Control'] = 'private, max-age=86400'               # the file behind an id never changes
        return r


def store_upload(request, sample, up, hint, via='', experiment=None):
    """Store an uploaded instrument file with its entry (and the sample measured, if any) and read it (now, or in the
    background when large)."""
    if up.size > settings.MAX_UPLOAD_MB * 1024 * 1024:
        raise ValidationError({'file': f'Larger than {settings.MAX_UPLOAD_MB} MB.'})
    name = os.path.basename(up.name)
    tmp = tempfile.mkdtemp(prefix='upload_')
    try:
        path = os.path.join(tmp, name)                           # the readers look at the file name too
        h = hashlib.sha256()
        with open(path, 'wb') as out:
            for chunk in up.chunks():
                h.update(chunk)
                out.write(chunk)
        experiment = experiment or (sample.experiment if sample is not None else None)
        ds = Dataset(sample=sample, experiment=experiment, project=(experiment or sample).project,
                     original_name=name, size=up.size, sha256=h.hexdigest(), uploaded_by=request.user,
                     hint=hint if hint in ('auto', 'lc', 'spectrum', 'cv', 'plate', 'nmr') else 'auto')
        later = reading.in_background(up.size)
        result = None
        if later:
            ds.status = Dataset.READING                     # large: read after the upload returns
        else:
            result = reading.read_now(ds, path, ds.hint)
        with open(path, 'rb') as f:
            ds.file.save(name, File(f), save=False)
        ds.save()
        if later:
            reading.read_later(ds.pk)
        else:
            reading.save_derived(ds, result)
        audit(request.user, 'data file uploaded', dataset=ds, name=name, sha256=ds.sha256, status=ds.status,
              reader=ds.reader, **({'via': via} if via else {}))
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    return ds


def _float(v):
    try:
        return float(v) if v not in (None, '') else None
    except (TypeError, ValueError):
        return None
