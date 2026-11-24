"""The experiment types every lab starts with; every entry made so far is a synthesis (it has its reaction drawn)."""
from django.db import migrations

N, T = 'number', 'text'
LAB_TYPES = [
    dict(key='synthesis', name='Synthesis', icon='⚗', description='A reaction: its structures drawn, stoichiometry, conditions',
         sections=['drawing', 'stoich', 'conditions', 'samples', 'results'],
         headings=['Aim', 'Materials and methods', 'Procedure and observations', 'Results', 'Conclusion'],
         columns=[dict(key='product', label='Product', unit='', kind=T), dict(key='yield', label='Yield', unit='%', kind=N),
                  dict(key='purity', label='Purity', unit='%', kind=N), dict(key='mp', label='m.p.', unit='°C', kind=T)]),
    dict(key='assay', name='Assay', icon='🧫', description='A biological or chemical assay: cells or targets, doses, responses',
         sections=['conditions', 'samples', 'results'],
         headings=['Aim', 'Cells, targets and reagents', 'Procedure', 'Results', 'Conclusion'],
         columns=[dict(key='compound', label='Compound', unit='', kind=T), dict(key='target', label='Cell line / target', unit='', kind=T),
                  dict(key='conc', label='Concentration', unit='µM', kind=N), dict(key='response', label='Response', unit='%', kind=N),
                  dict(key='ic50', label='IC50', unit='µM', kind=N), dict(key='n', label='Replicates', unit='', kind=N)]),
    dict(key='spectroscopy', name='Spectroscopy', icon='📈', description='A measurement: UV-vis, fluorescence, NMR, EPR …',
         sections=['samples', 'results'],
         headings=['Aim', 'Samples', 'Instrument and settings', 'Results', 'Conclusion'],
         columns=[dict(key='technique', label='Technique', unit='', kind=T), dict(key='solvent', label='Solvent', unit='', kind=T),
                  dict(key='lmax', label='λmax', unit='nm', kind=N), dict(key='eps', label='ε', unit='L mol⁻¹ cm⁻¹', kind=N),
                  dict(key='phi', label='Quantum yield', unit='', kind=N)]),
    dict(key='electrochemistry', name='Electrochemistry', icon='⚡', description='Cyclic voltammetry and other electrochemistry',
         sections=['conditions', 'samples', 'results'],
         headings=['Aim', 'Cell and electrodes', 'Procedure', 'Results', 'Conclusion'],
         columns=[dict(key='epa', label='Epa', unit='V', kind=N), dict(key='epc', label='Epc', unit='V', kind=N),
                  dict(key='e12', label='E1/2', unit='V', kind=N), dict(key='ref', label='Reference', unit='', kind=T),
                  dict(key='rate', label='Scan rate', unit='mV s⁻¹', kind=N)]),
    dict(key='general', name='General', icon='📓', description='Anything else: notes, a meeting, a calculation',
         sections=['samples'], headings=['Aim', 'Notes', 'Conclusion'], columns=[]),
]


def forward(apps, schema_editor):
    ExperimentType = apps.get_model('notebook', 'ExperimentType')
    Experiment = apps.get_model('notebook', 'Experiment')
    made = {}
    for t in LAB_TYPES:
        made[t['key']] = ExperimentType.objects.create(project=None, **t)
    Experiment.objects.filter(type__isnull=True).update(type=made['synthesis'])


def backward(apps, schema_editor):
    apps.get_model('notebook', 'Experiment').objects.update(type=None)
    apps.get_model('notebook', 'ExperimentType').objects.filter(project__isnull=True, key__in=[t['key'] for t in LAB_TYPES]).delete()


class Migration(migrations.Migration):
    dependencies = [('notebook', '0021_experiment_types')]
    operations = [migrations.RunPython(forward, backward)]
