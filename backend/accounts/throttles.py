from rest_framework.permissions import SAFE_METHODS
from rest_framework.throttling import AnonRateThrottle, ScopedRateThrottle, UserRateThrottle

from .security import client_ip


class _ClientIdentMixin:
    """Identify anonymous clients the same way the login lockout does (honours TRUSTED_PROXY_COUNT)."""

    def get_ident(self, request):
        return client_ip(request) or super().get_ident(request)


class AnonThrottle(_ClientIdentMixin, AnonRateThrottle):
    pass


class UserThrottle(_ClientIdentMixin, UserRateThrottle):
    pass


class WriteScopedThrottle(_ClientIdentMixin, ScopedRateThrottle):
    """ScopedRateThrottle that only counts writes: listing invitations doesn't use up the invite budget."""

    def allow_request(self, request, view):
        if request.method in SAFE_METHODS:
            return True
        return super().allow_request(request, view)
