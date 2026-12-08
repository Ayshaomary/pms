from datetime import timedelta

from django.contrib.auth import get_user_model
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from .models import LoginAttempt

User = get_user_model()
PASSWORD = "Str0ng-pass-99"
LOCMEM = {"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache", "LOCATION": "throttle-tests"}}


class LoginLockoutTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user("amina", "amina@example.com", PASSWORD)

    def login(self, username="amina", password=PASSWORD, ip="10.0.0.1", client=None):
        return (client or APIClient()).post("/api/auth/login/", {"username": username, "password": password},
                                            format="json", REMOTE_ADDR=ip)

    def fail(self, n, **kw):
        for _ in range(n):
            self.assertEqual(self.login(password="wrong-password", **kw).status_code, 400)

    def test_locks_account_after_five_failures_even_with_right_password(self):
        self.fail(5)
        r = self.login()
        self.assertEqual(r.status_code, 429)
        self.assertIn("Too many failed sign-in attempts", r.json()["detail"])
        self.assertGreater(int(r["Retry-After"]), 0)
        # Refused attempts aren't recorded, so an attacker can't extend or flood the table.
        self.login(password="wrong-password")
        self.assertEqual(LoginAttempt.objects.count(), 5)

    def test_lock_is_per_address_until_the_account_wide_limit(self):
        self.fail(5, ip="10.0.0.1")
        self.assertEqual(self.login(ip="10.0.0.2").status_code, 200)  # the real user elsewhere still gets in

    def test_distributed_guessing_locks_the_account(self):
        for i in range(20):
            self.login(password="wrong-password", ip=f"10.0.1.{i}")
        self.assertEqual(self.login(ip="10.9.9.9").status_code, 429)

    def test_password_spraying_from_one_address_is_blocked(self):
        for i in range(50):
            self.login(username=f"user{i}", password="wrong-password", ip="10.0.0.7")
        self.assertEqual(self.login(ip="10.0.0.7").status_code, 429)

    def test_email_sign_in_counts_against_the_same_account(self):
        self.fail(3, username="amina")
        self.fail(2, username="AMINA@example.com")
        self.assertEqual(self.login().status_code, 429)

    def test_unknown_usernames_lock_the_same_way(self):
        """Lockout doesn't reveal whether an account exists."""
        self.fail(5, username="nobody")
        self.assertEqual(self.login(username="nobody").status_code, 429)

    def test_lock_expires_and_success_clears_failures(self):
        self.fail(5)
        LoginAttempt.objects.update(created_at=timezone.now() - timedelta(minutes=16))
        self.assertEqual(self.login().status_code, 200)
        self.assertFalse(LoginAttempt.objects.filter(username="amina").exists())

    def test_admin_sign_in_is_locked_too(self):
        User.objects.filter(pk=self.user.pk).update(is_staff=True, is_superuser=True)
        self.fail(5)
        r = self.client.post("/admin/login/?next=/admin/", {"username": "amina", "password": PASSWORD},
                             REMOTE_ADDR="10.0.0.1")
        self.assertEqual(r.status_code, 200)  # the form again, not a redirect into the admin
        self.assertNotIn("_auth_user_id", self.client.session)

    def test_forwarded_for_is_ignored_unless_a_proxy_is_trusted(self):
        """A client can't dodge the per-address lock by inventing X-Forwarded-For values."""
        for i in range(5):
            APIClient().post("/api/auth/login/", {"username": "amina", "password": "wrong-password"}, format="json",
                             REMOTE_ADDR="10.0.0.1", HTTP_X_FORWARDED_FOR=f"1.2.3.{i}")
        self.assertEqual(self.login(ip="10.0.0.1").status_code, 429)

    @override_settings(TRUSTED_PROXY_COUNT=1)
    def test_behind_a_trusted_proxy_the_forwarded_client_address_is_used(self):
        def via_proxy(client_ip, password):
            return APIClient().post("/api/auth/login/", {"username": "amina", "password": password}, format="json",
                                    REMOTE_ADDR="127.0.0.1", HTTP_X_FORWARDED_FOR=f"6.6.6.6, {client_ip}")
        for _ in range(5):
            via_proxy("10.0.0.1", "wrong-password")
        self.assertEqual(via_proxy("10.0.0.1", PASSWORD).status_code, 429)
        self.assertEqual(via_proxy("10.0.0.2", PASSWORD).status_code, 200)  # not everyone behind nginx


class CsrfOnSignInTests(TestCase):
    def test_login_and_register_need_the_csrf_token(self):
        User.objects.create_user("amina", "amina@example.com", PASSWORD)
        c = APIClient(enforce_csrf_checks=True)
        body = {"username": "amina", "password": PASSWORD}
        self.assertEqual(c.post("/api/auth/login/", body, format="json").status_code, 403)
        r = c.post("/api/auth/register/", {"username": "zed", "email": "z@example.com", "password": PASSWORD},
                   format="json")
        self.assertEqual(r.status_code, 403)

        c.get("/api/auth/csrf/")
        token = c.cookies["csrftoken"].value
        self.assertEqual(c.post("/api/auth/login/", body, format="json", HTTP_X_CSRFTOKEN=token).status_code, 200)


class PasswordPolicyTests(TestCase):
    def test_short_passwords_are_rejected(self):
        r = APIClient().post("/api/auth/register/", {"username": "zed", "email": "z@example.com",
                                                     "password": "Ab1-xyz9"}, format="json")
        self.assertEqual(r.status_code, 400)
        self.assertIn("password", str(r.json()).lower())


@override_settings(CACHES=LOCMEM)
class RateLimitTests(TestCase):
    def setUp(self):
        from django.core.cache import cache
        cache.clear()

    def test_guessing_the_current_password_is_rate_limited(self):
        user = User.objects.create_user("amina", "amina@example.com", PASSWORD)
        c = APIClient()
        c.force_authenticate(user)
        codes = [c.post("/api/auth/password/", {"current_password": "guess", "new_password": "N3w-pass-123"},
                        format="json").status_code for _ in range(11)]
        self.assertEqual(codes[:10], [400] * 10)
        self.assertEqual(codes[10], 429)

    def test_registration_is_rate_limited_per_address(self):
        codes = []
        for i in range(21):
            r = APIClient().post("/api/auth/register/", {"username": f"u{i}", "email": f"u{i}@example.com",
                                                         "password": PASSWORD}, format="json",
                                 REMOTE_ADDR="10.0.0.3")
            codes.append(r.status_code)
        self.assertEqual(codes[:20], [201] * 20)
        self.assertEqual(codes[20], 429)
