"""
Work of the lab beyond one entry:

    /keys/                          personal access keys for the desktop programs (POST makes one, shown once)
    POST /upload/                   an instrument file sent from LC viewer / Xpectra: to the sample its code names
                                    (field `code`, or a code in the file name: BT-001-1_run2.lcd)
    GET  /week/                     my open entries, entries waiting for my signature, witness requests, comments
    GET  /projects/<id>/reactions/  every reaction of a project with conditions, amounts and key results (?from=&to=)
    /compounds/                     the project's compound library (LC viewer's format); peaks are named with it
    /calibrations/                  calibration lines from standards, and the concentrations of unknowns
    POST /datasets/<id>/fit/        a kinetics fit (Xpectra's models) of the value at a wavelength against time
    GET  /status/                   for administrators: disk, database, backups, files that could not be read
"""
import datetime
import os
import shutil
from pathlib import Path

import numpy as np
from django.conf import settings
from django.db import connection
from django.db.models import Q
from django.utils import timezone
from rest_framework import mixins, serializers, status, viewsets
from rest_framework.decorators import action, api_view
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response

from . import derived
from .auth import new_key
from .instruments import ReadError, lc
from .instruments.common import finite as finite_value
from .models import (ApiKey, AuditEvent, Calibration, Comment, Compound, Dataset, Experiment, Notification, Sample,
                     audit)
from .permissions import can_write, visible_projects
from .serializers import UserSerializer
from .textutil import find_codes, resolve


# ------------------------------------------------------------------------------------------------------------ keys
class KeySerializer(serializers.ModelSerializer):
    class Meta:
        model = ApiKey
        fields = ['id', 'name', 'prefix', 'created_at', 'last_used_at', 'revoked_at', 'expires_at']
        read_only_fields = fields


class KeyViewSet(mixins.ListModelMixin, viewsets.GenericViewSet):
    serializer_class = KeySerializer

    def get_queryset(self):
        return ApiKey.objects.filter(user=self.request.user)

    def create(self, request):
        if request.auth is not None:                              # a key does not make keys
            raise PermissionDenied('Make keys on the notebook page, logged in.')
        from .models import supervised
        if supervised(request.user):
            raise PermissionDenied('Undergraduates and visitors do not connect the desktop programs: upload files on the sample page.')
        name = (request.data.get('name') or '').strip()
        if not name:
            raise ValidationError({'name': 'Say where the key is used (e.g. "HPLC PC").'})
        k, raw = new_key(request.user, name)
        audit(request.user, 'access key made', name=k.name, prefix=k.prefix)
        return Response({**KeySerializer(k).data, 'key': raw}, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=['post'])
    def revoke(self, request, pk=None):
        k = self.get_queryset().filter(pk=pk, revoked_at__isnull=True).first()
        if not k:
            raise ValidationError('No such key.')
        k.revoked_at = timezone.now()
        k.save(update_fields=['revoked_at'])
        audit(request.user, 'access key revoked', name=k.name, prefix=k.prefix)
        return Response(KeySerializer(k).data)


# ------------------------------------------------------------------------------------------- upload from programs
@api_view(['POST'])
def upload(request):
    """An instrument file from a desktop program, to the sample named by `code` or by a code in the file name."""
    from .views import store_upload
    up = request.FILES.get('file')
    if not up:
        raise ValidationError({'file': 'No file.'})
    projects = visible_projects(request.user)
    text = request.data.get('code') or up.name
    targets = [resolve(c) for c in find_codes(text, projects)]
    samples = [t for t in targets if isinstance(t, Sample)]
    if not samples:
        exps = [t for t in targets if isinstance(t, Experiment)]
        hint = f' {exps[0].code} has samples {", ".join(s.code for s in exps[0].samples.all()) or "(none yet)"}.' if exps else ''
        raise ValidationError({'code': f'No sample code (like BT-001-1) in "{text}".{hint}'})
    sample = samples[0]
    if sample.project not in projects:
        raise ValidationError({'code': 'Not a sample of one of your projects.'})
    if not can_write(request.user, sample.project):
        raise PermissionDenied(f'You can read {sample.project.code} but not add files to it.')
    ds = store_upload(request, sample, up, request.data.get('hint', 'auto'), via=request.data.get('program', ''))
    from .serializers import DatasetListSerializer
    return Response({**DatasetListSerializer(ds).data, 'url': f'/s/{sample.id}?d={ds.id}'}, status=status.HTTP_201_CREATED)


# ----------------------------------------------------------------------------------------------------------- my week
def _ref(e):
    return dict(id=e.id, code=e.code, title=e.title, status=e.status, created_at=e.created_at, updated_at=e.updated_at,
                locked=e.locked, project=e.project.code)


