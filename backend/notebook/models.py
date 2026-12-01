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


class ResearchGroup(models.Model):
    """A research group of the lab (one PI's group, when several share the notebook): its people and projects. A PI or
    postdoc of a group reads that group's projects (and those in no group), and a PI or lab manager of a group looks
    after that group's accounts. With no groups at all, the whole lab is one."""
    name = models.CharField(max_length=120, unique=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['name']

    def __str__(self):
        return self.name


class Project(models.Model):
    code = models.CharField(max_length=12, unique=True, help_text='Short prefix of experiment codes, e.g. AB')
    name = models.CharField(max_length=200)
    description = models.TextField(blank=True)
    members = models.ManyToManyField(settings.AUTH_USER_MODEL, through='Membership', related_name='projects')
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name='+')
    created_at = models.DateTimeField(auto_now_add=True)
    archived = models.BooleanField(default=False)
    group = models.ForeignKey(ResearchGroup, on_delete=models.SET_NULL, null=True, blank=True, related_name='projects',
                              help_text='The research group it belongs to (that of whoever made it); empty: the whole lab')

    class Meta:
        ordering = ['code']

    def __str__(self):
        return f'{self.code} - {self.name}'

    def role_of(self, user):
        """'owner', 'member', 'viewer' or None. Lab administrators (is_staff) are owners of every project; a PI reads
        every project (a viewer where not a member)."""
        if user.is_staff:
            return Membership.OWNER
        m = self.memberships.filter(user=user).first()
        if m:
            return m.role
        return Membership.VIEWER if reads_all(user) and in_reach(user, self.group_id) else None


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
    procedure = models.JSONField(default=dict, blank=True,
                                 help_text='The final procedure written from the entry (for a thesis, paper or SI)')
    text = models.TextField(blank=True, help_text='The words of the text, for search (made on every save)')
    conditions = models.JSONField(default=dict, blank=True,
                                  help_text='Reaction conditions: temperature, time, solvent, atmosphere, scale, notes')
    molecules = models.JSONField(default=list, blank=True,
                                 help_text='The molecules of the drawing: [{inchikey, smiles, formula, role}], for lineage')
    repeat_of = models.ForeignKey('self', on_delete=models.PROTECT, null=True, blank=True, related_name='repeats',
                                  help_text='The entry this one repeats')
    type = models.ForeignKey('ExperimentType', on_delete=models.PROTECT, null=True, blank=True, related_name='experiments',
                             help_text='What kind of experiment it is (synthesis, assay, measurement …): its sections')
    archive = models.FileField(upload_to='archives/', max_length=500, blank=True,
                               help_text='Made when the entry is signed: the page, its files and their SHA-256, as a zip')
    archive_sha256 = models.CharField(max_length=64, blank=True)
    version = models.PositiveIntegerField(default=0)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name='+')
    created_at = models.DateTimeField(auto_now_add=True, help_text='The day of the entry: never changes')
    updated_at = models.DateTimeField(auto_now=True)
    # As a paper notebook: the author signs a finished entry, which locks it (later notes go in addenda); another
    # member can then witness it.
    signed_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name='+', null=True, blank=True)
    signed_at = models.DateTimeField(null=True, blank=True)
    witnessed_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name='+', null=True, blank=True)
    witnessed_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ['-number']
        unique_together = [('project', 'number')]

    def __str__(self):
        return f'{self.code} {self.title}'

    @property
    def code(self):
        return f'{self.project.code}-{self.number:03d}'

    @property
    def locked(self):
        return self.signed_at is not None

    @classmethod
    def create_next(cls, project, **fields):
        """A new experiment with the project's next number (locked, so two people creating at once get different ones)."""
        with transaction.atomic():
            Project.objects.select_for_update().filter(pk=project.pk).first()
            last = cls.objects.filter(project=project).aggregate(m=models.Max('number'))['m'] or 0
            if 'type' not in fields:                          # an entry is a synthesis unless it says what else it is
                fields['type'] = ExperimentType.synthesis()
            exp = cls.objects.create(project=project, number=last + 1, **fields)
            exp.snapshot(fields.get('created_by'))
            return exp

    def snapshot(self, user, changes=()):
        """Store the current content as the next version (every save makes one). Versions are never changed or
        deleted; `changes` names the fields that changed since the version before."""
        self.version += 1
        Experiment.objects.filter(pk=self.pk).update(version=self.version)
        return ExperimentVersion.objects.create(experiment=self, version=self.version, title=self.title,
                                                status=self.status, body=self.body, drawing=self.drawing,
                                                smiles=self.smiles, stoich=self.stoich, procedure=self.procedure,
                                                conditions=self.conditions, saved_by=user, changes=list(changes))


