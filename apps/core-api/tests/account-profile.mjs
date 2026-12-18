import { verifiedAccount } from "./verification-fixture.mjs";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { randomBytes, createHash } from "node:crypto";

const require = createRequire(new URL("../package.json", import.meta.url));
const { PrismaClient } = require("@prisma/client");
const db = new PrismaClient();
const base = process.env.API_URL || "http://127.0.0.1:8000";
let user;
async function request(path, token, method = "GET", body) {
  const response = await fetch(base + path, { method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const data = await response.json();
  assert(response.ok, path + ": " + JSON.stringify(data));
  return data;
}
try {
  const credentials = { email: "profiletest-" + Date.now() + "@stud.ubbcluj.ro", name: "Profile Test", password: "ProfileTest12345!" };
  const registration = await verifiedAccount(await request("/auth/register", null, "POST", credentials), credentials, base);
  user = registration.user;
  assert.equal(registration.user.emailVerified, true);
  await db.user.update({ where: { id: user.id }, data: { emailVerified: false } });
  const blocked = await fetch(base + "/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(credentials) });
  assert.equal(blocked.status, 403);
  const login = registration;
  let profile = await request("/me", login.token);
  assert.equal(profile.email, credentials.email);
  assert.equal(profile.emailVerified, false);
  assert(!("passwordHash" in profile));
  assert(!("sessionVersion" in profile));
  const updated = await request("/me", login.token, "PUT", { ...profile, emailVerified: true, email: "changed@stud.ubbcluj.ro" });
  assert.equal(updated.emailVerified, false);
  assert.equal(updated.email, credentials.email);
  const team = await request("/teams", login.token, "POST", { name: "Profile privacy check", description: "Testing private account verification fields.", requiredSkills: [], capacity: 2 });
  const publicTeam = (await request("/teams", login.token)).find(item => item.id === team.id);
  assert(!("emailVerified" in publicTeam.members[0]));
  const token = randomBytes(32).toString("hex");
  await db.authToken.create({ data: { id: createHash("sha256").update(token).digest("hex"), userId: user.id, kind: "VERIFY", expiresAt: new Date(Date.now() + 3600000) } });
  await request("/auth/verify", null, "POST", { token });
  profile = await request("/me", login.token);
  assert.equal(profile.emailVerified, true);
  console.log("PASS Account email and verification state reflect the database, cannot be forged through profile edits and remain private in team listings");
} finally {
  if (user) {
    await db.mailJob.deleteMany({ where: { recipient: user.email } });
    await db.application.deleteMany({ where: { userId: user.id } });
    await db.membership.deleteMany({ where: { userId: user.id } });
    await db.team.deleteMany({ where: { ownerId: user.id } });
    await db.user.delete({ where: { id: user.id } });
  }
  await db.$disconnect();
}