@api_view(['GET'])
def week(request):
    me = request.user
    mine = Experiment.objects.filter(created_by=me).select_related('project')
    try:
        days = max(1, min(365, int(request.query_params.get('days', 7))))
    except ValueError:
        raise ValidationError({'days': 'A number of days.'})
    old = timezone.now() - datetime.timedelta(days=days)
    witness = []
    for n in Notification.objects.filter(user=me, kind='witness').select_related('experiment__project').order_by('-created_at'):
        e = n.experiment
        if e and e.locked and not e.witnessed_at and all(w['id'] != e.id for w in witness):
            witness.append({**_ref(e), 'asked_at': n.created_at})
    open_comments = Comment.objects.filter(experiment__created_by=me, resolved_at__isnull=True).exclude(author=me) \
        .select_related('author', 'experiment__project')
    return Response(dict(
        open=[_ref(e) for e in mine.filter(signed_at__isnull=True).exclude(status=Experiment.DONE).order_by('-updated_at')[:20]],
        to_sign=[_ref(e) for e in mine.filter(signed_at__isnull=True).filter(Q(status=Experiment.DONE) | Q(created_at__lt=old)).order_by('created_at')[:20]],
        witness=witness[:20],
        comments=[dict(id=c.id, body=c.body[:200], at=c.created_at, author=UserSerializer(c.author).data, entry=_ref(c.experiment))
                  for c in open_comments[:20]],
        failed=[dict(id=d.id, name=d.original_name, sample=d.sample_id, sample_code=d.label, experiment=d.experiment_id, error=d.error[:200])
                for d in Dataset.objects.filter(uploaded_by=me, status=Dataset.FAILED).select_related('project', 'experiment__project', 'sample__project', 'sample__experiment__project')[:10]],
        days=days,
    ))


# --------------------------------------------------------------------------------------------- reactions of a project
def _key_results(sample):
    out = []
    for d in sample.datasets.filter(status=Dataset.PARSED):
        s = d.summary or {}
        if s.get('kind') == 'chromatogram' and s.get('main_peak'):
            out.append(dict(kind='hplc', dataset=d.id, rt=s['main_peak'].get('rt'), purity=s['main_peak'].get('area_pct'),
                            nm=s.get('channel_nm'), name=d.original_name))
        elif s.get('kind') == 'spectra' and s.get('traces'):
            out.append(dict(kind=d.technique, dataset=d.id, lambda_max=s['traces'][0].get('lambda_max'), name=d.original_name))
    return out


def reactions(request, project, qs=None):
    """The project's entries as reactions (molecules, amounts, conditions, key results); or those of `qs`."""
    qs = (qs if qs is not None else project.experiments.all()).select_related('created_by', 'project').prefetch_related(
        'samples__datasets').order_by('-created_at')
    p = request.query_params
    if p.get('from'):
        qs = qs.filter(Q(created_at__date__gte=p['from']) | Q(updated_at__date__gte=p['from']))
    if p.get('to'):
        qs = qs.filter(created_at__date__lte=p['to'])
    out = []
    for e in qs:
        out.append(dict(**_ref(e), author=UserSerializer(e.created_by).data, molecules=e.molecules, stoich=e.stoich,
                        conditions=e.conditions, smiles=e.smiles, signed_at=e.signed_at, witnessed=bool(e.witnessed_at),
                        samples=[dict(id=s.id, code=s.code, name=s.name, inchikey=s.inchikey, results=_key_results(s))
                                 for s in e.samples.all()],
                        aim=_section(e.body, ('aim', 'objective')), conclusion=_section(e.body, ('conclusion',))))
    return Response(out)


def _section(body, names):
    """The text under the first heading named like one of names (for the weekly summary)."""
    from .textutil import plain_text
    nodes = (body or {}).get('content') or []
    for i, n in enumerate(nodes):
        if n.get('type') == 'heading' and plain_text(n).strip().lower() in names:
            j = i + 1
            while j < len(nodes) and nodes[j].get('type') != 'heading':
                j += 1
            return plain_text({'type': 'doc', 'content': nodes[i + 1:j]})[:600]
    return ''


# ------------------------------------------------------------------------------------------------ compound library
class CompoundSerializer(serializers.ModelSerializer):
    created_by = UserSerializer(read_only=True)

    class Meta:
        model = Compound
        fields = ['id', 'project', 'name', 'entry', 'dataset', 'created_by', 'created_at']
        read_only_fields = ['entry', 'created_by', 'created_at']


