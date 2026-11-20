"""Fill the search text and the links of the entries written before they existed."""
from django.db import migrations


def fill(apps, schema_editor):
    from notebook.models import Experiment
    from notebook.textutil import plain_text, update_links
    for e in Experiment.objects.select_related('project'):
        e.text = plain_text(e.body)
        Experiment.objects.filter(pk=e.pk).update(text=e.text)
        update_links(e)


class Migration(migrations.Migration):
    dependencies = [('notebook', '0006_links_templates_comments')]
    operations = [migrations.RunPython(fill, migrations.RunPython.noop)]
