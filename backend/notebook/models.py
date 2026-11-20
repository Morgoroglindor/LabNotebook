"""
The notebook's records.

    Project ── Membership (user, role) ── User
       ├── Experiment  "AB-007"   title, text, Kekulex drawing; every save adds an ExperimentVersion
       │      └── Sample "AB-007-1"
       └── Sample "AB-S003"        (not made in an experiment: bought, isolated, a standard)
              └── Dataset          an uploaded instrument file: the raw file, kept unchanged, + what the reader found
"""
import os
import uuid

from django.conf import settings
from django.db import models, transaction


class Project(models.Model):
    code = models.CharField(max_length=12, unique=True, help_text='Short prefix of experiment codes, e.g. AB')
    name = models.CharField(max_length=200)
    description = models.TextField(blank=True)
    members = models.ManyToManyField(settings.AUTH_USER_MODEL, through='Membership', related_name='projects')
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name='+')
    created_at = models.DateTimeField(auto_now_add=True)
    archived = models.BooleanField(default=False)

    class Meta:
        ordering = ['code']

    def __str__(self):
        return f'{self.code} - {self.name}'

    def role_of(self, user):
        """'owner', 'member', 'viewer' or None. Lab administrators (is_staff) are owners of every project."""
        if user.is_staff:
            return Membership.OWNER
        m = self.memberships.filter(user=user).first()
        return m.role if m else None


class Membership(models.Model):
    OWNER, MEMBER, VIEWER = 'owner', 'member', 'viewer'
    ROLES = [(OWNER, 'Owner'), (MEMBER, 'Member'), (VIEWER, 'Viewer')]

    project = models.ForeignKey(Project, on_delete=models.CASCADE, related_name='memberships')
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='memberships')
    role = models.CharField(max_length=10, choices=ROLES, default=MEMBER)

    class Meta:
        unique_together = [('project', 'user')]

    def __str__(self):
        return f'{self.user} in {self.project.code} ({self.role})'


class Experiment(models.Model):
    DRAFT, ONGOING, DONE = 'draft', 'ongoing', 'done'
    STATUSES = [(DRAFT, 'Draft'), (ONGOING, 'Ongoing'), (DONE, 'Done')]

    project = models.ForeignKey(Project, on_delete=models.PROTECT, related_name='experiments')
    number = models.PositiveIntegerField()
    title = models.CharField(max_length=300)
    status = models.CharField(max_length=10, choices=STATUSES, default=DRAFT)
    body = models.JSONField(default=dict, blank=True, help_text='The text, as the editor\'s JSON document')
    drawing = models.JSONField(null=True, blank=True, help_text='Kekulex drawing (.sed JSON)')
    smiles = models.TextField(blank=True, help_text='SMILES of the drawing (from Kekulex), for search')
    inchikeys = models.TextField(blank=True, help_text='InChIKeys of the drawing, space separated, for search')
    stoich = models.JSONField(default=dict, blank=True,
                              help_text='What was typed in the stoichiometry table, per molecule (InChIKey or SMILES)')
    version = models.PositiveIntegerField(default=0)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name='+')
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-number']
        unique_together = [('project', 'number')]

    def __str__(self):
        return f'{self.code} {self.title}'

    @property
    def code(self):
        return f'{self.project.code}-{self.number:03d}'

    @classmethod
    def create_next(cls, project, **fields):
        """A new experiment with the project's next number (locked, so two people creating at once get different ones)."""
        with transaction.atomic():
            Project.objects.select_for_update().filter(pk=project.pk).first()
            last = cls.objects.filter(project=project).aggregate(m=models.Max('number'))['m'] or 0
            exp = cls.objects.create(project=project, number=last + 1, **fields)
            exp.snapshot(fields.get('created_by'))
            return exp

    def snapshot(self, user):
        """Store the current content as the next version. Versions are never changed or deleted."""
        self.version += 1
        Experiment.objects.filter(pk=self.pk).update(version=self.version)
        return ExperimentVersion.objects.create(experiment=self, version=self.version, title=self.title,
                                                status=self.status, body=self.body, drawing=self.drawing,
                                                smiles=self.smiles, stoich=self.stoich, saved_by=user)


