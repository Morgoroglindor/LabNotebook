"""References by DOI, screening tables, and finding similar spectra.

    GET  /references/?project=          the project's references, with the entries citing them
    POST /references/  {project, doi}   looks the DOI up at doi.org (title, authors, journal ...) and keeps it
    GET  /references/export/?project=&as=bib|ris    for Zotero, Mendeley, EndNote
    /screens/                           screening tables (CRUD); POST /screens/<id>/run/ {row, col} makes the entry
    GET  /datasets/<id>/similar/        spectra in the visible projects most like this one (UV-vis, PDA, fluorescence)
"""
import json
import re
import urllib.error
import urllib.request

import numpy as np
from django.db import transaction
from rest_framework import serializers, viewsets
from rest_framework.decorators import action, api_view
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError
from rest_framework.response import Response

from .models import Dataset, Experiment, Reference, Screen, audit
from .permissions import can_write, visible_projects
from .serializers import UserSerializer

DOI = re.compile(r'(10\.\d{4,9}/\S+)', re.I)


# ------------------------------------------------------------------------------------------------------ references
def clean_doi(text):
    m = DOI.search(str(text or '').strip())
    if not m:
        raise ValidationError({'doi': 'That does not look like a DOI (10.xxxx/...).'})
    return m.group(1).rstrip('.,;)').lower()


def lookup(doi):
    """The details of a DOI as CSL JSON, from doi.org (which asks Crossref, DataCite ...)."""
    req = urllib.request.Request(f'https://doi.org/{doi}', headers={
        'Accept': 'application/vnd.citationstyles.csl+json', 'User-Agent': 'LabNotebook/1.0 (electronic lab notebook)'})
    try:
        with urllib.request.urlopen(req, timeout=15) as r:
            return json.loads(r.read().decode('utf-8'))
    except urllib.error.HTTPError as e:
        raise ValidationError({'doi': 'No such DOI.' if e.code == 404 else f'doi.org answered {e.code}.'})
    except (urllib.error.URLError, TimeoutError, ValueError):
        raise ValidationError({'doi': 'Could not reach doi.org (is the internet connection up?).'})


def _year(c):
    for k in ('published-print', 'issued', 'published-online', 'published'):
        parts = (c.get(k) or {}).get('date-parts') or []
        if parts and parts[0] and parts[0][0]:
            return str(parts[0][0])
    return ''


def _initials(given):
    return ' '.join(p[0] + '.' for p in re.split(r'[\s.]+', given or '') if p)


def authors(c, style='acs'):
    out = []
    for a in c.get('author') or []:
        if a.get('family'):
            out.append(f"{a['family']}, {_initials(a.get('given'))}".strip(', ') if style == 'acs' else
                       f"{a['family']}, {a.get('given', '')}".strip(', '))
        elif a.get('literal'):
            out.append(a['literal'])
    return out


def formatted(c, doi):
    """ACS style: Smith, J. A.; Lee, K. Title. J. Am. Chem. Soc. 2021, 143 (2), 100–110. https://doi.org/..."""
    names = authors(c)
    if len(names) > 10:
        names = names[:10] + ['et al.']
    title = (c.get('title') or '').strip().rstrip('.')
    journal = c.get('container-title-short') or c.get('container-title') or c.get('publisher') or ''
    if isinstance(journal, list):
        journal = journal[0] if journal else ''
    vol = c.get('volume') or ''
    issue = f" ({c['issue']})" if c.get('issue') else ''
    pages = (c.get('page') or c.get('article-number') or '').replace('-', '–')
    where = ', '.join(x for x in (f'{journal} {_year(c)}'.strip(), f'{vol}{issue}'.strip(), pages) if x)
    who = '; '.join(names)
    return ' '.join(x for x in (who + ('' if not who or who.endswith('.') else '.'), title + '.' if title else '', where + '.' if where else '',
                                f'https://doi.org/{doi}') if x)


def short(c):
    """(Smith 2021), (Smith and Lee 2021), (Smith et al. 2021): the citation as shown in the text."""
    fam = [a.get('family') or a.get('literal') or '' for a in c.get('author') or []]
    who = fam[0] if len(fam) == 1 else f'{fam[0]} and {fam[1]}' if len(fam) == 2 else f'{fam[0]} et al.' if fam else (c.get('title') or '')[:30]
    return f'{who} {_year(c)}'.strip()