class ExperimentVersion(models.Model):
    experiment = models.ForeignKey(Experiment, on_delete=models.PROTECT, related_name='versions')
    version = models.PositiveIntegerField()
    title = models.CharField(max_length=300)
    status = models.CharField(max_length=10)
    body = models.JSONField(default=dict, blank=True)
    drawing = models.JSONField(null=True, blank=True)
    smiles = models.TextField(blank=True)
    stoich = models.JSONField(default=dict, blank=True)
    procedure = models.JSONField(default=dict, blank=True)
    conditions = models.JSONField(default=dict, blank=True)
    saved_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name='+', null=True)
    saved_at = models.DateTimeField(auto_now_add=True)
    changes = models.JSONField(default=list, blank=True, help_text='Fields changed since the version before')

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
    location = models.CharField(max_length=120, blank=True, help_text='Where it is kept: freezer 2, box B, position 14')
    amount = models.CharField(max_length=60, blank=True, help_text='How much is left: 120 mg, 2 mL of 10 mM')
    appearance = models.CharField(max_length=120, blank=True, help_text='Red powder, colourless oil …')
    parent = models.ForeignKey('self', on_delete=models.PROTECT, null=True, blank=True, related_name='children',
                               help_text='The sample this one was made from (a fraction of a crude, a recrystallisation …)')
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
    """raw/<project>/<entry or sample code>/<uuid>/<original name>: the original name is kept, the uuid keeps uploads
    apart."""
    return f'raw/{instance.owner_project.code}/{instance.label}/{uuid.uuid4().hex[:12]}/{os.path.basename(filename)}'


def derived_path(instance, filename):
    return f'derived/{instance.owner_project.code}/{instance.label}/{uuid.uuid4().hex[:12]}.npz'


class Dataset(models.Model):
    """One uploaded instrument file. The file is stored as uploaded and never changed; `summary` and `preview` are what
    the reader made of it and can be made again (re-parse) when a reader improves."""
    LC, UVVIS, FLUOR, IR, RAMAN, XRD, CD, KINETICS, OTHER = ('lc', 'uv-vis', 'fluorescence', 'ir', 'raman', 'xrd', 'cd',
                                                            'kinetics', 'other')
    EC, PLATE, NMR = 'electrochemistry', 'plate', 'nmr'
    TECHNIQUES = [(LC, 'Chromatography (LC / GC / MS)'), (UVVIS, 'UV-vis'), (FLUOR, 'Fluorescence'), (IR, 'Infrared'),
                  (RAMAN, 'Raman'), (XRD, 'X-ray diffraction'), (CD, 'Circular dichroism'), (KINETICS, 'Kinetics'),
                  (EC, 'Electrochemistry'), (PLATE, 'Plate reader'), (NMR, 'NMR'),
                  (OTHER, 'Other')]
    PARSED, FAILED, STORED, READING = 'parsed', 'failed', 'stored', 'reading'
    STATUSES = [(PARSED, 'Read'), (FAILED, 'Could not be read'), (STORED, 'Stored only'), (READING, 'Being read')]

    # A data file belongs to an entry of the notebook (the experiment it came from); the sample it measured, if any,
    # is said too. Files uploaded before entries held data have their sample, and its entry.
    project = models.ForeignKey(Project, on_delete=models.PROTECT, related_name='datasets', null=True, blank=True)
    experiment = models.ForeignKey(Experiment, on_delete=models.PROTECT, related_name='datasets', null=True, blank=True)
    sample = models.ForeignKey(Sample, on_delete=models.PROTECT, related_name='datasets', null=True, blank=True,
                               help_text='The sample measured (optional)')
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
    analysis = models.JSONField(default=dict, blank=True,
                                help_text="What was made of the reading: a plate's layout and its dose-response fits")
    hint = models.CharField(max_length=20, default='auto', help_text='How the file is to be read (auto, lc, spectrum)')
    method = models.ForeignKey('LCMethod', on_delete=models.SET_NULL, null=True, blank=True, related_name='runs',
                               help_text='The HPLC method the run used')
    uploaded_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name='+')
    uploaded_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-uploaded_at']

    def __str__(self):
        return f'{self.original_name} ({self.label})'

    @property
    def owner_project(self):
        return self.project or (self.experiment.project if self.experiment_id else self.sample.project)

    @property
    def owner_experiment(self):
        return self.experiment if self.experiment_id else (self.sample.experiment if self.sample_id else None)

    @property
    def label(self):
        """Where it belongs, in one code: its sample's (BT-003-1), else its entry's (BT-003)."""
        if self.sample_id:
            return self.sample.code
        return self.experiment.code if self.experiment_id else ''


