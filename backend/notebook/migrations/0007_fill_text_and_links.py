"""Fill the search text and the links of the entries written before they existed (with the models as they were at
this step, so later fields do not get in the way)."""
from django.db import migrations


def fill(apps, schema_editor):
    from notebook.textutil import _pattern, plain_text
    Project = apps.get_model('notebook', 'Project')
    Experiment = apps.get_model('notebook', 'Experiment')
    Sample = apps.get_model('notebook', 'Sample')
    EntryLink = apps.get_model('notebook', 'EntryLink')
    codes = list(Project.objects.values_list('code', flat=True))
    pattern = _pattern(codes) if codes else None
    for e in Experiment.objects.select_related('project'):
        text = plain_text(e.body)
        Experiment.objects.filter(pk=e.pk).update(text=text)
        own = f'{e.project.code}-{e.number:03d}'
        for m in (pattern.finditer(text) if pattern else []):
            code, p, entry, sample, psample = m.group(0), m.group(1), m.group(2), m.group(3), m.group(4)
            if code == own:
                continue
            target_exp = target_sample = None
            if psample:
                target_sample = Sample.objects.filter(project__code=p, experiment__isnull=True, number=int(psample)).first()
            else:
                target_exp = Experiment.objects.filter(project__code=p, number=int(entry)).first()
                if sample and target_exp:
                    target_sample, target_exp = Sample.objects.filter(experiment=target_exp, number=int(sample)).first(), None
            EntryLink.objects.update_or_create(source_id=e.pk, code=code, defaults=dict(experiment=target_exp, sample=target_sample))


class Migration(migrations.Migration):
    dependencies = [('notebook', '0006_links_templates_comments')]
    operations = [migrations.RunPython(fill, migrations.RunPython.noop)]
