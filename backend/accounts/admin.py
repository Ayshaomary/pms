from django.contrib import admin

from .models import LoginAttempt


@admin.register(LoginAttempt)
class LoginAttemptAdmin(admin.ModelAdmin):
    """Failed sign-ins. Delete an account's rows to unlock it early."""

    list_display = ["username", "ip_address", "created_at"]
    list_filter = ["created_at"]
    search_fields = ["username", "ip_address"]
    readonly_fields = ["username", "ip_address", "created_at"]

    def has_add_permission(self, request):
        return False