def attachment_path(instance, filename):
    e = instance.experiment
    return f'attachments/{e.project.code}/{e.code}/{uuid.uuid4().hex[:12]}/{os.path.basename(filename)}'


class Attachment(models.Model):
    """A file placed in an entry's text (a photo of a TLC plate, a PDF, a spreadsheet ...). Kept unchanged and never
    deleted: taking it out of the text only removes the reference, and the history says so."""
    experiment = models.ForeignKey(Experiment, on_delete=models.PROTECT, related_name='attachments')
    file = models.FileField(upload_to=attachment_path, max_length=500)
    original_name = models.CharField(max_length=255)
    content_type = models.CharField(max_length=120, blank=True)
    size = models.BigIntegerField(default=0)
    sha256 = models.CharField(max_length=64, db_index=True)
    uploaded_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name='+')
    uploaded_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['uploaded_at']

    def __str__(self):
        return f'{self.original_name} ({self.experiment.code})'

    @property
    def is_image(self):
        return self.content_type.startswith('image/')


class Addendum(models.Model):
    """A note added to a signed (locked) entry, dated and signed by its author, as one writes below a signed page."""
    experiment = models.ForeignKey(Experiment, on_delete=models.PROTECT, related_name='addenda')
    body = models.JSONField(default=dict)
    author = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name='+')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['created_at']


class AuditEvent(models.Model):
    """One line of the audit trail: who did what, when, to which record, and what changed (from -> to). Append-only:
    events can not be changed or deleted, not even in the admin."""
    at = models.DateTimeField(auto_now_add=True, db_index=True)
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name='+', null=True)
    action = models.CharField(max_length=40)
    project = models.ForeignKey(Project, on_delete=models.PROTECT, related_name='+', null=True)
    experiment = models.ForeignKey(Experiment, on_delete=models.PROTECT, related_name='events', null=True)
    sample = models.ForeignKey(Sample, on_delete=models.PROTECT, related_name='events', null=True)
    dataset = models.ForeignKey(Dataset, on_delete=models.PROTECT, related_name='events', null=True)
    attachment = models.ForeignKey(Attachment, on_delete=models.PROTECT, related_name='events', null=True)
    version = models.PositiveIntegerField(null=True, help_text='The experiment version this event made')
    detail = models.JSONField(default=dict, blank=True)

    class Meta:
        ordering = ['-at', '-id']

    def save(self, *args, **kwargs):
        if self.pk:
            raise ValueError('Audit events can not be changed')
        super().save(*args, **kwargs)

    def delete(self, *args, **kwargs):
        raise ValueError('Audit events can not be deleted')

    def __str__(self):
        return f'{self.at:%Y-%m-%d %H:%M} {self.user} {self.action}'


def audit(user, action, *, project=None, experiment=None, sample=None, dataset=None, attachment=None, version=None,
          **detail):
    """Record one event; the project (and experiment) follow from the most specific record given."""
    if dataset is not None:
        sample = sample or dataset.sample
        experiment = experiment or dataset.owner_experiment
        project = project or dataset.owner_project
    if sample is not None:
        experiment = experiment or sample.experiment
        project = project or sample.project
    if attachment is not None:
        experiment = experiment or attachment.experiment
    if experiment is not None:
        project = project or experiment.project
    return AuditEvent.objects.create(user=user if user is not None and user.is_authenticated else None, action=action,
                                     project=project, experiment=experiment, sample=sample, dataset=dataset,
                                     attachment=attachment, version=version, detail=detail)


class EntryLink(models.Model):
    """A code written in an entry's text (BT-001, BT-001-1, BT-S002) and what it points to; rebuilt on every save."""
    source = models.ForeignKey(Experiment, on_delete=models.CASCADE, related_name='links_out')
    code = models.CharField(max_length=40)
    experiment = models.ForeignKey(Experiment, on_delete=models.CASCADE, null=True, related_name='links_in')
    sample = models.ForeignKey(Sample, on_delete=models.CASCADE, null=True, related_name='links_in')

    class Meta:
        unique_together = [('source', 'code')]


