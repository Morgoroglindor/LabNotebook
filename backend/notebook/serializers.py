import re
from django.contrib.auth import get_user_model
from django.db.models import Count
from rest_framework import serializers

from .models import (Addendum, Attachment, AuditEvent, Dataset, Experiment, ExperimentType, ExperimentVersion, Membership,
                     Project, ResultRow, Sample)

User = get_user_model()


class UserSerializer(serializers.ModelSerializer):
    name = serializers.SerializerMethodField()
    category = serializers.SerializerMethodField()
    group = serializers.SerializerMethodField()
    group_name = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = ['id', 'username', 'name', 'is_staff', 'category', 'group', 'group_name']

    def get_name(self, u):
        return u.get_full_name() or u.username

    def get_category(self, u):
        from .models import category_of
        return category_of(u)

    def get_group(self, u):
        from .models import group_of
        return group_of(u)

    def get_group_name(self, u):
        g = getattr(getattr(u, 'profile', None), 'group', None)
        return g.name if g else None


class MembershipSerializer(serializers.ModelSerializer):
    user = UserSerializer(read_only=True)
    username = serializers.CharField(write_only=True)

    class Meta:
        model = Membership
        fields = ['id', 'user', 'username', 'role']


class ProjectSerializer(serializers.ModelSerializer):
    my_role = serializers.SerializerMethodField()
    group_name = serializers.CharField(source='group.name', read_only=True, default=None)
    experiment_count = serializers.IntegerField(read_only=True, default=0)
    sample_count = serializers.IntegerField(read_only=True, default=0)

    class Meta:
        model = Project
        fields = ['id', 'code', 'name', 'description', 'archived', 'created_at', 'my_role', 'experiment_count',
                  'sample_count', 'group', 'group_name']
        read_only_fields = ['created_at', 'group']

    def get_my_role(self, p):
        return p.role_of(self.context['request'].user)

    def validate_code(self, v):
        v = v.strip().upper()
        if not v.replace('-', '').isalnum():
            raise serializers.ValidationError('Letters and digits only, e.g. AB')
        return v


class SampleSerializer(serializers.ModelSerializer):
    code = serializers.CharField(read_only=True)
    experiment_code = serializers.SerializerMethodField()
    parent_code = serializers.SerializerMethodField()
    dataset_count = serializers.IntegerField(read_only=True, default=0)

    class Meta:
        model = Sample
        fields = ['id', 'code', 'project', 'experiment', 'experiment_code', 'number', 'name', 'smiles', 'inchikey',
                  'notes', 'location', 'amount', 'appearance', 'created_at', 'dataset_count', 'parent', 'parent_code']
        read_only_fields = ['number', 'created_at']

    def get_experiment_code(self, s):
        return s.experiment.code if s.experiment_id else None

    def get_parent_code(self, s):
        return s.parent.code if s.parent_id else None

    def validate(self, data):
        exp = data.get('experiment') or getattr(self.instance, 'experiment', None)
        project = data.get('project') or getattr(self.instance, 'project', None)
        if exp and project and exp.project_id != project.id:
            raise serializers.ValidationError('The experiment belongs to another project.')
        parent = data.get('parent')
        if parent is not None:
            if project and parent.project_id != project.id:
                raise serializers.ValidationError({'parent': 'The sample it was made from must be in the same project.'})
            p, seen = parent, set()
            while p is not None and p.pk not in seen:                     # no sample made from itself, however far back
                if self.instance and p.pk == self.instance.pk:
                    raise serializers.ValidationError({'parent': 'A sample cannot be made from itself or its own products.'})
                seen.add(p.pk)
                p = p.parent
        return data


