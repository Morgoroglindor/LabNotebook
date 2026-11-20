import hashlib
import logging
import os
import shutil
import tempfile
from datetime import timedelta

from django.conf import settings
from django.contrib.auth import authenticate, get_user_model, login, logout
from django.core.files import File
from django.db import transaction
from django.db.models import Count, Q
from django.http import FileResponse
from django.middleware.csrf import get_token
from django.utils import timezone
from rest_framework import mixins, status, viewsets
from rest_framework.decorators import action, api_view, permission_classes
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

from . import derived, instruments
from .instruments import lc, spectra
from .models import Dataset, Experiment, ExperimentVersion, Membership, Project, Sample
from .permissions import ProjectRole, can_write, visible_projects
from .serializers import (DatasetListSerializer, DatasetSerializer, ExperimentListSerializer, ExperimentSerializer,
                          ExperimentVersionSerializer, MembershipSerializer, ProjectSerializer, SampleSerializer,
                          UserSerializer)

log = logging.getLogger('notebook')
User = get_user_model()

# Saves by the same person within this time fold into one version, so typing does not make hundreds of versions.
VERSION_WINDOW = timedelta(minutes=10)


# ------------------------------------------------------------------------------------------------------------ login
@api_view(['GET'])
@permission_classes([AllowAny])
def me(request):
    """Who is logged in (or null); also sets the CSRF cookie the browser app sends back on every change."""
    get_token(request)
    return Response({'user': UserSerializer(request.user).data if request.user.is_authenticated else None})


@api_view(['POST'])
@permission_classes([AllowAny])
def login_view(request):
    user = authenticate(request, username=request.data.get('username', ''), password=request.data.get('password', ''))
    if user is None:
        return Response({'detail': 'Wrong user name or password.'}, status=status.HTTP_400_BAD_REQUEST)
    login(request, user)
    return Response({'user': UserSerializer(user).data})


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
        return visible_projects(self.request.user).annotate(
            experiment_count=Count('experiments', distinct=True), sample_count=Count('samples', distinct=True))

    def perform_create(self, serializer):
        p = serializer.save(created_by=self.request.user)
        Membership.objects.create(project=p, user=self.request.user, role=Membership.OWNER)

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
            project.memberships.filter(pk=request.data.get('id')).exclude(user=request.user).delete()
            return Response(status=status.HTTP_204_NO_CONTENT)
        try:
            user = User.objects.get(username=request.data.get('username', ''))
        except User.DoesNotExist:
            raise ValidationError({'username': 'No such user. A lab administrator creates accounts.'})
        role = request.data.get('role', Membership.MEMBER)
        if role not in dict(Membership.ROLES):
            raise ValidationError({'role': 'owner, member or viewer'})
        m, _ = Membership.objects.update_or_create(project=project, user=user, defaults={'role': role})
        return Response(MembershipSerializer(m).data, status=status.HTTP_201_CREATED)


# ------------------------------------------------------------------------------------------------------ experiments
class ExperimentViewSet(mixins.ListModelMixin, mixins.RetrieveModelMixin, mixins.CreateModelMixin,
                        mixins.UpdateModelMixin, viewsets.GenericViewSet):
    """No delete: an experiment that went nowhere is marked done with a note, as in a paper notebook."""
    permission_classes = [ProjectRole]

    def get_serializer_class(self):
        return ExperimentListSerializer if self.action == 'list' else ExperimentSerializer

    def get_queryset(self):
        qs = Experiment.objects.filter(project__in=visible_projects(self.request.user)).select_related(
            'project', 'created_by')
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
        title = (request.data.get('title') or '').strip()
        if not title:
            raise ValidationError({'title': 'Give the experiment a title.'})
        exp = Experiment.create_next(project, title=title, created_by=request.user,
                                     body=request.data.get('body') or {}, status=Experiment.DRAFT)
        return Response(ExperimentSerializer(exp, context={'request': request}).data, status=status.HTTP_201_CREATED)

    def update(self, request, *args, **kwargs):
        exp = self.get_object()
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
            exp = ser.save()
            last = exp.versions.first()
            if last and last.saved_by_id == request.user.id and timezone.now() - last.saved_at < VERSION_WINDOW:
                ExperimentVersion.objects.filter(pk=last.pk).update(title=exp.title, status=exp.status, body=exp.body,
                                                                    drawing=exp.drawing, smiles=exp.smiles, stoich=exp.stoich)
            else:
                exp.snapshot(request.user)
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
        return Response([{'version': v.version, 'title': v.title, 'saved_at': v.saved_at,
                          'saved_by': UserSerializer(v.saved_by).data if v.saved_by else None}
                         for v in exp.versions.select_related('saved_by')])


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
        s.dataset_count = 0
        return Response(self.get_serializer(s).data, status=status.HTTP_201_CREATED)

    def perform_update(self, serializer):
        serializer.validated_data.pop('project', None)
        serializer.validated_data.pop('experiment', None)        # the code depends on these: they stay
        serializer.save()