class ExperimentType(models.Model):
    """What kind of experiment an entry is: a synthesis, a cell assay, a spectroscopic measurement, an electrochemical
    one … It decides an entry's sections (a synthesis has its reaction drawn and its stoichiometry; an assay a table of
    results), the headings a new entry starts with, and the columns of its results table, which the project's Data tab
    shows on a tab of its own. Lab-wide (project empty: PIs and lab managers add them, every project may show them) or a
    project's own (its owners add them)."""
    SECTIONS = ('drawing', 'stoich', 'conditions', 'samples', 'results')       # the text is always there
    name = models.CharField(max_length=80)
    icon = models.CharField(max_length=8, blank=True)
    description = models.CharField(max_length=300, blank=True)
    project = models.ForeignKey(Project, on_delete=models.CASCADE, null=True, blank=True, related_name='own_types',
                                help_text='Empty: for the whole lab')
    sections = models.JSONField(default=list, blank=True, help_text=f'Of {SECTIONS}')
    headings = models.JSONField(default=list, blank=True, help_text='The headings a new entry of this type starts with')
    columns = models.JSONField(default=list, blank=True,
                               help_text='The results table: [{key, label, unit, kind: number | text}]')
    conditions = models.JSONField(default=list, blank=True,
                                  help_text="The conditions an entry notes as fields: [{key, label, placeholder}]; "
                                            "empty: a synthesis's (temperature, time, solvent, atmosphere, scale)")
    key = models.CharField(max_length=20, blank=True, help_text='synthesis, assay, … for the ones every lab starts with')
    projects = models.ManyToManyField(Project, blank=True, related_name='type_tabs',
                                      help_text='Projects that show this lab-wide type as a tab of their Data')
    archived = models.BooleanField(default=False)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name='+')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['name']

    def __str__(self):
        return self.name

    def has(self, section):
        return section in (self.sections or [])

    @classmethod
    def synthesis(cls):
        return cls.objects.filter(key='synthesis', project__isnull=True).first()


class ResultRow(models.Model):
    """One row of a type's results table (an IC50 of a compound, the E1/2 of a sample, a yield …): its values by the
    type's column keys, for an entry and / or a sample of the project. Rows of a signed entry are locked with it."""
    project = models.ForeignKey(Project, on_delete=models.PROTECT, related_name='results')
    type = models.ForeignKey(ExperimentType, on_delete=models.PROTECT, related_name='results')
    experiment = models.ForeignKey(Experiment, on_delete=models.PROTECT, null=True, blank=True, related_name='results')
    sample = models.ForeignKey('Sample', on_delete=models.PROTECT, null=True, blank=True, related_name='results')
    dataset = models.ForeignKey('Dataset', on_delete=models.SET_NULL, null=True, blank=True, related_name='results',
                                help_text='The data file the values were read from, if any')
    values = models.JSONField(default=dict, blank=True)
    note = models.CharField(max_length=300, blank=True)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name='+')
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['created_at', 'id']

    @property
    def locked(self):
        return bool(self.experiment_id and self.experiment.locked)


class Template(models.Model):
    """A starting page for new entries ("HPLC purity check", "Recrystallisation"), for one project or the whole lab."""
    name = models.CharField(max_length=120)
    description = models.CharField(max_length=300, blank=True)
    project = models.ForeignKey(Project, on_delete=models.CASCADE, null=True, blank=True, related_name='templates',
                                help_text='Empty: for every project')
    body = models.JSONField(default=dict)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name='+')
    created_at = models.DateTimeField(auto_now_add=True)
    archived = models.BooleanField(default=False)

    class Meta:
        ordering = ['name']

    def __str__(self):
        return self.name


class Comment(models.Model):
    """A remark on an entry (a supervisor's review, a question) that is not part of its text."""
    experiment = models.ForeignKey(Experiment, on_delete=models.PROTECT, related_name='comments')
    author = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name='+')
    body = models.TextField()
    created_at = models.DateTimeField(auto_now_add=True)
    resolved_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name='+', null=True, blank=True)
    resolved_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ['created_at']


class Notification(models.Model):
    """Something for one person: a comment on their entry, a request to witness, being mentioned."""
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='notifications')
    actor = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, related_name='+')
    kind = models.CharField(max_length=30)
    experiment = models.ForeignKey(Experiment, on_delete=models.CASCADE, null=True, related_name='+')
    text = models.CharField(max_length=300)
    created_at = models.DateTimeField(auto_now_add=True)
    read_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ['-created_at']


def notify(user, actor, kind, text, experiment=None):
    if user is None or (actor is not None and user.pk == actor.pk):
        return None
    return Notification.objects.create(user=user, actor=actor, kind=kind, text=text[:300], experiment=experiment)


class ApiKey(models.Model):
    """A personal access key for the desktop programs (LC viewer, Xpectra, Kekulex: "Send to notebook"). Only its
    SHA-256 is stored; the key itself is shown once, when made. Revoked keys stop working at once."""
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='api_keys')
    name = models.CharField(max_length=80, help_text='Where it is used: "HPLC PC", "my laptop"')
    prefix = models.CharField(max_length=8, help_text='The first characters, to tell keys apart')
    key_hash = models.CharField(max_length=64, unique=True)
    created_at = models.DateTimeField(auto_now_add=True)
    last_used_at = models.DateTimeField(null=True, blank=True)
    revoked_at = models.DateTimeField(null=True, blank=True)
    expires_at = models.DateTimeField(null=True, blank=True, help_text='A key stops after a year; make a new one then')

    class Meta:
        ordering = ['-created_at']