class ExperimentListSerializer(serializers.ModelSerializer):
    code = serializers.CharField(read_only=True)
    created_by = UserSerializer(read_only=True)
    signed_by = UserSerializer(read_only=True)
    witnessed_by = UserSerializer(read_only=True)
    locked = serializers.BooleanField(read_only=True)
    sample_count = serializers.IntegerField(read_only=True, default=0)
    attachment_count = serializers.IntegerField(read_only=True, default=0)
    repeat_of_code = serializers.SerializerMethodField()
    type_name = serializers.CharField(source='type.name', read_only=True, default='')
    type_icon = serializers.CharField(source='type.icon', read_only=True, default='')

    class Meta:
        model = Experiment
        fields = ['id', 'code', 'project', 'number', 'title', 'status', 'version', 'created_by', 'created_at',
                  'updated_at', 'signed_by', 'signed_at', 'witnessed_by', 'witnessed_at', 'locked', 'sample_count',
                  'attachment_count', 'repeat_of', 'repeat_of_code', 'type', 'type_name', 'type_icon']
        read_only_fields = ['signed_at', 'witnessed_at', 'repeat_of']

    def get_repeat_of_code(self, e):
        return e.repeat_of.code if e.repeat_of_id else None


class AttachmentSerializer(serializers.ModelSerializer):
    uploaded_by = UserSerializer(read_only=True)
    is_image = serializers.BooleanField(read_only=True)

    class Meta:
        model = Attachment
        fields = ['id', 'experiment', 'original_name', 'content_type', 'size', 'sha256', 'is_image', 'uploaded_by',
                  'uploaded_at']
        read_only_fields = fields


class AddendumSerializer(serializers.ModelSerializer):
    author = UserSerializer(read_only=True)

    class Meta:
        model = Addendum
        fields = ['id', 'body', 'author', 'created_at']
        read_only_fields = fields


class ExperimentSerializer(ExperimentListSerializer):
    samples = serializers.SerializerMethodField()
    attachments = AttachmentSerializer(many=True, read_only=True)
    addenda = AddendumSerializer(many=True, read_only=True)
    project_code = serializers.CharField(source='project.code', read_only=True)
    type_detail = serializers.SerializerMethodField()
    base_version = serializers.IntegerField(write_only=True, required=False,
                                            help_text='The version the edit started from; a newer one means a conflict')

    class Meta(ExperimentListSerializer.Meta):
        fields = ExperimentListSerializer.Meta.fields + ['project_code', 'body', 'drawing', 'smiles', 'inchikeys', 'stoich',
                                                         'procedure', 'molecules', 'conditions', 'archive_sha256',
                                                         'samples', 'attachments', 'addenda', 'base_version', 'type_detail']
        # repeat_of is set by "Repeat" only: pointing it at any entry would show that entry's title to someone outside its project
        read_only_fields = ['number', 'version', 'created_at', 'updated_at', 'signed_at', 'witnessed_at', 'archive_sha256', 'repeat_of']

    def get_type_detail(self, exp):
        t = exp.type
        return ExperimentTypeSerializer(t).data if t else None

    def validate_type(self, t):
        exp = self.instance
        if t is not None and t.project_id and exp is not None and t.project_id != exp.project_id:
            raise serializers.ValidationError('That type belongs to another project.')
        return t

    def get_samples(self, exp):
        qs = exp.samples.select_related('project', 'experiment__project').annotate(dataset_count=Count('datasets'))
        return SampleSerializer(qs, many=True).data


class ExperimentVersionSerializer(serializers.ModelSerializer):
    saved_by = UserSerializer(read_only=True)

    class Meta:
        model = ExperimentVersion
        fields = ['id', 'version', 'title', 'status', 'body', 'drawing', 'smiles', 'stoich', 'procedure', 'conditions',
                  'saved_by', 'saved_at', 'changes']


class DatasetListSerializer(serializers.ModelSerializer):
    uploaded_by = UserSerializer(read_only=True)
    sample_code = serializers.CharField(source='sample.code', read_only=True, default=None)
    experiment = serializers.SerializerMethodField()
    experiment_code = serializers.SerializerMethodField()
    label = serializers.CharField(read_only=True)
    technique_label = serializers.CharField(source='get_technique_display', read_only=True)
    method_name = serializers.CharField(source='method.name', read_only=True, default=None)

    class Meta:
        model = Dataset
        fields = ['id', 'project', 'experiment', 'experiment_code', 'label', 'sample', 'sample_code', 'original_name', 'size', 'sha256', 'technique', 'technique_label',
                  'reader', 'status', 'error', 'summary', 'notes', 'uploaded_by', 'uploaded_at', 'method', 'method_name']
        read_only_fields = fields

    def get_experiment(self, d):
        e = d.owner_experiment
        return e.pk if e else None

    def get_experiment_code(self, d):
        e = d.owner_experiment
        return e.code if e else None


