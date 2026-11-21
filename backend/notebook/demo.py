"""A demo project for new people: one finished synthesis (Fischer esterification of benzoic acid) with its Kekulex
drawing, stoichiometry, conditions, a sample with an HPLC-PDA run and a UV-vis spectrum, and a planned repeat, so a
tester sees a filled notebook before typing anything. The instrument files are made up here (a LabSolutions ASCII
export with a PDA matrix, an Xpectra-readable CSV), never real lab data. Code DEMO, DEMO2, ...; owned by the person."""
import datetime
import json
import os
import types

import numpy as np
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import transaction
from django.utils import timezone

from .models import Experiment, Membership, Project, Sample, audit
from .textutil import plain_text, update_links

HERE = os.path.dirname(os.path.abspath(__file__))
ACID = dict(smiles='O=C(O)c1ccccc1', inchikey='WPYMKLBDIGXBTP-UHFFFAOYSA-N', formula='C7H6O2', mw=122.123, role='reactant')
ESTER = dict(smiles='COC(=O)c1ccccc1', inchikey='QPJVMBTYPHYUOC-UHFFFAOYSA-N', formula='C8H8O2', mw=136.15, role='product')


def _p(*parts):
    content = []
    for x in parts:
        if isinstance(x, str):
            content.append({'type': 'text', 'text': x})
        else:
            content.append(x)
    return {'type': 'paragraph', 'content': content} if content else {'type': 'paragraph'}


def _h(text):
    return {'type': 'heading', 'attrs': {'level': 2}, 'content': [{'type': 'text', 'text': text}]}


def _sub(t):
    return {'type': 'text', 'text': t, 'marks': [{'type': 'subscript'}]}


def _steps(*items):
    return {'type': 'orderedList', 'content': [{'type': 'listItem', 'content': [_p(i)]} for i in items]}


def _gauss(x, mu, sd):
    return np.exp(-0.5 * ((x - mu) / sd) ** 2)


def hplc_file(sample_name):
    """A LabSolutions ASCII export with a PDA 3D section: benzoic acid at 4.2 min, an impurity at 6.1 min and methyl
    benzoate at 9.6 min, each with its own UV spectrum (intensities in uAU, as LabSolutions writes PDA data)."""
    rng = np.random.default_rng(7)
    t = np.round(np.arange(0, 15.0001, 0.02), 3)
    wl = np.arange(200, 401, 2)
    def spectrum(main, side, ratio):
        return _gauss(wl, main, 9) + ratio * _gauss(wl, side, 8) + 0.15 * _gauss(wl, 205, 6)
    peaks = [(4.2, 0.07, 60, spectrum(228, 273, 0.11)), (6.1, 0.06, 12, spectrum(250, 300, 0.4)),
             (9.6, 0.09, 620, spectrum(229, 272, 0.09))]
    m = np.zeros((len(t), len(wl)))
    for rt, sd, height, spec in peaks:
        m += np.outer(height * _gauss(t, rt, sd), spec)
    m += 0.4 * rng.standard_normal(m.shape) + 0.6 * _gauss(t, 1.1, 0.05)[:, None]      # noise and the void
    rows = ['\t'.join([f'{t[i]:.3f}'] + [f'{v * 1000:.0f}' for v in m[i]]) for i in range(len(t))]
    lines = ['[Header]', 'Application Name\tLabSolutions', 'Version\t5.97', 'Data File Name\tdemo.lcd', '',
             '[Sample Information]', f'Sample Name\t{sample_name}', 'Injection Volume\t10', '',
             '[PDA 3D]', 'Intensity Units\tmAU', 'Intensity Multiplier\t1', f'# of Time Axis Points\t{len(t)}',
             f'# of Wavelength Axis Points\t{len(wl)}',
             '\t'.join(['R.Time (min)'] + [str(w) for w in wl])] + rows
    return ('\r\n'.join(lines) + '\r\n').encode('cp1252')


def uv_file():
    wl = np.arange(200, 401)
    a = 0.86 * _gauss(wl, 229, 10) + 0.075 * _gauss(wl, 272, 9) + 0.3 * _gauss(wl, 201, 5) + 0.01
    return ('Wavelength (nm),Abs\n' + '\n'.join(f'{w}.0,{v:.5f}' for w, v in zip(wl, a)) + '\n').encode()


def _code():
    n = 1
    while Project.objects.filter(code='DEMO' if n == 1 else f'DEMO{n}').exists():
        n += 1
    return 'DEMO' if n == 1 else f'DEMO{n}'


