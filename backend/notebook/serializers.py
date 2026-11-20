from django.contrib.auth import get_user_model
from django.db.models import Count
from rest_framework import serializers

from .models import Dataset, Experiment, ExperimentVersion, Membership, Project, Sample

User = get_user_model()


class UserSerializer(serializers.ModelSerializer):
    name = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = ['id', 'username', 'name', 'is_staff']

    def get_name(self, u):
        return u.get_full_name() or u.username


class MembershipSerializer(serializers.ModelSerializer):
    user = UserSerializer(read_only=True)
    username = serializers.CharField(write_only=True)

    class Meta:
        model = Membership
        fields = ['id', 'user', 'username', 'role']


class ProjectSerializer(serializers.ModelSerializer):
    my_role = serializers.SerializerMethodField()
    experiment_count = serializers.IntegerField(read_only=True, default=0)
    sample_count = serializers.IntegerField(read_only=True, default=0)

    class Meta:
        model = Project
        fields = ['id', 'code', 'name', 'description', 'archived', 'created_at', 'my_role', 'experiment_count',
                  'sample_count']
        read_only_fields = ['created_at']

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
    dataset_count = serializers.IntegerField(read_only=True, default=0)

    class Meta:
        model = Sample
        fields = ['id', 'code', 'project', 'experiment', 'experiment_code', 'number', 'name', 'smiles', 'inchikey',
                  'notes', 'created_at', 'dataset_count']
        read_only_fields = ['number', 'created_at']

    def get_experiment_code(self, s):
        return s.experiment.code if s.experiment_id else None

    def validate(self, data):
        exp = data.get('experiment') or getattr(self.instance, 'experiment', None)
        project = data.get('project') or getattr(self.instance, 'project', None)
        if exp and project and exp.project_id != project.id:
            raise serializers.ValidationError('The experiment belongs to another project.')
        return data


class ExperimentListSerializer(serializers.ModelSerializer):
    code = serializers.CharField(read_only=True)
    created_by = UserSerializer(read_only=True)

    class Meta:
        model = Experiment
        fields = ['id', 'code', 'project', 'number', 'title', 'status', 'version', 'created_by', 'created_at',
                  'updated_at']


class ExperimentSerializer(ExperimentListSerializer):
    samples = serializers.SerializerMethodField()
    project_code = serializers.CharField(source='project.code', read_only=True)
    base_version = serializers.IntegerField(write_only=True, required=False,
                                            help_text='The version the edit started from; a newer one means a conflict')

    class Meta(ExperimentListSerializer.Meta):
        fields = ExperimentListSerializer.Meta.fields + ['project_code', 'body', 'drawing', 'smiles', 'inchikeys', 'stoich',
                                                         'samples', 'base_version']
        read_only_fields = ['number', 'version', 'created_at', 'updated_at']

    def get_samples(self, exp):
        qs = exp.samples.select_related('project', 'experiment__project').annotate(dataset_count=Count('datasets'))
        return SampleSerializer(qs, many=True).data


class ExperimentVersionSerializer(serializers.ModelSerializer):
    saved_by = UserSerializer(read_only=True)

    class Meta:
        model = ExperimentVersion
        fields = ['id', 'version', 'title', 'status', 'body', 'drawing', 'smiles', 'stoich', 'saved_by', 'saved_at']


class DatasetListSerializer(serializers.ModelSerializer):
    uploaded_by = UserSerializer(read_only=True)
    sample_code = serializers.CharField(source='sample.code', read_only=True)
    technique_label = serializers.CharField(source='get_technique_display', read_only=True)

    class Meta:
        model = Dataset
        fields = ['id', 'sample', 'sample_code', 'original_name', 'size', 'sha256', 'technique', 'technique_label',
                  'reader', 'status', 'error', 'summary', 'notes', 'uploaded_by', 'uploaded_at']
        read_only_fields = fields


class DatasetSerializer(DatasetListSerializer):
    class Meta(DatasetListSerializer.Meta):
        fields = DatasetListSerializer.Meta.fields + ['preview']
        read_only_fields = fields
