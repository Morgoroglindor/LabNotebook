"""Who may see and change what: everything belongs to a project; viewers read, members write, owners also manage members."""
from rest_framework import permissions

from .models import Membership, Project

WRITE_ROLES = (Membership.OWNER, Membership.MEMBER)


def visible_projects(user):
    """The projects whose contents one may read: those one is a member of. Lab administrators too: they manage
    accounts and the server, not other people's research (they see the projects' names on the Accounts page)."""
    return Project.objects.filter(memberships__user=user)


def project_of(obj):
    if isinstance(obj, Project):
        return obj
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
        return role in WRITE_ROLES