class Compound(models.Model):
    """A compound of a project's library, as LC viewer keeps them (library.py): retention time, UV-vis spectrum on a
    1 nm grid, lambda max, main m/z; peaks of later runs are named by matching against it."""
    project = models.ForeignKey(Project, on_delete=models.CASCADE, related_name='compounds')
    name = models.CharField(max_length=120)
    entry = models.JSONField(default=dict, help_text="LC viewer's library entry: name, rt, uv, lmax, mz, ions")
    dataset = models.ForeignKey(Dataset, on_delete=models.SET_NULL, null=True, blank=True, related_name='+')
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name='+')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['name']
        unique_together = [('project', 'name')]


class Calibration(models.Model):
    """A calibration line from standards (concentration -> HPLC peak area at a wavelength and time, or absorbance at a
    wavelength), and the samples measured with it."""
    LC, UV = 'lc', 'uv'
    project = models.ForeignKey(Project, on_delete=models.CASCADE, related_name='calibrations')
    name = models.CharField(max_length=120)
    kind = models.CharField(max_length=4, choices=[(LC, 'HPLC peak area'), (UV, 'Absorbance')])
    nm = models.FloatField(help_text='Wavelength (nm)')
    rt = models.FloatField(null=True, blank=True, help_text='Retention time of the peak (min), for HPLC')
    rt_tol = models.FloatField(default=0.3)
    unit = models.CharField(max_length=20, default='mg/mL')
    standards = models.JSONField(default=list, help_text='[{dataset, conc}]')
    unknowns = models.JSONField(default=list, help_text='[{dataset, dilution}]')
    through_zero = models.BooleanField(default=False)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name='+')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-created_at']


class Feedback(models.Model):
    """A tester's remark sent with the 💬 button: what they wrote, the page they were on, their browser and screen.
    Lab administrators read them on the Feedback page and mark them done."""
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name='+', null=True)
    text = models.TextField()
    page = models.CharField(max_length=500, blank=True)
    user_agent = models.CharField(max_length=400, blank=True)
    screen = models.CharField(max_length=40, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    done_at = models.DateTimeField(null=True, blank=True)
    done_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name='+', null=True, blank=True)
    note = models.TextField(blank=True, help_text="The administrator's answer or what was done")

    class Meta:
        ordering = ['-created_at']


class LoginAttempt(models.Model):
    """Every login try on the notebook page: who, from where, whether it worked. Too many wrong ones block the
    account (and the address) for a while; administrators see the list on the Status page."""
    at = models.DateTimeField(auto_now_add=True, db_index=True)
    username = models.CharField(max_length=150, db_index=True)
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name='+')
    ok = models.BooleanField(default=False)
    reason = models.CharField(max_length=20, blank=True, help_text='password, code, blocked; unblocked (by an administrator)')
    ip = models.CharField(max_length=64, blank=True)
    user_agent = models.CharField(max_length=300, blank=True)

    class Meta:
        ordering = ['-at']


class Profile(models.Model):
    """A person's position in the lab, in order of seniority: Admin (a lab administrator, is_staff) > PI > Lab manager >
    Postdoc > Graduate > Technician > Undergraduate > Visitor. What each may do, on top of the project roles (owner /
    member / viewer), is by right, below (a lab manager and a postdoc have different ones, not more and less):
      read every project      PI, Postdoc (a viewer where not a member)
      manage accounts         Admin (all); PI and Lab manager: the accounts of the positions below them (MANAGED)
      the library             Admin, PI, Lab manager add and change documents
      supervised              Undergraduate, Visitor: no projects of their own (a demo to practise on is fine), no share
                              links or access keys; a signed entry counts as done once someone not supervised approves it
    Graduate is what every account could do before positions (an account without a profile is one); Technician has the
    same rights, named apart. Any account can be given an end date (`until`), meant for visitors: it stops logging in
    after that day."""
    PI, LAB_MANAGER, POSTDOC, GRADUATE, TECHNICIAN, UNDERGRADUATE, VISITOR = (
        'pi', 'lab_manager', 'postdoc', 'graduate', 'technician', 'undergraduate', 'visitor')
    CATEGORIES = [(PI, 'PI'), (LAB_MANAGER, 'Lab manager'), (POSTDOC, 'Postdoc'), (GRADUATE, 'Graduate'),
                  (TECHNICIAN, 'Technician'), (UNDERGRADUATE, 'Undergraduate'), (VISITOR, 'Visitor')]
    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='profile')
    category = models.CharField(max_length=14, choices=CATEGORIES, default=GRADUATE)
    until = models.DateField(null=True, blank=True, help_text='The last day the account may log in (visitors); empty: no end')
    group = models.ForeignKey(ResearchGroup, on_delete=models.SET_NULL, null=True, blank=True, related_name='people')


