"""Experiment types and their results tables: the notebook for any kind of experiment, not only syntheses.

GET    types/?project=<id>                     the lab's types and the project's own, each with tab: shown on its Data
POST   types/                                  {name, icon, sections, headings, columns, project?}: a project's own type
                                               (its owners), or a lab-wide one (no project: PIs, lab managers, admins)
PATCH  types/<id>/                             the same people change it
DELETE types/<id>/                             only if no entry and no result uses it (else it is archived)
POST   types/<id>/tab/                         {project, show}: a project shows a lab-wide type as a tab of its Data
GET    results/?project=<id>&type=<id>         the rows of a type's results table in a project
POST   results/                                {project, type, experiment?, sample?, dataset?, values, note}
PATCH  results/<id>/, DELETE results/<id>/     not once the row's entry is signed
GET    results/export/?project=<id>&type=<id>  the table as CSV
GET    results/columns/                        the results columns of every project one sees (by name and unit)
GET    results/find/?label=&unit=&min=&max=&q=  rows of every project one sees: IC50 below 10 µM, E1/2 0.2-0.4 V …
"""
import csv
import io

from django.db.models import Count, Q
from django.http import HttpResponse
from rest_framework import mixins, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError
from rest_framework.response import Response

from .models import MANAGERS, Experiment, ExperimentType, Membership, Project, ResultRow, audit, category_of
from .permissions import can_write, visible_projects
from .serializers import ExperimentTypeSerializer, ResultRowSerializer


def _project(request, value):
    try:
        return visible_projects(request.user).get(pk=int(value))
    except (Project.DoesNotExist, TypeError, ValueError):
        raise NotFound('No such project.')


def _may_shape(user, t_project):
    """Who adds and changes types: a project's owners for its own; PIs, lab managers and admins for the lab's."""
    if t_project is None:
        return user.is_staff or category_of(user) in MANAGERS
    return t_project.role_of(user) == Membership.OWNER


def project_types(project):
    """The types a project's entries may have: the lab's (not archived) and its own."""
    return ExperimentType.objects.filter(Q(project__isnull=True) | Q(project=project), archived=False)


def tab_ids(project):
    """The types a project's Data shows as tabs: its own, the lab-wide ones it chose, and any its entries have."""
    used = set(Experiment.objects.filter(project=project).exclude(type=None).values_list('type_id', flat=True))
    chosen = set(project.type_tabs.values_list('id', flat=True))
    own = set(project.own_types.filter(archived=False).values_list('id', flat=True))
    return used | chosen | own


class ExperimentTypeViewSet(viewsets.ModelViewSet):
    serializer_class = ExperimentTypeSerializer
    http_method_names = ['get', 'post', 'patch', 'delete']

    def get_queryset(self):
        mine = visible_projects(self.request.user)
        qs = ExperimentType.objects.filter(Q(project__isnull=True) | Q(project__in=mine))
        p = self.request.query_params.get('project')
        if p:
            qs = qs.filter(Q(project__isnull=True) | Q(project_id=p))
        return qs.annotate(entry_count=Count('experiments', distinct=True)).order_by('project_id', 'name')

    def list(self, request, *args, **kwargs):
        data = self.get_serializer(self.get_queryset(), many=True).data
        p = request.query_params.get('project')
        if p:
            tabs = tab_ids(_project(request, p))
            for d in data:
                d['tab'] = d['id'] in tabs
        return Response(data)

    def perform_create(self, serializer):
        project = serializer.validated_data.get('project')
        if project is not None and not visible_projects(self.request.user).filter(pk=project.pk).exists():
            raise NotFound('No such project.')
        if not _may_shape(self.request.user, project) or self.request.auth is not None:
            raise PermissionDenied('A project’s owners add its types; PIs and lab managers the lab’s.')
        t = serializer.save(created_by=self.request.user)
        audit(self.request.user, 'experiment type added', project=project, name=t.name, columns=[c['label'] for c in t.columns])

    def perform_update(self, serializer):
        t = serializer.instance
        if not _may_shape(self.request.user, t.project) or self.request.auth is not None:
            raise PermissionDenied('A project’s owners change its types; PIs and lab managers the lab’s.')
        serializer.validated_data.pop('project', None)            # a type stays where it was made
        t = serializer.save()
        audit(self.request.user, 'experiment type changed', project=t.project, name=t.name,
              columns=[c['label'] for c in t.columns], sections=t.sections)

    def perform_destroy(self, t):
        if not _may_shape(self.request.user, t.project) or self.request.auth is not None:
            raise PermissionDenied('A project’s owners remove its types; PIs and lab managers the lab’s.')
        audit(self.request.user, 'experiment type removed', project=t.project, name=t.name)
        if t.experiments.exists() or t.results.exists():          # entries and results keep it: archived, not deleted
            t.archived = True
            t.save(update_fields=['archived'])
        else:
            t.delete()

    def destroy(self, request, *args, **kwargs):
        self.perform_destroy(self.get_object())
        return Response(status=status.HTTP_204_NO_CONTENT)

    @action(detail=True, methods=['post'])
    def tab(self, request, pk=None):
        """A project shows (or stops showing) a lab-wide type as a tab of its Data."""
        t = self.get_object()
        project = _project(request, request.data.get('project'))
        if project.role_of(request.user) != Membership.OWNER:
            raise PermissionDenied('The project’s owners choose its tabs.')
        if t.project_id not in (None, project.id):
            raise ValidationError('That type belongs to another project.')
        show = request.data.get('show', True) not in (False, 'false', 0, '0')
        if t.project_id is None:
            (project.type_tabs.add if show else project.type_tabs.remove)(t)
        audit(request.user, 'data tab shown' if show else 'data tab hidden', project=project, name=t.name)
        return Response({'tab': t.id in tab_ids(project)})


