"""Who may see and change what: everything belongs to a project; viewers read, members write, owners also manage members."""
from rest_framework import permissions

from django.db.models import Q

from .models import Membership, Project, group_of, reads_all

WRITE_ROLES = (Membership.OWNER, Membership.MEMBER)


def visible_projects(user):
    """The projects whose contents one may read: those one is a member of. Lab administrators too: they manage
    accounts and the server, not other people's research (they see the projects' names on the Accounts page). A PI
    and a postdoc read every project of their research group (all of the lab when they are in none, and the projects in
    no group), to follow the group's work (writing only where a member)."""
    if reads_all(user):
        g = group_of(user)
        if g is None:
            return Project.objects.all()
        return Project.objects.filter(Q(group_id=g) | Q(group__isnull=True) | Q(memberships__user=user)).distinct()
    return Project.objects.filter(memberships__user=user)


def project_of(obj):
    if isinstance(obj, Project):
        return obj
    if hasattr(obj, 'owner_project'):                         # a data file: its entry's project
        return obj.owner_project
    if hasattr(obj, 'project'):
        return obj.project
    if hasattr(obj, 'sample'):
        return obj.sample.project
    if hasattr(obj, 'experiment'):
        return obj.experiment.project
    raise TypeError(f'No project for {obj!r}')


def can_write(user, project):
    return project.role_of(user) in WRITE_ROLES


class ProjectRole(permissions.BasePermission):
    """Logged in; then read for any member of the object's project, write for owners and members."""

    def has_permission(self, request, view):
        return bool(request.user and request.user.is_authenticated)

    def has_object_permission(self, request, view, obj):
        role = project_of(obj).role_of(request.user)
        if role is None:
            return False
        if request.method in permissions.SAFE_METHODS:
            return True
        if getattr(view, 'action', None) == 'witness' and reads_all(request.user):
            return True                                           # a PI or postdoc approves where they read
        return role in WRITE_ROLES