ADMIN = 'admin'
ORDER = [ADMIN, *[c for c, _ in Profile.CATEGORIES]]                 # seniority, for lists
CATEGORY_NAMES = {ADMIN: 'Admin', **dict(Profile.CATEGORIES)}
READS_ALL = {Profile.PI, Profile.POSTDOC}
MANAGERS = {ADMIN, Profile.PI, Profile.LAB_MANAGER}
MANAGED = {Profile.POSTDOC, Profile.GRADUATE, Profile.TECHNICIAN, Profile.UNDERGRADUATE, Profile.VISITOR}   # by a PI or lab manager
LIBRARY = {ADMIN, Profile.PI, Profile.LAB_MANAGER}
SUPERVISED = {Profile.UNDERGRADUATE, Profile.VISITOR}


def category_of(user):
    """'admin', 'pi', 'lab_manager', 'postdoc', 'graduate', 'technician', 'undergraduate' or 'visitor' (None when not
    logged in)."""
    if user is None or not user.is_authenticated:
        return None
    if user.is_staff:
        return ADMIN
    try:
        return user.profile.category
    except Profile.DoesNotExist:
        return Profile.GRADUATE


def rank(user):
    """Seniority: 8 Admin … 1 Visitor, 0 not logged in (for ordering; rights are by the sets above)."""
    c = category_of(user)
    return len(ORDER) - ORDER.index(c) if c in ORDER else 0


def reads_all(user):
    return category_of(user) in READS_ALL


def supervised(user):
    return category_of(user) in SUPERVISED


def manages_accounts(user):
    return category_of(user) in MANAGERS


def keeps_library(user):
    return category_of(user) in LIBRARY


def group_of(user):
    """The research group's id of a person (None: no group, the whole lab)."""
    try:
        return user.profile.group_id
    except (Profile.DoesNotExist, AttributeError):
        return None


def in_reach(user, group_id):
    """Whether something of this group is within a person's group: everything for someone in no group; for someone
    in a group, that group's and what is in no group."""
    mine = group_of(user)
    return mine is None or group_id is None or group_id == mine


def account_ended(user):
    """Whether the account's end date has passed (it may not log in or use the notebook any more)."""
    import datetime
    try:
        until = user.profile.until
    except Profile.DoesNotExist:
        return False
    return until is not None and until < datetime.date.today()


def set_category(user, category, until=False, group=False):
    """Sets the position (and, when given, the end date: a date or None; the research group: a group, its id or None)."""
    defaults = {'category': category, **({} if until is False else {'until': until})}
    if group is not False:
        defaults['group_id'] = group.pk if isinstance(group, ResearchGroup) else group
    Profile.objects.update_or_create(user=user, defaults=defaults)
    user._state.fields_cache.pop('profile', None)              # read it again next time


class TwoFactor(models.Model):
    """Two-step login: a 6-digit code from an authenticator app (TOTP, RFC 6238) after the password. Recovery codes
    (stored as SHA-256) work once each, for a lost phone."""
    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='two_factor')
    secret = models.CharField(max_length=64)
    enabled_at = models.DateTimeField(null=True, blank=True, help_text='Empty while being set up')
    recovery = models.JSONField(default=list, blank=True)
    last_step = models.BigIntegerField(default=0, help_text='The last code used: each code works once')


class Reference(models.Model):
    """A paper or book cited in a project's entries, found by its DOI (doi.org gives the details as CSL JSON)."""
    project = models.ForeignKey(Project, on_delete=models.CASCADE, related_name='references')
    doi = models.CharField(max_length=200)
    csl = models.JSONField(default=dict, help_text='Title, authors, journal, year ... as doi.org returned them')
    added_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name='+')
    added_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        unique_together = [('project', 'doi')]
        ordering = ['added_at']


