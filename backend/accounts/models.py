from django.db import models
from django.utils import timezone


class LoginAttempt(models.Model):
    """A failed sign-in. Used to lock out password guessing (see accounts.security)."""

    username = models.CharField(max_length=254, db_index=True)  # as typed, lower-cased
    ip_address = models.CharField(max_length=45, blank=True, db_index=True)
    created_at = models.DateTimeField(default=timezone.now, db_index=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self):
        return f"{self.username} from {self.ip_address or '?'} at {self.created_at:%Y-%m-%d %H:%M}"
