"""Brute-force protection for sign-in.

Every failed sign-in (API or /admin) is stored as a LoginAttempt. Within a sliding window
(LOGIN_LOCKOUT["window_minutes"]) sign-in is refused when there have been too many failures

- for one account from one IP address   (per_account_ip): stops a single attacker quickly;
- for one account from anywhere          (per_account):    stops a distributed attack on one user;
- from one IP address for any account    (per_ip):         stops password spraying.

A refused attempt is not checked against the password at all, so guessing gets nowhere while
locked. Failures age out on their own; a successful sign-in clears that account's failures.
Unknown usernames are counted the same way as real ones, so lockout doesn't reveal which exist.
"""

from datetime import timedelta
from math import ceil

from django.conf import settings
from django.contrib.auth.backends import ModelBackend
from django.contrib.auth.signals import user_logged_in, user_login_failed
from django.dispatch import receiver
from django.utils import timezone

from .models import LoginAttempt

DEFAULTS = {"window_minutes": 15, "per_account_ip": 5, "per_account": 20, "per_ip": 50}


def _config():
    return {**DEFAULTS, **getattr(settings, "LOGIN_LOCKOUT", {})}


def client_ip(request):
    """The client's address. X-Forwarded-For is trusted only behind TRUSTED_PROXY_COUNT proxies."""
    if request is None:
        return ""
    remote = request.META.get("REMOTE_ADDR", "") or ""
    hops = getattr(settings, "TRUSTED_PROXY_COUNT", 0)
    if hops:
        forwarded = [p.strip() for p in request.META.get("HTTP_X_FORWARDED_FOR", "").split(",") if p.strip()]
        if len(forwarded) >= hops:
            return forwarded[-hops][:45]
    return remote[:45]


def _norm(username):
    return (username or "").strip().lower()[:254]


def lockout_seconds(username, ip):
    """Seconds until sign-in is allowed again for this username / IP, or 0 if it isn't locked."""
    cfg = _config()
    window = timedelta(minutes=cfg["window_minutes"])
    now = timezone.now()
    recent = LoginAttempt.objects.filter(created_at__gte=now - window)
    username = _norm(username)
    checks = [
        (recent.filter(username=username, ip_address=ip), cfg["per_account_ip"]),
        (recent.filter(username=username), cfg["per_account"]),
    ]
    if ip:
        checks.append((recent.filter(ip_address=ip), cfg["per_ip"]))
    wait = 0
    for qs, limit in checks:
        if not limit:
            continue
        # The limit-th most recent failure decides when the count drops below the limit again.
        times = list(qs.order_by("-created_at").values_list("created_at", flat=True)[limit - 1:limit])
        if times:
            wait = max(wait, ceil((times[0] + window - now).total_seconds()))
    return max(wait, 0)


def locked_message(seconds):
    minutes = max(1, ceil(seconds / 60))
    return (f"Too many failed sign-in attempts. Try again in {minutes} minute{'s' if minutes != 1 else ''}, "
            "or ask an administrator to unlock the account.")


@receiver(user_login_failed)
def _record_failure(sender, credentials, request=None, **kwargs):
    if request is not None and getattr(request, "_login_locked", False):
        return  # refused without checking the password; don't let a locked attacker grow the table
    LoginAttempt.objects.create(username=_norm(credentials.get("username")), ip_address=client_ip(request))
    # Keep the table small: nothing older than a day is needed.
    LoginAttempt.objects.filter(created_at__lt=timezone.now() - timedelta(days=1)).delete()


@receiver(user_logged_in)
def _clear_failures(sender, request, user, **kwargs):
    LoginAttempt.objects.filter(username=_norm(user.get_username())).delete()


class LockoutModelBackend(ModelBackend):
    """ModelBackend that refuses to check passwords while a username / IP is locked out.

    Covers every sign-in path that uses authenticate(), including the Django admin.
    """

    def authenticate(self, request, username=None, password=None, **kwargs):
        if username is None:
            username = kwargs.get(self._username_field())
        if lockout_seconds(username, client_ip(request)):
            if request is not None:
                request._login_locked = True
            return None
        return super().authenticate(request, username=username, password=password, **kwargs)

    @staticmethod
    def _username_field():
        from django.contrib.auth import get_user_model
        return get_user_model().USERNAME_FIELD