class Screen(models.Model):
    """A screening table: entries laid out by two factors (e.g. catalyst x solvent) with a result in each cell
    (yield or HPLC purity, from the entries). Planned levels can be empty cells, to be run."""
    project = models.ForeignKey(Project, on_delete=models.CASCADE, related_name='screens')
    name = models.CharField(max_length=200)
    rows = models.JSONField(default=dict, help_text='{factor, levels: [...]}; a factor is a condition (temperature, solvent ...) or any name')
    cols = models.JSONField(default=dict)
    metric = models.CharField(max_length=20, default='yield', help_text='yield or purity')
    base = models.ForeignKey(Experiment, on_delete=models.SET_NULL, null=True, blank=True, related_name='+',
                             help_text='The entry new runs repeat')
    entries = models.JSONField(default=list, help_text='[{experiment, row, col}]: which entry is in which cell')
    notes = models.TextField(blank=True)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name='+')
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-updated_at']


class ClientError(models.Model):
    """An error in someone's browser (a bug in the notebook's page), sent by the page itself; the same error is counted,
    not stored again. Administrators see them on the Status page."""
    key = models.CharField(max_length=64, unique=True, help_text='SHA-256 of the message and where it happened')
    message = models.CharField(max_length=500)
    stack = models.TextField(blank=True)
    page = models.CharField(max_length=300, blank=True)
    user_agent = models.CharField(max_length=300, blank=True)
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name='+')
    count = models.PositiveIntegerField(default=1)
    users = models.JSONField(default=list, help_text='User names that met it')
    first_seen = models.DateTimeField(auto_now_add=True)
    last_seen = models.DateTimeField(auto_now=True)
    fixed_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ['-last_seen']


class UsageCount(models.Model):
    """How often a feature was used, per person and day: counts only, never what was written."""
    day = models.DateField(db_index=True)
    feature = models.CharField(max_length=60)
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='+')
    n = models.PositiveIntegerField(default=0)

    class Meta:
        unique_together = [('day', 'feature', 'user')]


class IntegrityCheck(models.Model):
    """A check of every stored file against the SHA-256 recorded when it was uploaded."""
    at = models.DateTimeField(auto_now_add=True)
    by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, related_name='+')
    checked = models.PositiveIntegerField(default=0)
    size = models.BigIntegerField(default=0)
    seconds = models.FloatField(default=0)
    problems = models.JSONField(default=list, help_text='[{kind, id, name, problem}]')

    class Meta:
        ordering = ['-at']


class ShareLink(models.Model):
    """A read-only link to one entry for someone without an account (a collaborator elsewhere). Only the token's
    SHA-256 is stored; it stops at its expiry date or when revoked."""
    experiment = models.ForeignKey(Experiment, on_delete=models.CASCADE, related_name='share_links')
    token_hash = models.CharField(max_length=64, unique=True)
    prefix = models.CharField(max_length=8)
    note = models.CharField(max_length=120, blank=True, help_text='Who it is for')
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name='+')
    created_at = models.DateTimeField(auto_now_add=True)
    expires_at = models.DateTimeField()
    revoked_at = models.DateTimeField(null=True, blank=True)
    views = models.PositiveIntegerField(default=0)
    last_viewed_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ['-created_at']


class PlateLayout(models.Model):
    """A plate layout kept for the next plates ("our MTT plate": blanks in column 1, controls in 12, three compounds in
    triplicate, doses 100 µM 1:2 across): the form of the plate view, applied to a new plate with one click."""
    project = models.ForeignKey(Project, on_delete=models.CASCADE, related_name='plate_layouts')
    name = models.CharField(max_length=120)
    form = models.JSONField(default=dict)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name='+')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['name']

    def __str__(self):
        return self.name


class LCMethod(models.Model):
    """An HPLC method, written down once (column, eluents, gradient, flow, detection) and linked to the runs that used
    it, so retention times and purities are compared only between runs of the same method."""
    project = models.ForeignKey(Project, on_delete=models.CASCADE, related_name='lc_methods')
    name = models.CharField(max_length=120)
    column = models.CharField(max_length=200, blank=True, help_text='C18, 150 × 4.6 mm, 5 µm')
    eluents = models.CharField(max_length=300, blank=True, help_text='A: water + 0.1 % HCOOH; B: MeCN')
    gradient = models.TextField(blank=True, help_text='5 → 95 % B in 20 min, hold 5 min')
    flow = models.CharField(max_length=40, blank=True, help_text='1.0 mL/min')
    temperature = models.CharField(max_length=40, blank=True)
    detection = models.CharField(max_length=120, blank=True, help_text='PDA 200–600 nm; 254 nm')
    injection = models.CharField(max_length=40, blank=True, help_text='10 µL')
    notes = models.TextField(blank=True)
    archived = models.BooleanField(default=False)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name='+')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['name']