# --------------------------------------------------------------------------------------------------------- datasets
class DatasetViewSet(mixins.ListModelMixin, mixins.RetrieveModelMixin, mixins.UpdateModelMixin, viewsets.GenericViewSet):
    """Upload an instrument file to a sample (POST multipart: sample, file, hint), see what the reader found, download
    the raw file. Files are never deleted through the notebook."""
    permission_classes = [ProjectRole]

    def get_serializer_class(self):
        return DatasetListSerializer if self.action == 'list' else DatasetSerializer

    def get_queryset(self):
        qs = Dataset.objects.filter(sample__project__in=visible_projects(self.request.user)).select_related(
            'sample__project', 'sample__experiment__project', 'uploaded_by')
        p = self.request.query_params
        if p.get('sample'):
            qs = qs.filter(sample_id=p['sample'])
        if p.get('experiment'):
            qs = qs.filter(sample__experiment_id=p['experiment'])
        if p.get('technique'):
            qs = qs.filter(technique=p['technique'])
        return qs

    def update(self, request, *args, **kwargs):
        ds = self.get_object()                                   # only the notes can change
        ds.notes = request.data.get('notes', ds.notes)
        ds.save(update_fields=['notes'])
        return Response(DatasetSerializer(ds).data)

    def create(self, request, *args, **kwargs):
        try:
            sample = Sample.objects.select_related('project').get(pk=request.data.get('sample'),
                                                                  project__in=visible_projects(request.user))
        except (Sample.DoesNotExist, ValueError, TypeError):
            raise ValidationError({'sample': 'Unknown sample, or not in one of your projects.'})
        require_write(request.user, sample.project)
        up = request.FILES.get('file')
        if not up:
            raise ValidationError({'file': 'Choose a file.'})
        if up.size > settings.MAX_UPLOAD_MB * 1024 * 1024:
            raise ValidationError({'file': f'Larger than {settings.MAX_UPLOAD_MB} MB.'})
        name = os.path.basename(up.name)
        hint = request.data.get('hint', 'auto')
        tmp = tempfile.mkdtemp(prefix='upload_')
        try:
            path = os.path.join(tmp, name)                           # the readers look at the file name too
            h = hashlib.sha256()
            with open(path, 'wb') as out:
                for chunk in up.chunks():
                    h.update(chunk)
                    out.write(chunk)
            ds = Dataset(sample=sample, original_name=name, size=up.size, sha256=h.hexdigest(), uploaded_by=request.user)
            result = _read_into(ds, path, hint)
            with open(path, 'rb') as f:
                ds.file.save(name, File(f), save=False)
            ds.save()
            _save_derived(ds, result)
        finally:
            shutil.rmtree(tmp, ignore_errors=True)
        return Response(DatasetSerializer(ds).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=['post'])
    def reparse(self, request, pk=None):
        """Read the stored file again (after a reader was improved), optionally with another hint."""
        ds = self.get_object()
        require_write(request.user, ds.sample.project)
        tmp = tempfile.mkdtemp(prefix='reparse_')
        try:
            path = os.path.join(tmp, ds.original_name)
            with ds.file.open('rb') as src, open(path, 'wb') as out:
                shutil.copyfileobj(src, out)
            result = _read_into(ds, path, request.data.get('hint', 'auto'))
            ds.save()
            _save_derived(ds, result)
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
        chrom = lc.chromatogram(arrays, nm, _float(request.query_params.get('bw')) or lc.BAND_NM)
        at = chrom['main_peak']['rt'] if chrom['main_peak'] else float(arrays['t'][len(arrays['t']) // 2])
        wl = arrays['wl']
        return Response(dict(
            meta=meta, chromatogram=chrom, spectrum=lc.spectrum_at(arrays, at), tic=lc.tic(arrays), ms=lc.ms_at(arrays, at),
            wavelengths=[float(wl.min()), float(wl.max())] if len(wl) >= lc.MIN_PDA_WAVELENGTHS else None,
            channels=[float(v) for v in wl] if 0 < len(wl) < lc.MIN_PDA_WAVELENGTHS else None,
            time_range=[float(arrays['t'][0]), float(arrays['t'][-1])]))

    @action(detail=True, url_path='lc/chromatogram')
    def lc_chromatogram(self, request, pk=None):
        arrays, _meta = self._data('lc')
        p = request.query_params
        return Response(lc.chromatogram(arrays, _float(p.get('nm')), _float(p.get('bw')) or lc.BAND_NM))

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

    @action(detail=True, url_path='spectra')
    def spectra_view(self, request, pk=None):
        arrays, meta = self._data('spectra')
        return Response(spectra.all_data(arrays, meta))

    @action(detail=True)
    def download(self, request, pk=None):
        ds = self.get_object()
        return FileResponse(ds.file.open('rb'), as_attachment=True, filename=ds.original_name)


def _read_into(ds, path, hint):
    """Read the file into the dataset's fields; returns the reader's result (None when it could not be read)."""
    try:
        r = instruments.read_file(path, ds.original_name, hint)
    except instruments.ReadError as e:
        ds.status, ds.error, ds.summary, ds.preview, ds.reader = Dataset.FAILED, str(e)[:2000], {}, {}, ''
        return None
    except Exception as e:                                       # never lose an upload to a reader bug
        log.exception('reading %s', ds.original_name)
        ds.status, ds.error, ds.summary, ds.preview, ds.reader = Dataset.FAILED, f'{type(e).__name__}: {e}', {}, {}, ''
        return None
    ds.status, ds.error = Dataset.PARSED, ''
    ds.technique, ds.reader, ds.summary, ds.preview = r.technique, r.reader, r.summary, r.preview
    return r


def _save_derived(ds, result):
    if result is None:
        return
    try:
        derived.save(ds, result)
    except Exception:                                            # the viewers rebuild it on demand
        log.exception('saving the data of %s', ds.original_name)


def _float(v):
    try:
        return float(v) if v not in (None, '') else None
    except (TypeError, ValueError):
        return None