def bibtex(r):
    c = r.csl
    key = re.sub(r'\W', '', ((c.get('author') or [{}])[0].get('family') or 'ref')) + _year(c)
    journal = c.get('container-title') or ''
    if isinstance(journal, list):
        journal = journal[0] if journal else ''
    fields = dict(title=c.get('title'), author=' and '.join(authors(c, 'full')), journal=journal, year=_year(c),
                  volume=c.get('volume'), number=c.get('issue'), pages=(c.get('page') or '').replace('-', '--'), doi=r.doi)
    kind = 'article' if c.get('type') in ('journal-article', 'article-journal') else 'misc'
    body = ',\n'.join(f'  {k} = {{{v}}}' for k, v in fields.items() if v)
    return f'@{kind}{{{key},\n{body}\n}}'


def ris(r):
    c = r.csl
    journal = c.get('container-title') or ''
    if isinstance(journal, list):
        journal = journal[0] if journal else ''
    lines = ['TY  - JOUR' if c.get('type') in ('journal-article', 'article-journal') else 'TY  - GEN']
    lines += [f'AU  - {a}' for a in authors(c, 'full')]
    for tag, v in (('TI', c.get('title')), ('JO', journal), ('PY', _year(c)), ('VL', c.get('volume')), ('IS', c.get('issue')),
                   ('SP', c.get('page')), ('DO', r.doi)):
        if v:
            lines.append(f'{tag}  - {v}')
    return '\n'.join(lines + ['ER  - '])


class ReferenceSerializer(serializers.ModelSerializer):
    added_by = UserSerializer(read_only=True)
    text = serializers.SerializerMethodField()
    short = serializers.SerializerMethodField()
    cited_in = serializers.SerializerMethodField()

    class Meta:
        model = Reference
        fields = ['id', 'project', 'doi', 'csl', 'text', 'short', 'cited_in', 'added_by', 'added_at']
        read_only_fields = ['csl']

    def get_text(self, r):
        return formatted(r.csl, r.doi)

    def get_short(self, r):
        return short(r.csl)

    def get_cited_in(self, r):
        return [dict(id=e.id, code=e.code, title=e.title) for e in
                Experiment.objects.filter(project=r.project_id, text__icontains=r.doi).select_related('project').order_by('number')]


class ReferenceViewSet(viewsets.ModelViewSet):
    serializer_class = ReferenceSerializer
    http_method_names = ['get', 'post', 'delete']

    def get_queryset(self):
        qs = Reference.objects.filter(project__in=visible_projects(self.request.user)).select_related('added_by')
        if self.request.query_params.get('project'):
            qs = qs.filter(project_id=self.request.query_params['project'])
        return qs

    def create(self, request, *args, **kwargs):
        project = visible_projects(request.user).filter(pk=request.data.get('project')).first()
        if project is None:
            raise ValidationError({'project': 'No such project.'})
        if not can_write(request.user, project):
            raise PermissionDenied('You can read this project but not write in it.')
        doi = clean_doi(request.data.get('doi'))
        r = Reference.objects.filter(project=project, doi=doi).first()
        if r is None:
            r = Reference.objects.create(project=project, doi=doi, csl=lookup(doi), added_by=request.user)
            audit(request.user, 'reference added', project=project, doi=doi)
        return Response(ReferenceSerializer(r).data, status=201)

    def destroy(self, request, *args, **kwargs):
        r = self.get_object()
        if not can_write(request.user, r.project):
            raise PermissionDenied('You can read this project but not write in it.')
        if ReferenceSerializer(r).data['cited_in']:
            raise ValidationError({'detail': 'Still cited in an entry: take the citation out of the text first.'})
        audit(request.user, 'reference removed', project=r.project, doi=r.doi)
        r.delete()
        return Response(status=204)

    @action(detail=False)
    def export(self, request):
        fmt = request.query_params.get('as', 'bib')          # (not ?format=, which DRF reads itself)
        refs = self.get_queryset()
        from django.http import HttpResponse
        text = '\n\n'.join(bibtex(r) if fmt == 'bib' else ris(r) for r in refs) + '\n'
        resp = HttpResponse(text, content_type='application/x-bibtex' if fmt == 'bib' else 'application/x-research-info-systems')
        resp['Content-Disposition'] = f'attachment; filename="references.{"bib" if fmt == "bib" else "ris"}"'
        return resp