class PlanCard(models.Model):
    """A planned experiment on the plan board: an idea, or a day of this week. Started, it becomes an entry with the
    plan written in."""
    project = models.ForeignKey(Project, on_delete=models.CASCADE, related_name='plan_cards')
    owner = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='+')
    title = models.CharField(max_length=300)
    plan = models.TextField(blank=True, help_text='What to do, as it goes into the entry')
    day = models.DateField(null=True, blank=True, help_text='The day it is planned for; empty: an idea, not yet planned')
    position = models.FloatField(default=0)
    template = models.ForeignKey('Template', on_delete=models.SET_NULL, null=True, blank=True, related_name='+')
    repeat_of = models.ForeignKey(Experiment, on_delete=models.SET_NULL, null=True, blank=True, related_name='+',
                                  help_text='Started as a repeat of this entry')
    entry = models.ForeignKey(Experiment, on_delete=models.SET_NULL, null=True, blank=True, related_name='plan_cards',
                              help_text='The entry it became')
    created_at = models.DateTimeField(auto_now_add=True)
    done_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ['day', 'position', 'id']


def knowledge_path(instance, filename):
    return f'knowledge/{uuid.uuid4().hex[:12]}/{os.path.basename(filename)}'


class KnowledgeDoc(models.Model):
    """A document of the lab's past work, added to the knowledge library: a group paper, a thesis chapter, an old
    procedure, notes. Its text is read on upload; an AI reading (optional, when the administrators turned it on) adds a
    summary and the procedures and compounds it describes, so newer entries are linked to it."""
    KINDS = [('paper', 'Paper'), ('thesis', 'Thesis or chapter'), ('procedure', 'Procedure'), ('notes', 'Notes'), ('other', 'Other')]
    project = models.ForeignKey(Project, on_delete=models.CASCADE, null=True, blank=True, related_name='knowledge',
                                help_text='Only for this project\'s members; empty: the whole lab (or the group, below)')
    group = models.ForeignKey('ResearchGroup', on_delete=models.SET_NULL, null=True, blank=True, related_name='knowledge',
                              help_text='Only for this research group (its library); empty: the whole lab')
    title = models.CharField(max_length=400)
    kind = models.CharField(max_length=12, choices=KINDS, default='paper')
    authors = models.CharField(max_length=400, blank=True)
    year = models.PositiveIntegerField(null=True, blank=True)
    doi = models.CharField(max_length=200, blank=True)
    file = models.FileField(upload_to=knowledge_path, max_length=500, blank=True)
    original_name = models.CharField(max_length=255, blank=True)
    size = models.BigIntegerField(default=0)
    sha256 = models.CharField(max_length=64, blank=True)
    text = models.TextField(blank=True, help_text='The words of the document, for search and linking')
    summary = models.TextField(blank=True)
    extracted = models.JSONField(default=dict, blank=True, help_text='{procedures: [{title, text, compounds: [{name, smiles, inchikey}], conditions, yield}], keywords}')
    status = models.CharField(max_length=12, default='stored', help_text='stored, reading (OCR), read, analysing, analysed, failed')
    error = models.TextField(blank=True)
    ocr_pages = models.PositiveIntegerField(default=0, help_text='Pages whose text came from OCR (scanned): less exact')
    analysed_by = models.CharField(max_length=60, blank=True, help_text='The AI model that read it')
    analysed_at = models.DateTimeField(null=True, blank=True)
    uploaded_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name='+')
    uploaded_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-year', 'title']


class KnownStructure(models.Model):
    """The lab's memory of what a compound's name means, for the names OPSIN cannot read (betalamic acid, BeetBlue,
    "3a"): set by a person who keeps the library, or read from a figure or looked up in PubChem and then accepted.
    Every procedure of the library that names the compound gets this structure, now and in documents read later."""
    SOURCES = [('person', 'Set by a person'), ('figure', 'Read from a figure'), ('pubchem', 'PubChem'), ('name', 'From its name (OPSIN)')]
    key = models.CharField(max_length=200, unique=True, help_text='The name in lower case, spaces squashed')
    name = models.CharField(max_length=200)
    smiles = models.TextField()
    inchikey = models.CharField(max_length=27, blank=True)
    source = models.CharField(max_length=10, choices=SOURCES, default='person')
    note = models.CharField(max_length=300, blank=True, help_text='Where it comes from: "Figure 1, page 2; mass matches the HRMS"')
    accepted = models.BooleanField(default=True, help_text='False: a suggestion (figure, PubChem) a person has not accepted yet')
    doc = models.ForeignKey(KnowledgeDoc, on_delete=models.SET_NULL, null=True, blank=True, related_name='+')
    picture = models.TextField(blank=True, help_text='For a structure read from a figure: the crop it was read from (data: URL)')
    set_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name='+')
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['name']

    @staticmethod
    def key_of(name):
        import re
        return re.sub(r'\s+', ' ', str(name or '')).strip().lower()[:200]
