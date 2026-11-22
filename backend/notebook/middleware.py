"""An account past its end date (a visitor after their last day) is logged out at its next request, so an open session
does not outlive the date (login refuses it from then on, and its access keys stop)."""
from django.contrib.auth import logout


class AccountEndMiddleware:
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        user = getattr(request, 'user', None)
        if user is not None and user.is_authenticated:
            from .models import account_ended
            if account_ended(user):
                logout(request)
        return self.get_response(request)