# -------------------------------------------------------------------------------------------------- screening tables
CONDITION_FACTORS = ('temperature', 'time', 'solvent', 'atmosphere', 'scale')


class ScreenSerializer(serializers.ModelSerializer):
    created_by = UserSerializer(read_only=True)

    class Meta:
        model = Screen
        fields = ['id', 'project', 'name', 'rows', 'cols', 'metric', 'base', 'entries', 'notes', 'created_by', 'created_at', 'updated_at']

    def validate(self, d):
        for k in ('rows', 'cols'):
            if k in d:
                v = d[k] or {}
                if not isinstance(v, dict) or not str(v.get('factor') or '').strip():
                    raise ValidationError({k: 'Name the factor (e.g. catalyst, solvent, temperature).'})
                d[k] = dict(factor=str(v['factor']).strip()[:60], levels=[str(x).strip()[:60] for x in v.get('levels') or [] if str(x).strip()][:30])
        if 'metric' in d and d['metric'] not in ('yield', 'purity'):
            raise ValidationError({'metric': 'yield or purity'})
        if 'entries' in d:
            d['entries'] = [dict(experiment=int(x['experiment']), row=str(x.get('row', ''))[:60], col=str(x.get('col', ''))[:60])
                            for x in d['entries'] or []]
        return d


class ScreenViewSet(viewsets.ModelViewSet):
    serializer_class = ScreenSerializer

    def get_queryset(self):
        qs = Screen.objects.filter(project__in=visible_projects(self.request.user)).select_related('created_by')
        if self.request.query_params.get('project'):
            qs = qs.filter(project_id=self.request.query_params['project'])
        return qs

    def _check(self, project):
        if not can_write(self.request.user, project):
            raise PermissionDenied('You can read this project but not write in it.')

    def _check_base(self, serializer, project):
        base = serializer.validated_data.get('base')
        if base is not None and base.project_id != project.id:
            raise ValidationError({'base': 'The base entry must be in the same project.'})
        ids = {x['experiment'] for x in serializer.validated_data.get('entries') or []}
        if ids and Experiment.objects.filter(pk__in=ids, project=project).count() != len(ids):
            raise ValidationError({'entries': 'Every entry of the screen must be in its project.'})

    def perform_create(self, serializer):
        project = serializer.validated_data['project']
        if not visible_projects(self.request.user).filter(pk=project.pk).exists():
            raise ValidationError({'project': 'No such project.'})
        self._check(project)
        self._check_base(serializer, project)
        s = serializer.save(created_by=self.request.user)
        audit(self.request.user, 'screen created', project=project, name=s.name)

    def perform_update(self, serializer):
        self._check(serializer.instance.project)
        serializer.validated_data.pop('project', None)
        self._check_base(serializer, serializer.instance.project)
        serializer.save()

    def perform_destroy(self, instance):
        self._check(instance.project)
        audit(self.request.user, 'screen deleted', project=instance.project, name=instance.name)
        instance.delete()

    @action(detail=True, methods=['post'])
    def run(self, request, pk=None):
        """A new entry for one cell: a repeat of the screen's base entry, with the cell's conditions filled in."""
        s = self.get_object()
        self._check(s.project)
        if s.base_id is None:
            raise ValidationError({'base': 'Choose the entry the runs repeat (the first run of the screen).'})
        row, col = str(request.data.get('row', '')), str(request.data.get('col', ''))
        with transaction.atomic():
            base = Experiment.objects.get(pk=s.base_id)
            title = f'{base.title} · {s.rows.get("factor")}: {row} · {s.cols.get("factor")}: {col}'
            new = _repeat_with_title(request, base, title)
            cond = {k: v for k, v in (base.conditions or {}).items() if k not in ('outcome', 'outcome_reason')}   # not run yet
            for factor, level in ((s.rows.get('factor'), row), (s.cols.get('factor'), col)):
                key = str(factor or '').lower()
                if key in CONDITION_FACTORS:
                    cond[key] = level
                else:
                    cond.setdefault('notes', '')
                    cond['notes'] = '; '.join(x for x in (cond.get('notes'), f'{factor}: {level}') if x)
            new.conditions = cond
            new.save(update_fields=['conditions'])
            s.entries = [*s.entries, dict(experiment=new.id, row=row, col=col)]
            s.save(update_fields=['entries', 'updated_at'])
        return Response(dict(screen=ScreenSerializer(s).data, experiment=dict(id=new.id, code=new.code)), status=201)