def make_demo_project(user):
    """Make a demo project owned by `user`; returns it."""
    from .views import store_upload                        # (views imports this module's neighbours)
    with open(os.path.join(HERE, 'demo', 'esterification.sed.json'), encoding='utf-8') as f:
        drawing = json.load(f)
    request = types.SimpleNamespace(user=user)
    with transaction.atomic():
        project = Project.objects.create(code=_code(), name='Demo: methyl benzoate', created_by=user,
                                         description='An example to look around in: change anything, it is yours.')
        Membership.objects.create(project=project, user=user, role=Membership.OWNER)
        audit(user, 'demo project created', project=project, code=project.code)

        conditions = dict(temperature='65 °C (reflux)', time='3 h', solvent='MeOH', atmosphere='air', scale='10 mmol',
                          notes='H2SO4 (cat., 0.3 mL)')
        exp = Experiment.create_next(project, title='Fischer esterification of benzoic acid', created_by=user,
                                     status=Experiment.DONE, drawing=drawing, molecules=[ACID, ESTER],
                                     smiles='O=C(O)c1ccccc1.COC(=O)c1ccccc1',
                                     inchikeys=f'{ACID["inchikey"]} {ESTER["inchikey"]}', conditions=conditions,
                                     stoich={ACID['inchikey']: {'mass': 1.221, 'limiting': True},
                                             ESTER['inchikey']: {'measured': 1.09, 'purity': 97}})
        audit(user, 'entry created', experiment=exp, version=exp.version, title=exp.title)
        sample = Sample.create_next(project, exp, created_by=user, name='Methyl benzoate, after work-up',
                                    smiles=ESTER['smiles'], inchikey=ESTER['inchikey'], location='Fridge 1, shelf B',
                                    amount='1.09 g', appearance='Colourless oil')
        audit(user, 'sample created', sample=sample, code=sample.code, name=sample.name)
        hplc = store_upload(request, sample, SimpleUploadedFile(f'{sample.code}_hplc.txt', hplc_file(sample.code)), 'lc', via='demo')
        uv = store_upload(request, sample, SimpleUploadedFile(f'{sample.code}_uv_MeCN.csv', uv_file()), 'spectrum', via='demo')

        started = timezone.localtime() - datetime.timedelta(hours=4)
        exp.body = {'type': 'doc', 'content': [
            _h('Aim'),
            _p('Make methyl benzoate from benzoic acid (Fischer esterification) as a reference compound for the HPLC method.'),
            _h('Materials and methods'),
            _p('Benzoic acid (1.221 g, 10.0 mmol), methanol (20 mL), conc. H', _sub('2'), 'SO', _sub('4'), ' (0.3 mL). '
               'HPLC: C18, 4.6 × 150 mm, water/MeCN 0.1 % HCOOH, 1 mL/min, PDA 200–400 nm.'),
            _h('Procedure and observations'),
            _steps('Dissolved benzoic acid in methanol, added H2SO4 dropwise.',
                   'Heated to reflux for 3 h (TLC hexane/EtOAc 4:1: acid Rf 0.1, ester Rf 0.6).',
                   'Evaporated most of the methanol, took up in EtOAc, washed with sat. NaHCO3 and brine, dried (MgSO4).',
                   'Evaporated: colourless oil, 1.09 g.'),
            {'type': 'timer', 'attrs': {'label': 'Reflux', 'minutes': 180, 'startedAt': started.isoformat(),
                                        'doneAt': (started + datetime.timedelta(hours=3)).isoformat(), 'by': user.get_full_name() or user.username}},
            _h('Results'),
            _p(f'Yield 1.09 g (80 %; 78 % corrected for purity). HPLC (254 nm): methyl benzoate at 9.6 min, about 97 % area; some benzoic acid left at '
               f'4.2 min. λmax 229 nm (MeCN). Sample {sample.code}.'),
            {'type': 'datasetEmbed', 'attrs': {'id': hplc.id, 'name': hplc.original_name}},
            _h('Conclusion'),
            _p('Clean enough as an HPLC reference. Next time: longer reflux or more acid to use up the benzoic acid (see the repeat).'),
        ]}
        exp.text = plain_text(exp.body)
        exp.save()
        exp.snapshot(user, changes=["body"])
        update_links(exp)

        rep = Experiment.create_next(project, title='Repeat at 5 g scale, 5 h reflux', created_by=user, status=Experiment.DRAFT,
                                     drawing=drawing, molecules=[ACID, ESTER], repeat_of=exp,
                                     smiles=exp.smiles, inchikeys=exp.inchikeys,
                                     conditions={**conditions, 'time': '5 h', 'scale': '41 mmol'},
                                     stoich={ACID['inchikey']: {'mass': 5.0, 'limiting': True}},
                                     body={'type': 'doc', 'content': [
                                         _h('Aim'), _p(f'Repeat of {exp.code} at 5 g, with a longer reflux so no benzoic acid is left.'),
                                         _h('Procedure and observations'), _p(), _h('Results'), _p(), _h('Conclusion'), _p()]})
        rep.text = plain_text(rep.body)
        rep.save(update_fields=['text'])
        audit(user, 'entry created', experiment=rep, version=rep.version, title=rep.title, repeat_of=exp.code)
    return project, [hplc, uv]