class CompoundViewSet(mixins.ListModelMixin, mixins.DestroyModelMixin, viewsets.GenericViewSet):
    serializer_class = CompoundSerializer

    def get_queryset(self):
        qs = Compound.objects.filter(project__in=visible_projects(self.request.user)).select_related('created_by')
        if self.request.query_params.get('project'):
            qs = qs.filter(project_id=self.request.query_params['project'])
        return qs

    def create(self, request):
        """From an integrated peak of an LC file: {dataset, nm, rt, name} (LC viewer's library.make_entry)."""
        import library as lib
        ds = Dataset.objects.filter(pk=request.data.get('dataset'), project__in=visible_projects(request.user)).select_related('project', 'sample__project', 'experiment__project').first()
        if ds is None or ds.technique != Dataset.LC:
            raise ValidationError({'dataset': 'Choose a chromatogram of one of your projects.'})
        if not can_write(request.user, ds.owner_project):
            raise PermissionDenied('You can read this project but not write in it.')
        name = (request.data.get('name') or '').strip()
        if not name:
            raise ValidationError({'name': 'Name the compound.'})
        arrays, _meta = derived.load(ds)
        try:
            rt, wl, spec, mz, ions = lc.peak_for_library(arrays, float(request.data.get('nm') or 254), float(request.data.get('rt')))
        except (ReadError, TypeError, ValueError) as e:
            raise ValidationError(str(e))
        entry = lib.make_entry(name, rt, wl, spec, mz, ions, source=f'{ds.label} {ds.original_name}')
        c, _ = Compound.objects.update_or_create(project=ds.owner_project, name=name, defaults=dict(entry=entry, dataset=ds, created_by=request.user))
        audit(request.user, 'compound added to library', dataset=ds, name=name, rt=entry['rt'], lmax=entry.get('lmax'), mz=entry.get('mz'))
        return Response(CompoundSerializer(c).data, status=status.HTTP_201_CREATED)

    def perform_destroy(self, c):
        if not can_write(self.request.user, c.project):
            raise PermissionDenied('You can read this project but not write in it.')
        audit(self.request.user, 'compound removed from library', project=c.project, name=c.name)
        c.delete()


def library_of(project):
    return [c.entry for c in Compound.objects.filter(project=project)]


# ----------------------------------------------------------------------------------------------------- calibrations
class CalibrationSerializer(serializers.ModelSerializer):
    created_by = UserSerializer(read_only=True)

    class Meta:
        model = Calibration
        fields = ['id', 'project', 'name', 'kind', 'nm', 'rt', 'rt_tol', 'unit', 'standards', 'unknowns', 'through_zero',
                  'created_by', 'created_at']
        read_only_fields = ['created_by', 'created_at']

    def validate(self, d):
        """Standards and unknowns are files of the calibration's own project (a calibration cannot read others)."""
        project = d.get('project') or getattr(self.instance, 'project', None)
        ids = [x.get('dataset') for x in (d.get('standards') or []) + (d.get('unknowns') or []) if isinstance(x, dict)]
        if project is not None and ids:
            found = set(Dataset.objects.filter(pk__in=ids, project=project).values_list('pk', flat=True))
            if any(i not in found for i in ids):
                raise serializers.ValidationError({'standards': 'Use files of this project only.'})
        return d


def measure(cal, ds):
    """The value a calibration reads from a file: the area (mAU·s) of the peak at rt ± tol at nm, or the absorbance
    at nm (the first spectrum). (value, note)."""
    arrays, meta = derived.load(ds)
    if cal.kind == Calibration.LC:
        if ds.technique != Dataset.LC:
            return None, 'not a chromatogram'
        c = lc.chromatogram(arrays, cal.nm)
        near = [p for p in c['peaks'] if abs(p['rt'] - (cal.rt or 0)) <= cal.rt_tol]
        if not near:
            return None, f'no peak at {cal.rt} ± {cal.rt_tol} min'
        p = min(near, key=lambda q: abs(q['rt'] - cal.rt))
        return p['area'], f'peak at {p["rt"]:.2f} min'
    traces = [m for m in meta.get('traces', []) if not m.get('blank')]
    if not traces:
        return None, 'no spectrum'
    import spectra as sp
    m = traces[0]
    v = sp.abs_at(arrays[f'x{m["i"]}'], arrays[f'y{m["i"]}'].astype(float), cal.nm)
    return (finite_value(v), m['name']) if np.isfinite(v) else (None, f'{cal.nm} nm outside the scan')