class ResultRowViewSet(mixins.ListModelMixin, mixins.CreateModelMixin, mixins.UpdateModelMixin, mixins.DestroyModelMixin,
                       viewsets.GenericViewSet):
    serializer_class = ResultRowSerializer
    http_method_names = ['get', 'post', 'patch', 'delete']

    def get_queryset(self):
        qs = ResultRow.objects.filter(project__in=visible_projects(self.request.user)).select_related(
            'experiment__project', 'sample__project', 'created_by', 'type')
        p = self.request.query_params
        if p.get('project'):
            qs = qs.filter(project_id=p['project'])
        if p.get('type'):
            qs = qs.filter(type_id=p['type'])
        if p.get('experiment'):
            qs = qs.filter(experiment_id=p['experiment'])
        return qs

    def _check(self, project, t, experiment, sample, values):
        if not can_write(self.request.user, project):
            raise PermissionDenied('You can read this project but not change it.')
        if t is None or not project_types(project).filter(pk=t.pk).exists():
            raise ValidationError({'type': 'Not a type of this project.'})
        if experiment is not None and experiment.project_id != project.id:
            raise ValidationError({'experiment': 'Not an entry of this project.'})
        if experiment is not None and experiment.locked:
            raise PermissionDenied(f'{experiment.code} is signed: its results are locked. Add an addendum instead.')
        if sample is not None and sample.project_id != project.id:
            raise ValidationError({'sample': 'Not a sample of this project.'})
        keys = {c['key']: c for c in t.columns}
        clean = {}
        for k, v in (values or {}).items():
            if k not in keys or v in (None, ''):
                continue
            if keys[k]['kind'] == 'number':
                try:
                    v = float(str(v).replace(',', '.'))
                except ValueError:
                    raise ValidationError({'values': f'{keys[k]["label"]}: a number.'})
            else:
                v = str(v)[:200]
            clean[k] = v
        return clean

    def perform_create(self, serializer):
        d = serializer.validated_data
        project = _project(self.request, self.request.data.get('project'))
        values = self._check(project, d.get('type'), d.get('experiment'), d.get('sample'), d.get('values'))
        if d.get('dataset') is not None and d['dataset'].owner_project.pk != project.pk:
            raise ValidationError({'dataset': 'Not a data file of this project.'})
        row = serializer.save(project=project, values=values, created_by=self.request.user)
        audit(self.request.user, 'result added', project=project, experiment=row.experiment, type=row.type.name, values=values)

    def perform_update(self, serializer):
        row = serializer.instance
        if row.locked:
            raise PermissionDenied(f'{row.experiment.code} is signed: its results are locked.')
        d = serializer.validated_data
        d.pop('type', None)                                      # a row stays in its table
        values = self._check(row.project, row.type, d.get('experiment', row.experiment), d.get('sample', row.sample),
                             d.get('values', row.values))
        before = dict(row.values)
        row = serializer.save(values=values)
        audit(self.request.user, 'result changed', project=row.project, experiment=row.experiment, type=row.type.name,
              **{'from': before, 'to': values})

    def perform_destroy(self, row):
        if row.locked:
            raise PermissionDenied(f'{row.experiment.code} is signed: its results are locked.')
        if not can_write(self.request.user, row.project):
            raise PermissionDenied('You can read this project but not change it.')
        audit(self.request.user, 'result removed', project=row.project, experiment=row.experiment, type=row.type.name,
              values=row.values)
        row.delete()

    @action(detail=False)
    def columns(self, request):
        """The results columns of every project one sees, joined by name and unit (IC50 in µM of an Assay and of a
        project's own MTT kind are one): what can be searched across projects."""
        rows = ResultRow.objects.filter(project__in=visible_projects(request.user)).select_related('type')
        seen = {}
        for r in rows:
            for c in r.type.columns:
                if c['key'] not in r.values:
                    continue
                k = (c['label'].strip().lower(), c.get('unit', ''))
                e = seen.setdefault(k, dict(label=c['label'].strip(), unit=c.get('unit', ''), kind=c.get('kind', 'number'),
                                            kinds=set(), count=0))
                e['kinds'].add(r.type.name)
                e['count'] += 1
        out = [dict(v, kinds=sorted(v['kinds'])) for v in seen.values()]
        return Response(sorted(out, key=lambda x: (-x['count'], x['label'].lower())))

    @action(detail=False)
    def find(self, request):
        """Rows of every project one sees whose column (by name and unit) is between min and max, or contains the text;
        each with its project, kind, entry, sample and the row's other values. GET ?label=IC50&unit=µM&max=10&q=Bx"""
        p = request.query_params
        label, unit = (p.get('label') or '').strip().lower(), p.get('unit')
        if not label:
            raise ValidationError({'label': 'Which column?'})

        def num(v):
            try:
                return float(str(v).replace(',', '.'))
            except (TypeError, ValueError):
                return None
        lo, hi, q = num(p.get('min')), num(p.get('max')), (p.get('q') or '').strip().lower()
        out = []
        rows = ResultRow.objects.filter(project__in=visible_projects(request.user)).select_related(
            'project', 'type', 'experiment', 'sample')
        for r in rows:
            col = next((c for c in r.type.columns if c['label'].strip().lower() == label and (unit is None or c.get('unit', '') == unit)), None)
            if col is None or col['key'] not in r.values:
                continue
            v = r.values[col['key']]
            if lo is not None or hi is not None:
                x = num(v)
                if x is None or (lo is not None and x < lo) or (hi is not None and x > hi):
                    continue
            others = {c['label']: r.values[c['key']] for c in r.type.columns if c['key'] != col['key'] and c['key'] in r.values}
            if q and q not in ' '.join(str(x) for x in [v, r.note, *others.values(), r.sample.code if r.sample else '',
                                                         r.sample.name if r.sample else '', r.experiment.title if r.experiment else '']).lower():
                continue
            out.append(dict(id=r.id, value=v, unit=col.get('unit', ''), others=others, note=r.note,
                            project=r.project.code, project_id=r.project_id, kind=r.type.name, kind_icon=r.type.icon,
                            entry=r.experiment_id, entry_code=r.experiment.code if r.experiment else None,
                            entry_title=r.experiment.title if r.experiment else '', sample=r.sample_id,
                            sample_code=r.sample.code if r.sample else None, dataset=r.dataset_id, at=r.created_at))
        numeric = all(num(x['value']) is not None for x in out)
        out.sort(key=(lambda x: num(x['value'])) if numeric else (lambda x: str(x['value']).lower()))
        return Response(out[:2000])

    @action(detail=False)
    def export(self, request):
        project = _project(request, request.query_params.get('project'))
        t = project_types(project).filter(pk=request.query_params.get('type')).first() or \
            ExperimentType.objects.filter(pk=request.query_params.get('type'), results__project=project).first()
        if t is None:
            raise NotFound('No such type.')
        out = io.StringIO()
        w = csv.writer(out)
        w.writerow(['Entry', 'Sample'] + [c['label'] + (f' ({c["unit"]})' if c['unit'] else '') for c in t.columns] + ['Note', 'Added by', 'Added'])
        for r in self.get_queryset().filter(project=project, type=t):
            w.writerow([r.experiment.code if r.experiment else '', r.sample.code if r.sample else '']
                       + [r.values.get(c['key'], '') for c in t.columns]
                       + [r.note, r.created_by.get_full_name() or r.created_by.username, r.created_at.date().isoformat()])
        resp = HttpResponse(out.getvalue(), content_type='text/csv; charset=utf-8')
        resp['Content-Disposition'] = f'attachment; filename="{project.code}-{t.name}.csv"'
        return resp