def _repeat_with_title(request, base, title):
    from .views_more import repeat

    class _Req:                                       # repeat() reads the title from request.data
        def __init__(self, r):
            self.user, self.data = r.user, {'title': title}
    return repeat(_Req(request), base)


# --------------------------------------------------------------------------------------------------- similar spectra
GRID_STEP = 1.0


def _spectra_of(d):
    """(label, kind, x, y) of a data file's absorption / emission spectra: UV-vis and fluorescence files, and the
    PDA spectrum an HPLC file keeps for its main peak."""
    kind = 'fl' if d.technique == 'fluorescence' else 'abs'
    out = []
    for p in (d.preview or {}).get('plots') or []:
        if 'wavelength' not in (p.get('xlabel') or '').lower() or not p.get('traces'):
            continue
        t = p['traces'][0]
        x = np.array([v if v is not None else np.nan for v in t['x']], float)
        y = np.array([v if v is not None else np.nan for v in t['y']], float)
        ok = np.isfinite(x) & np.isfinite(y)
        if ok.sum() >= 10:
            label = p.get('title') or t.get('name') or ''
            out.append((label, kind, x[ok], y[ok]))
            break                                      # the first spectrum of the file
    return out


def _on_grid(x, y, lo, hi):
    order = np.argsort(x)
    grid = np.arange(lo, hi + GRID_STEP / 2, GRID_STEP)
    return np.interp(grid, x[order], y[order])


def similarity(a, b, min_overlap=0.6):
    """Pearson correlation of two spectra on their common wavelengths (1 nm grid), or None when they share too little
    of their range. 1 = the same shape (whatever the concentration), 0 = unrelated."""
    (xa, ya), (xb, yb) = a, b
    lo, hi = max(xa.min(), xb.min()), min(xa.max(), xb.max())
    if hi - lo < 20 or (hi - lo) < min_overlap * min(xa.max() - xa.min(), xb.max() - xb.min()):
        return None
    ga, gb = _on_grid(xa, ya, lo, hi), _on_grid(xb, yb, lo, hi)
    if ga.std() == 0 or gb.std() == 0:
        return None
    return float(np.corrcoef(ga, gb)[0, 1])


@api_view(['GET'])
def similar(request, pk):
    projects = visible_projects(request.user)
    d = Dataset.objects.filter(pk=pk, project__in=projects).select_related('sample').first()
    if d is None:
        raise NotFound()
    mine = _spectra_of(d)
    if not mine:
        return Response(dict(spectrum=None, matches=[], note='This file has no spectrum to compare.'))
    _, kind, x, y = mine[0]
    lo = float(request.query_params.get('from') or 0) or None
    if lo:
        keep = x >= lo
        x, y = x[keep], y[keep]
    out = []
    others = Dataset.objects.filter(project__in=projects, status=Dataset.PARSED).exclude(pk=d.pk).select_related(
        'project', 'experiment__project', 'sample__project', 'sample__experiment__project')
    # the newest 3000 files: enough for a lab, and the search stays quick
    for o in others.order_by('-uploaded_at').only('id', 'technique', 'preview', 'original_name', 'sample', 'experiment', 'project', 'summary')[:3000]:
        for label, k, ox, oy in _spectra_of(o):
            if k != kind:
                continue
            score = similarity((x, y), (ox, oy))
            if score is not None and score >= 0.8:
                lmax = float(ox[np.argmax(oy)])
                out.append(dict(dataset=o.id, name=o.original_name, sample=o.sample_id, sample_code=o.label, experiment=o.experiment_id,
                                sample_name=o.sample.name, technique=o.technique, score=round(score, 4), lambda_max=round(lmax, 1),
                                label=label, x=ox[::max(1, len(ox) // 200)].round(2).tolist(), y=oy[::max(1, len(oy) // 200)].round(5).tolist()))
    out.sort(key=lambda m: -m['score'])
    return Response(dict(spectrum=dict(x=x[::max(1, len(x) // 200)].round(2).tolist(), y=y[::max(1, len(y) // 200)].round(5).tolist(),
                                       lambda_max=round(float(x[np.argmax(y)]), 1)),
                         matches=out[:12], compared=others.count()))