def evaluate(cal):
    datasets = {d.id: d for d in Dataset.objects.filter(pk__in=[s.get('dataset') for s in cal.standards + cal.unknowns],
                                                        project=cal.project_id)              # its own project's files only
                .select_related('project', 'experiment__project', 'sample__project', 'sample__experiment__project')}
    pts, rows = [], []
    for s in cal.standards:
        d = datasets.get(s.get('dataset'))
        v, note = measure(cal, d) if d else (None, 'file not found')
        rows.append(dict(role='standard', dataset=s.get('dataset'), name=d.original_name if d else '', sample=d.label if d else '',
                         conc=s.get('conc'), value=v, note=note))
        if v is not None and s.get('conc') is not None:
            pts.append((float(s['conc']), float(v)))
    fit = None
    if len(pts) >= 2:
        x, y = np.array([p[0] for p in pts]), np.array([p[1] for p in pts])
        if cal.through_zero:
            slope, intercept = float(np.dot(x, y) / np.dot(x, x)), 0.0
        else:
            slope, intercept = (float(v) for v in np.polyfit(x, y, 1))
        pred = slope * x + intercept
        ss = float(np.sum((y - y.mean()) ** 2))
        fit = dict(slope=finite_value(slope), intercept=finite_value(intercept),
                   r2=finite_value(1 - float(np.sum((y - pred) ** 2)) / ss) if ss > 0 else None, n=len(pts),
                   range=[float(x.min()), float(x.max())])
    for u in cal.unknowns:
        d = datasets.get(u.get('dataset'))
        v, note = measure(cal, d) if d else (None, 'file not found')
        conc = None
        if v is not None and fit and fit['slope']:
            conc = (v - fit['intercept']) / fit['slope'] * float(u.get('dilution') or 1)
        outside = conc is not None and fit and not (fit['range'][0] <= conc / float(u.get('dilution') or 1) <= fit['range'][1])
        rows.append(dict(role='unknown', dataset=u.get('dataset'), name=d.original_name if d else '', sample=d.label if d else '',
                         sample_id=d.sample_id if d else None, dilution=u.get('dilution') or 1, value=v, conc=finite_value(conc),
                         note=note + (' · outside the standards' if outside else '')))
    return dict(fit=fit, rows=rows)


class CalibrationViewSet(mixins.ListModelMixin, mixins.RetrieveModelMixin, mixins.CreateModelMixin, mixins.UpdateModelMixin,
                         viewsets.GenericViewSet):
    serializer_class = CalibrationSerializer

    def get_queryset(self):
        qs = Calibration.objects.filter(project__in=visible_projects(self.request.user)).select_related('created_by')
        if self.request.query_params.get('project'):
            qs = qs.filter(project_id=self.request.query_params['project'])
        return qs

    def perform_create(self, serializer):
        if not can_write(self.request.user, serializer.validated_data['project']):
            raise PermissionDenied('You can read this project but not write in it.')
        c = serializer.save(created_by=self.request.user)
        audit(self.request.user, 'calibration made', project=c.project, name=c.name)

    def perform_update(self, serializer):
        if not can_write(self.request.user, serializer.instance.project):
            raise PermissionDenied('You can read this project but not write in it.')
        c = serializer.save()
        audit(self.request.user, 'calibration changed', project=c.project, name=c.name)

    @action(detail=True)
    def result(self, request, pk=None):
        return Response(evaluate(self.get_object()))


# ------------------------------------------------------------------------------------------------------- kinetics fit
@api_view(['POST'])
def fit_kinetics(request, pk):
    """{model, nm, series?, x_lo?, x_hi?}: Xpectra's fitting.fit of the value at nm against the scan times, per series."""
    import fitting
    import spectra as sp
    ds = Dataset.objects.filter(pk=pk, project__in=visible_projects(request.user)).first()
    if ds is None or ds.status != Dataset.PARSED:
        raise ValidationError('Unknown file.')
    model = request.data.get('model', 'exp1')
    if model not in fitting.TIME_MODELS:
        raise ValidationError({'model': f'One of {", ".join(fitting.TIME_MODELS)}'})
    nm = float(request.data.get('nm'))
    arrays, meta = derived.load(ds)
    series = {}
    for m in meta.get('traces', []):
        if m.get('blank') or m.get('time') is None:
            continue
        v = sp.abs_at(arrays[f'x{m["i"]}'], arrays[f'y{m["i"]}'].astype(float), nm)
        if np.isfinite(v):
            series.setdefault(m['series'] or m['name'], []).append((m['time'], v))
    want = request.data.get('series')
    out = []
    for name, pts in series.items():
        if want and name != want or len(pts) < 3:
            continue
        pts.sort()
        x, y = np.array([p[0] for p in pts]), np.array([p[1] for p in pts])
        lo, hi = request.data.get('x_lo'), request.data.get('x_hi')
        r = fitting.fit(model, x, y, x_lo=float(lo) if lo not in (None, '') else None, x_hi=float(hi) if hi not in (None, '') else None)
        if not r.ok:
            out.append(dict(series=name, error=r.error))
            continue
        xs = np.linspace(x.min(), x.max(), 200)
        out.append(dict(series=name, model=model, label=fitting.MODELS[model][0], equation=fitting.MODELS[model][1],
                        params={k: [finite_value(v), finite_value(e)] for k, (v, e) in r.params.items()},
                        derived={k: [finite_value(v), finite_value(e)] for k, (v, e) in r.derived().items()},
                        r2=finite_value(r.r2), n=r.n, summary=r.summary(),
                        curve=dict(x=[finite_value(v) for v in xs], y=[finite_value(v) for v in r.curve(xs)])))
    if not out:
        raise ValidationError('No series with three or more timed scans at that wavelength.')
    audit(request.user, 'kinetics fitted', dataset=ds, model=model, nm=nm, results=[o.get('summary', o.get('error')) for o in out])
    return Response(dict(nm=nm, results=out))


