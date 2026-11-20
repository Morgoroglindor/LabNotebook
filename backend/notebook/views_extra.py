"""Feedback from testers (the 💬 button) and demo projects for new people."""
from django.contrib.auth.models import User
from django.utils import timezone
from rest_framework import viewsets
from rest_framework.decorators import action, api_view
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response

from .demo import make_demo_project
from .models import Feedback, audit, notify


def _feedback(f):
    return dict(id=f.id, text=f.text, page=f.page, user_agent=f.user_agent, screen=f.screen, created_at=f.created_at,
                user=f.user and dict(id=f.user.id, username=f.user.username, name=f.user.get_full_name() or f.user.username),
                done_at=f.done_at, done_by=f.done_by and (f.done_by.get_full_name() or f.done_by.username), note=f.note)


class FeedbackViewSet(viewsets.ViewSet):
    """POST /api/feedback/ (anyone logged in); GET lists all (administrators) or your own; POST <id>/done/."""

    def list(self, request):
        qs = Feedback.objects.select_related('user', 'done_by')
        if not request.user.is_staff:
            qs = qs.filter(user=request.user)
        return Response([_feedback(f) for f in qs[:500]])

    def create(self, request):
        if request.auth is not None:
            raise PermissionDenied('Send feedback from the notebook page.')
        text = (request.data.get('text') or '').strip()
        if not text:
            raise ValidationError({'text': 'Write what you noticed.'})
        f = Feedback.objects.create(user=request.user, text=text[:5000], page=(request.data.get('page') or '')[:500],
                                    user_agent=request.META.get('HTTP_USER_AGENT', '')[:400],
                                    screen=(request.data.get('screen') or '')[:40])
        who = request.user.get_full_name() or request.user.username
        for admin in User.objects.filter(is_staff=True, is_active=True):
            notify(admin, request.user, 'feedback', f'{who} sent feedback: {text[:120]}')
        return Response(_feedback(f), status=201)

    @action(detail=True, methods=['post'])
    def done(self, request, pk=None):
        if not request.user.is_staff:
            raise PermissionDenied('For lab administrators.')
        f = Feedback.objects.filter(pk=pk).first()
        if f is None:
            raise ValidationError({'detail': 'No such feedback.'})
        undo = request.data.get('undo')
        f.done_at, f.done_by = (None, None) if undo else (timezone.now(), request.user)
        if 'note' in request.data:
            f.note = (request.data.get('note') or '')[:5000]
        f.save()
        if not undo and f.user_id and f.user_id != request.user.id:
            notify(f.user, request.user, 'feedback-done', f'Your feedback was dealt with: {f.note[:120] or f.text[:120]}')
        return Response(_feedback(f))


@api_view(['POST'])
def demo_project(request):
    """A demo project for you (anyone), or for another account (administrators: {"user": id})."""
    if request.auth is not None:
        raise PermissionDenied('Make demo projects on the notebook page.')
    user = request.user
    if request.data.get('user'):
        if not request.user.is_staff:
            raise PermissionDenied('For lab administrators.')
        user = User.objects.filter(pk=request.data['user']).first()
        if user is None:
            raise ValidationError({'user': 'No such account.'})
    project, _ = make_demo_project(user)
    if user != request.user:
        audit(request.user, 'demo project given', project=project, to=user.username)
    return Response(dict(id=project.id, code=project.code, name=project.name), status=201)