class DatasetSerializer(DatasetListSerializer):
    class Meta(DatasetListSerializer.Meta):
        fields = DatasetListSerializer.Meta.fields + ['preview', 'analysis']
        read_only_fields = fields


class AuditEventSerializer(serializers.ModelSerializer):
    """One line of the history, with the codes of what it concerns (so it reads without more requests)."""
    user = UserSerializer(read_only=True)
    experiment_code = serializers.SerializerMethodField()
    sample_code = serializers.SerializerMethodField()
    dataset_name = serializers.SerializerMethodField()

    class Meta:
        model = AuditEvent
        fields = ['id', 'at', 'user', 'action', 'experiment', 'experiment_code', 'sample', 'sample_code', 'dataset',
                  'dataset_name', 'attachment', 'version', 'detail']
        read_only_fields = fields

    def get_experiment_code(self, e):
        return e.experiment.code if e.experiment_id else None

    def get_sample_code(self, e):
        return e.sample.code if e.sample_id else None

    def get_dataset_name(self, e):
        return e.dataset.original_name if e.dataset_id else None


class ExperimentTypeSerializer(serializers.ModelSerializer):
    """An experiment type: its sections, starting headings and results columns (see models.ExperimentType)."""
    entry_count = serializers.IntegerField(read_only=True, default=None)

    class Meta:
        model = ExperimentType
        fields = ['id', 'name', 'icon', 'description', 'project', 'sections', 'headings', 'columns', 'conditions', 'key',
                  'archived', 'entry_count']
        read_only_fields = ['key']

    def validate_conditions(self, v):
        if not isinstance(v, list) or len(v) > 20:
            raise serializers.ValidationError('A list of up to 20 fields.')
        out, seen = [], set()
        for c in v:
            label = str((c or {}).get('label', '')).strip()[:40] if isinstance(c, dict) else ''
            if not label:
                continue
            key = str(c.get('key') or '').strip()[:30] or re.sub(r'[^a-z0-9]+', '_', label.lower()).strip('_')[:30] or 'field'
            while key in seen:
                key += '_'
            seen.add(key)
            out.append(dict(key=key, label=label, placeholder=str(c.get('placeholder', '')).strip()[:80]))
        return out

    def validate_sections(self, v):
        if not isinstance(v, list) or any(x not in ExperimentType.SECTIONS for x in v):
            raise serializers.ValidationError(f'Sections are some of {", ".join(ExperimentType.SECTIONS)}.')
        return list(dict.fromkeys(v))

    def validate_headings(self, v):
        if not isinstance(v, list) or any(not isinstance(x, str) for x in v):
            raise serializers.ValidationError('A list of headings.')
        return [x.strip()[:80] for x in v if x.strip()][:20]

    def validate_columns(self, v):
        import re
        if not isinstance(v, list):
            raise serializers.ValidationError('A list of columns.')
        out, keys = [], set()
        for c in v[:30]:
            label = str((c or {}).get('label', '')).strip()[:60]
            if not label:
                continue
            key = str(c.get('key') or re.sub(r'[^a-z0-9]+', '_', label.lower()).strip('_') or 'col')[:30]
            while key in keys:
                key += '_'
            keys.add(key)
            out.append(dict(key=key, label=label, unit=str(c.get('unit', '')).strip()[:30],
                            kind='number' if c.get('kind') == 'number' else 'text'))
        return out


class ResultRowSerializer(serializers.ModelSerializer):
    experiment_code = serializers.CharField(source='experiment.code', read_only=True, default=None)
    sample_code = serializers.CharField(source='sample.code', read_only=True, default=None)
    created_by = UserSerializer(read_only=True)
    locked = serializers.BooleanField(read_only=True)

    class Meta:
        model = ResultRow
        fields = ['id', 'project', 'type', 'experiment', 'experiment_code', 'sample', 'sample_code', 'dataset', 'values',
                  'note', 'created_by', 'created_at', 'updated_at', 'locked']
        read_only_fields = ['project', 'created_at', 'updated_at']