# ----------------------------------------------------------------------------------------------------- admin status
def _dir_size(path):
    total = 0
    for root, _dirs, files in os.walk(path):
        for f in files:
            try:
                total += os.path.getsize(os.path.join(root, f))
            except OSError:
                pass
    return total


def _addresses():
    """Where the notebook can be opened: its domain, this PC's local-network address (tools/lan/share.ps1) and the
    public test link (tools/lan/tunnel.ps1 writes TUNNEL_ORIGIN into .env and restarts the backend when it changes)."""
    out = []
    public = os.environ.get('PUBLIC_HOST', '').strip()
    if public:
        out.append(dict(kind='public', url=f'https://{public}', label='Fixed link (any network)'))
    tunnel = os.environ.get('TUNNEL_ORIGIN', '').strip()
    if tunnel and tunnel != f'https://{public}':
        out.append(dict(kind='tunnel', url=tunnel, label='Link for testers (any network)'))
    lan = os.environ.get('LAN_ADDRESS', '').strip()
    if lan and lan != '127.0.0.1':
        out.append(dict(kind='lan', url=f'https://{lan}', label='Same network as this PC'))
    domain = os.environ.get('DOMAIN', '').strip()
    if domain:
        out.append(dict(kind='domain', url=f'https://{domain}', label='Main address'))
    return out


@api_view(['GET'])
def status_view(request):
    from .security import logins_for_status
    if not request.user.is_staff:
        raise PermissionDenied('For lab administrators.')
    media = Path(settings.MEDIA_ROOT)
    disk = shutil.disk_usage(media if media.exists() else settings.BASE_DIR)
    db = settings.DATABASES['default']
    if db['ENGINE'].endswith('sqlite3'):
        db_size = os.path.getsize(db['NAME']) if os.path.exists(db['NAME']) else 0
    else:
        with connection.cursor() as cur:
            cur.execute('SELECT pg_database_size(current_database())')
            db_size = cur.fetchone()[0]
    backups = None
    bdir = Path(os.environ.get('BACKUP_DIR', settings.BASE_DIR.parent / 'backups'))
    if bdir.is_dir():
        days = sorted((d for d in bdir.iterdir() if d.is_dir()), reverse=True)
        if days:
            backups = dict(last=days[0].name, size=_dir_size(days[0]), count=len(days),
                           age_days=(datetime.date.today() - datetime.date.fromisoformat(days[0].name)).days if days[0].name[:4].isdigit() else None)
    return Response(dict(
        disk=dict(total=disk.total, free=disk.free, media=_dir_size(media) if media.exists() else 0),
        database=dict(engine=db['ENGINE'].rsplit('.', 1)[-1], size=db_size),
        backups=backups, storage='S3' if os.environ.get('S3_BUCKET') else 'disk', addresses=_addresses(),
        logins=logins_for_status(),
        counts=dict(projects=visible_projects(request.user).count(), entries=Experiment.objects.count(),
                    datasets=Dataset.objects.count(), events=AuditEvent.objects.count(),
                    users=request.user.__class__.objects.filter(is_active=True).count()),
        failed=[dict(id=d.id, name=d.original_name, sample=d.sample_id, sample_code=d.label, experiment=d.experiment_id, error=d.error[:200], at=d.uploaded_at)
                for d in Dataset.objects.filter(status=Dataset.FAILED).select_related('project', 'experiment__project', 'sample__project', 'sample__experiment__project').order_by('-uploaded_at')[:30]],
        reading=Dataset.objects.filter(status=Dataset.READING).count(),
    ))