class ExperimentVersion(models.Model):
    experiment = models.ForeignKey(Experiment, on_delete=models.CASCADE, related_name='versions')
    version = models.PositiveIntegerField()
    title = models.CharField(max_length=300)
    status = models.CharField(max_length=10)
    body = models.JSONField(default=dict, blank=True)
    drawing = models.JSONField(null=True, blank=True)
    smiles = models.TextField(blank=True)
    stoich = models.JSONField(default=dict, blank=True)
    saved_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name='+', null=True)
    saved_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-version']
        unique_together = [('experiment', 'version')]

    def __str__(self):
        return f'{self.experiment.code} v{self.version}'


class Sample(models.Model):
    project = models.ForeignKey(Project, on_delete=models.PROTECT, related_name='samples')
    experiment = models.ForeignKey(Experiment, on_delete=models.PROTECT, related_name='samples', null=True, blank=True)
    number = models.PositiveIntegerField()
    name = models.CharField(max_length=200, blank=True)
    smiles = models.TextField(blank=True)
    inchikey = models.CharField(max_length=27, blank=True, db_index=True)
    notes = models.TextField(blank=True)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name='+')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['experiment__number', 'number']

    def __str__(self):
        return f'{self.code} {self.name}'.strip()

    @property
    def code(self):
        """AB-007-1 for the first sample of experiment AB-007; AB-S003 for a sample of the project itself."""
        if self.experiment_id:
            return f'{self.experiment.code}-{self.number}'
        return f'{self.project.code}-S{self.number:03d}'

    @classmethod
    def create_next(cls, project, experiment=None, **fields):
        with transaction.atomic():
            Project.objects.select_for_update().filter(pk=project.pk).first()
            last = cls.objects.filter(project=project, experiment=experiment).aggregate(m=models.Max('number'))['m'] or 0
            return cls.objects.create(project=project, experiment=experiment, number=last + 1, **fields)


def dataset_path(instance, filename):
    """raw/<project>/<sample code>/<uuid>/<original name>: the original name is kept, the uuid keeps uploads apart."""
    s = instance.sample
    return f'raw/{s.project.code}/{s.code}/{uuid.uuid4().hex[:12]}/{os.path.basename(filename)}'


def derived_path(instance, filename):
    s = instance.sample
    return f'derived/{s.project.code}/{s.code}/{uuid.uuid4().hex[:12]}.npz'


class Dataset(models.Model):
    """One uploaded instrument file. The file is stored as uploaded and never changed; `summary` and `preview` are what
    the reader made of it and can be made again (re-parse) when a reader improves."""
    LC, UVVIS, FLUOR, IR, RAMAN, XRD, CD, KINETICS, OTHER = ('lc', 'uv-vis', 'fluorescence', 'ir', 'raman', 'xrd', 'cd',
                                                            'kinetics', 'other')
    TECHNIQUES = [(LC, 'Chromatography (LC / GC / MS)'), (UVVIS, 'UV-vis'), (FLUOR, 'Fluorescence'), (IR, 'Infrared'),
                  (RAMAN, 'Raman'), (XRD, 'X-ray diffraction'), (CD, 'Circular dichroism'), (KINETICS, 'Kinetics'),
                  (OTHER, 'Other')]
    PARSED, FAILED, STORED = 'parsed', 'failed', 'stored'
    STATUSES = [(PARSED, 'Read'), (FAILED, 'Could not be read'), (STORED, 'Stored only')]

    sample = models.ForeignKey(Sample, on_delete=models.PROTECT, related_name='datasets')
    file = models.FileField(upload_to=dataset_path, max_length=500)
    original_name = models.CharField(max_length=255)
    size = models.BigIntegerField(default=0)
    sha256 = models.CharField(max_length=64, db_index=True)
    technique = models.CharField(max_length=20, choices=TECHNIQUES, default=OTHER)
    reader = models.CharField(max_length=120, blank=True, help_text='Which reader read it, with its program version')
    status = models.CharField(max_length=10, choices=STATUSES, default=STORED)
    error = models.TextField(blank=True)
    summary = models.JSONField(default=dict, blank=True, help_text='Key results: peaks, purity, lambda max ...')
    preview = models.JSONField(default=dict, blank=True, help_text='Down-sampled traces for the plots')
    derived = models.FileField(upload_to=derived_path, max_length=500, blank=True,
                               help_text='The data as the reader read it (numpy .npz), for the interactive viewers; '
                                         'made again from the raw file whenever needed')
    notes = models.TextField(blank=True)
    uploaded_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name='+')
    uploaded_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-uploaded_at']

    def __str__(self):
        return f'{self.original_name} ({self.sample.code})'
