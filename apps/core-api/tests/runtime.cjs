const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const { validateRuntime, sessionCookie } = require("../dist/runtime");

test("production configuration rejects demo credentials and unsafe defaults", () => {
  const saved = { ...process.env };
  try {
    Object.assign(process.env, {
      APP_ENV: "production", JWT_SECRET: randomBytes(48).toString("hex"),
      DATABASE_URL: "postgresql://test:test@localhost/test", PUBLIC_WEB_URL: "https://example.test",
      WEB_ORIGINS: "https://example.test",
      DEMO_SEED: "false", REQUIRE_EMAIL_VERIFICATION: "true", SMTP_HOST: "smtp.example.test", MAIL_FROM: "test@example.test",
    });
    assert.doesNotThrow(validateRuntime);
    for (const [key, value] of [["JWT_SECRET", "development-secret-development-secret-development-secret"], ["PUBLIC_WEB_URL", "http://example.test"], ["DEMO_SEED", "true"], ["REQUIRE_EMAIL_VERIFICATION", "false"], ["SMTP_HOST", ""]]) {
      const previous = process.env[key];
      process.env[key] = value;
      assert.throws(validateRuntime, undefined, key);
      process.env[key] = previous;
    }
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  }
});

test("production session cookies are secure, HttpOnly and can be expired", () => {
  const headers = {};
  const response = { setHeader: (name, value) => { headers[name] = value; } };
  sessionCookie(response, "signed-token");
  assert.match(headers["Set-Cookie"], /HttpOnly; Secure; SameSite=Lax/);
  sessionCookie(response, "", true);
  assert.match(headers["Set-Cookie"], /Max-Age=0/);
});
