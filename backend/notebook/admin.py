"""The admin site (/admin/) is where a lab administrator creates accounts and fixes things by hand."""
from django.contrib import admin

from .models import Addendum, Attachment, AuditEvent, Dataset, Experiment, ExperimentVersion, Membership, Project, Sample


class MembershipInline(admin.TabularInline):
    model = Membership
    extra = 1


@admin.register(Project)
class ProjectAdmin(admin.ModelAdmin):
    list_display = ['code', 'name', 'archived', 'created_at']
    search_fields = ['code', 'name']
    inlines = [MembershipInline]

    def save_model(self, request, obj, form, change):
        if not change:
            obj.created_by = request.user
        super().save_model(request, obj, form, change)

    def get_exclude(self, request, obj=None):
        return ['created_by']


@admin.register(Experiment)
class ExperimentAdmin(admin.ModelAdmin):
    list_display = ['code', 'title', 'status', 'version', 'created_by', 'updated_at']
    list_filter = ['project', 'status']
    search_fields = ['title', 'smiles']
    readonly_fields = ['version', 'created_by', 'created_at', 'updated_at']


@admin.register(ExperimentVersion)
class ExperimentVersionAdmin(admin.ModelAdmin):
    list_display = ['experiment', 'version', 'saved_by', 'saved_at']
    readonly_fields = [f.name for f in ExperimentVersion._meta.fields]

    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False

    def has_delete_permission(self, request, obj=None):
        return False


@admin.register(Sample)
class SampleAdmin(admin.ModelAdmin):
    list_display = ['code', 'name', 'project', 'experiment', 'created_at']
    list_filter = ['project']
    search_fields = ['name', 'smiles', 'inchikey']


@admin.register(Dataset)
class DatasetAdmin(admin.ModelAdmin):
    list_display = ['original_name', 'sample', 'technique', 'status', 'uploaded_by', 'uploaded_at']
    list_filter = ['technique', 'status']
    search_fields = ['original_name', 'sha256']
    readonly_fields = ['sha256', 'size', 'reader', 'uploaded_by', 'uploaded_at']


class ReadOnlyAdmin(admin.ModelAdmin):
    """Records that are never changed or deleted by hand: shown, nothing else."""
    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False

    def has_delete_permission(self, request, obj=None):
        return False


@admin.register(AuditEvent)
class AuditEventAdmin(ReadOnlyAdmin):
    list_display = ['at', 'user', 'action', 'project', 'experiment', 'sample', 'dataset', 'version']
    list_filter = ['action', 'project']
    search_fields = ['action', 'detail']


@admin.register(Attachment)
class AttachmentAdmin(ReadOnlyAdmin):
    list_display = ['original_name', 'experiment', 'size', 'uploaded_by', 'uploaded_at']
    search_fields = ['original_name', 'sha256']


@admin.register(Addendum)
class AddendumAdmin(ReadOnlyAdmin):
    list_display = ['experiment', 'author', 'created_at']
