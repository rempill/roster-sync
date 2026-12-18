import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { tokenDigest } from "../dist/mail.js";
import { verificationCode } from "./verification-fixture.mjs";
const require = createRequire(new URL("../package.json", import.meta.url));
const { PrismaClient } = require("@prisma/client");
const db = new PrismaClient();
const base = process.env.API_URL || "http://127.0.0.1:8000";
const credentials = { email: "verificationtest-" + Date.now() + "@stud.ubbcluj.ro", name: "Verification Test", password: "Verification123!" };
let user;
async function post(path, body, expected) {
  const response = await fetch(base + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const result = await response.json();
  assert.equal(response.status, expected, JSON.stringify(result));
  return result;
}
try {
  const registration = await post("/auth/register", credentials, 201);
  user = await db.user.findUniqueOrThrow({ where: { email: credentials.email } });
  assert.equal(registration.verificationRequired, true);
  assert.equal(registration.token, undefined);
  assert.equal(registration.user, undefined);
  assert.equal(user.emailVerified, false);
  await post("/auth/login", credentials, 403);
  const first = await verificationCode(credentials.email);
  const original = await db.authToken.findFirstOrThrow({ where: { userId: user.id, kind: "VERIFY_CODE" } });
  assert.equal(original.id, tokenDigest("verify-code:" + user.id + ":" + first.code));
  await post("/auth/verify-code", { email: credentials.email, code: "12345" }, 400);
  await post("/auth/verify-code", { email: "different@stud.ubbcluj.ro", code: first.code }, 400);
  const wrong = first.code === "000000" ? "000001" : "000000";
  for (let i = 0; i < 5; i++) await post("/auth/verify-code", { email: credentials.email, code: wrong }, 400);
  assert.equal((await db.authToken.findUniqueOrThrow({ where: { id: original.id } })).attempts, 5);
  await post("/auth/verify-code", { email: credentials.email, code: first.code }, 400);
  await db.authToken.update({ where: { id: original.id }, data: { attempts: 0, expiresAt: new Date(Date.now() - 1000) } });
  await post("/auth/verify-code", { email: credentials.email, code: first.code }, 400);
  await post("/auth/resend", { email: credentials.email }, 201);
  const second = await verificationCode(credentials.email, [first.id]);
  const count = await db.authToken.count({ where: { userId: user.id } });
  await post("/auth/resend", { email: credentials.email }, 201);
  assert.equal(await db.authToken.count({ where: { userId: user.id } }), count);
  if (second.code !== first.code) await post("/auth/verify-code", { email: credentials.email, code: first.code }, 400);
  await post("/auth/verify-code", { email: credentials.email, code: second.code }, 201);
  await post("/auth/verify-code", { email: credentials.email, code: second.code }, 400);
  const link = second.text.match(/#verify=([a-f0-9]{64})/)[1];
  await post("/auth/verify", { token: link }, 400);
  const login = await post("/auth/login", credentials, 201);
  assert.equal(login.user.emailVerified, true);
  assert(login.token);
  console.log("PASS Registration requires email code, no premature session, real SMTP delivery, hashed codes, expiry, attempt limit, resend cooldown, invalidation and one-use verification");
} finally {
  if (user) {
    await db.mailJob.deleteMany({ where: { recipient: user.email } });
    await db.user.delete({ where: { id: user.id } });
  }
  await db.$disconnect();
}
