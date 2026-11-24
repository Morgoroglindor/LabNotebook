"""The admin site (/admin/): for looking at the records and managing user accounts (Django's own Users page).

The notebook's records are shown read-only here: a change made on this site would bypass the versions and the
history that every change in the notebook gets (and could alter a signed entry). Changes are made in the notebook
itself; accounts on its Accounts page.
"""
from django.contrib import admin

from .models import Addendum, Attachment, AuditEvent, Dataset, Experiment, ExperimentVersion, Membership, Project, Sample


class ReadOnly:
    """Shown, nothing else: no adding, changing or deleting by hand."""
    def has_add_permission(self, request, obj=None):
        return False

    def has_change_permission(self, request, obj=None):
        return False

    def has_delete_permission(self, request, obj=None):
        return False


class ReadOnlyAdmin(ReadOnly, admin.ModelAdmin):
    pass


class MembershipInline(ReadOnly, admin.TabularInline):
    model = Membership
    extra = 0


@admin.register(Project)
class ProjectAdmin(ReadOnlyAdmin):
    list_display = ['code', 'name', 'archived', 'created_at']
    search_fields = ['code', 'name']
    inlines = [MembershipInline]


@admin.register(Experiment)
class ExperimentAdmin(ReadOnlyAdmin):
    list_display = ['code', 'title', 'status', 'version', 'created_by', 'updated_at', 'signed_at']
    list_filter = ['project', 'status']
    search_fields = ['title', 'smiles']


@admin.register(ExperimentVersion)
class ExperimentVersionAdmin(ReadOnlyAdmin):
    list_display = ['experiment', 'version', 'saved_by', 'saved_at']


@admin.register(Sample)
class SampleAdmin(ReadOnlyAdmin):
    list_display = ['code', 'name', 'project', 'experiment', 'created_at']
    list_filter = ['project']
    search_fields = ['name', 'smiles', 'inchikey']


@admin.register(Dataset)
class DatasetAdmin(ReadOnlyAdmin):
    list_display = ['original_name', 'experiment', 'sample', 'technique', 'status', 'uploaded_by', 'uploaded_at']
    list_filter = ['technique', 'status']
    search_fields = ['original_name', 'sha256']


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
