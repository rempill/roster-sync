import { verifiedAccount } from "./verification-fixture.mjs";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { once } from "node:events";

const require = createRequire(new URL("../package.json", import.meta.url));
const { PrismaClient } = require("@prisma/client");
const { io } = require("socket.io-client");
const db = new PrismaClient();
const base = process.env.API_URL || "http://127.0.0.1:8000";
const accounts = [];
const sockets = [];
const stamp = Date.now();
let emailServer;
let groups = 0;
const passed = label => { groups++; console.log("PASS " + label); };

async function request(path, token, method = "GET", body, expected = 200, origin = base) {
  const response = await fetch(origin + path, { method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(15000) });
  const data = await response.json();
  assert.equal(response.status, expected, path + ": " + JSON.stringify(data));
  return data;
}
async function register(name) {
  const login = { name: "Demo2 " + name, email: "demo2test-" + name + "-" + stamp + "@stud.ubbcluj.ro", password: "Demo2Test12345!" };
  const account = { ...await verifiedAccount(await request("/auth/register", null, "POST", login, 201), login, base), login };
  accounts.push(account);
  return account;
}
const makeTeam = (account, capacity = 3) => request("/teams", account.token, "POST", { name: "Demo2 Test " + account.user.name, description: "Testing complete Demo 2 lifecycle.", requiredSkills: ["React", "Python"], capacity }, 201);
async function connect(token) {
  const socket = io(base, { auth: { token }, transports: ["websocket"], autoConnect: false, reconnection: false });
  sockets.push(socket);
  const ready = once(socket, "connect", { signal: AbortSignal.timeout(10000) });
  socket.connect();
  await ready;
  return socket;
}

try {
  const owner = await register("owner"), member = await register("member"), other = await register("other"), stranger = await register("stranger");
  const team = await makeTeam(owner);
  await request("/teams/" + team.id + "/candidates", stranger.token, "GET", undefined, 403);
  const candidates = await request("/teams/" + team.id + "/candidates", owner.token);
  assert(candidates.some(item => item.candidate.id === member.user.id));
  assert(candidates.every(item => Array.isArray(item.reasons) && Array.isArray(item.addedSkills)));
  const ranks = await request("/teams/rank?minCommonHours=2", member.token);
  assert(ranks.every(item => item.commonHours >= 2 && item.reasons.length >= 3));
  await request("/teams/rank?minCommonHours=invalid", member.token, "GET", undefined, 400);
  passed("Explained team matching, minimum-hour filter and owner-only candidate recommendations");

  const application = await request("/teams/" + team.id + "/apply", member.token, "POST", {}, 201);
  await request("/applications/" + application.id + "/withdraw", stranger.token, "POST", {}, 403);
  await request("/applications/" + application.id + "/withdraw", member.token, "POST", {}, 201);
  const reapplied = await request("/teams/" + team.id + "/apply", member.token, "POST", {}, 201);
  assert.equal(reapplied.id, application.id);
  await request("/applications/" + reapplied.id + "/reject", owner.token, "POST", {}, 201);
  const afterRejection = await request("/teams/" + team.id + "/apply", member.token, "POST", {}, 201);
  await request("/applications/" + afterRejection.id + "/approve", owner.token, "POST", {}, 201);
  assert(!(await request("/teams/" + team.id + "/candidates", owner.token)).some(item => item.candidate.id === member.user.id));
  passed("Withdrawal and reapplication after withdrawal or rejection preserve uniqueness and permissions");

  await request("/teams/" + team.id, owner.token, "DELETE", undefined, 409);
  await request("/teams/" + team.id + "/leave", stranger.token, "POST", {}, 403);
  await request("/teams/" + team.id + "/leave", member.token, "POST", {}, 201);
  const rejoin = await request("/teams/" + team.id + "/apply", member.token, "POST", {}, 201);
  await request("/applications/" + rejoin.id + "/approve", owner.token, "POST", {}, 201);
  await request("/teams/" + team.id + "/leave", owner.token, "POST", {}, 201);
  let state = (await request("/teams", member.token)).find(item => item.id === team.id);
  assert.equal(state.ownerId, member.user.id);
  assert.equal(state.members.length, 1);
  await request("/teams/" + team.id, owner.token, "DELETE", undefined, 403);
  await request("/teams/" + team.id + "/leave", member.token, "POST", {}, 409);
  await request("/teams/" + team.id, member.token, "DELETE");
  await request("/teams/" + team.id, member.token, "DELETE", undefined, 404);
  passed("Leave, rejoin, automatic leadership transfer and sole-member deletion");

  const inviteTeam = await makeTeam(owner, 2);
  const invitation = await request("/teams/" + inviteTeam.id + "/invite", owner.token, "POST", { email: other.user.email }, 201);
  await request("/invitations/" + invitation.id + "/decline", stranger.token, "POST", {}, 403);
  await request("/invitations/" + invitation.id + "/decline", other.token, "POST", {}, 201);
  await request("/teams/" + inviteTeam.id + "/invite", owner.token, "POST", { email: other.user.email }, 201);
  const pending = await request("/teams/" + inviteTeam.id + "/apply", member.token, "POST", {}, 201);
  await request("/invitations/" + invitation.id + "/accept", other.token, "POST", {}, 201);
  assert.equal((await request("/applications", member.token)).find(item => item.id === pending.id).status, "CLOSED");
  state = (await request("/teams", owner.token)).find(item => item.id === inviteTeam.id);
  assert.equal(state.status, "FULL");
  await request("/applications/" + pending.id + "/approve", owner.token, "POST", {}, 409);
  passed("Declined invitations can be reissued; full teams automatically close remaining pending requests");

  assert((await request("/notifications", owner.token)).some(item => item.readAt === null));
  await request("/notifications/read", owner.token, "POST", {}, 201);
  assert((await request("/notifications", owner.token)).every(item => item.readAt));
  assert((await request("/notifications", other.token)).some(item => item.readAt === null));
  passed("Read/unread activity is persisted and scoped to the signed-in user");

  const session = await connect(stranger.token);
  const disconnected = once(session, "disconnect", { signal: AbortSignal.timeout(10000) });
  await request("/auth/logout", stranger.token, "POST", {}, 201);
  await disconnected;
  await request("/me", stranger.token, "GET", undefined, 401);
  passed("Logout invalidates HTTP sessions and disconnects authenticated sockets");

  const health = await fetch(base + "/health");
  assert.equal(health.headers.get("x-content-type-options"), "nosniff");
  assert(health.headers.get("x-request-id"));
  assert.match(health.headers.get("cache-control"), /no-store/);
  passed("API security headers, request IDs and cache protections");

  if (process.env.SMTP_HOST) {
    const emailBase = "http://127.0.0.1:8010";
    emailServer = spawn(process.execPath, ["dist/main.js"], { env: { ...process.env, PORT: "8010", APP_ENV: "demo", DEMO_SEED: "false", REQUIRE_EMAIL_VERIFICATION: "true" }, stdio: ["ignore", "pipe", "pipe"] });
    let startupOutput = "";
    emailServer.stdout.on("data", data => { startupOutput = (startupOutput + data).slice(-2000); });
    emailServer.stderr.on("data", data => { startupOutput = (startupOutput + data).slice(-2000); });
    for (let attempt = 0; ; attempt++) {
      try { await request("/health", null, "GET", undefined, 200, emailBase); break; }
      catch {
        if (attempt === 99 || emailServer.exitCode !== null) throw new Error("Email test API did not start: " + startupOutput);
        await new Promise(resolve => setTimeout(resolve, 100));
      }
    }
    const emailLogin = { name: "Demo2 email", email: "demo2test-email-" + stamp + "@stud.ubbcluj.ro", password: "Demo2Email12345!" };
    const registration = await request("/auth/register", null, "POST", emailLogin, 201, emailBase);
    assert(registration.verificationRequired);
    const emailUser = await db.user.findUniqueOrThrow({ where: { email: emailLogin.email } });
    accounts.push({ user: emailUser });
    await request("/auth/login", null, "POST", emailLogin, 403, emailBase);
    async function mailToken(kind) {
      const mailpit = process.env.MAILPIT_URL || "http://mailpit:8025";
      for (let attempt = 0; attempt < 150; attempt++) {
        const listing = await (await fetch(mailpit + "/api/v1/messages")).json();
        const message = listing.messages?.find(item => item.To?.some(to => to.Address === emailLogin.email) && item.Subject === (kind === "verify" ? "Verify your RosterSync email" : "Reset your RosterSync password"));
        if (message) {
          const contents = await (await fetch(mailpit + "/api/v1/message/" + message.ID)).json();
          const match = contents.Text?.match(new RegExp("#" + kind + "=([a-f0-9]{64})"));
          if (match) return match[1];
        }
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      throw new Error("Email was not delivered to local Mailpit: " + kind);
    }
    const verification = await mailToken("verify");
    await request("/auth/verify", null, "POST", { token: verification }, 201, emailBase);
    await request("/auth/verify", null, "POST", { token: verification }, 400, emailBase);
    const verified = await request("/auth/login", null, "POST", emailLogin, 201, emailBase);
    passed("Real SMTP delivery to local Mailpit, email ownership verification and one-use verification links");
    await request("/auth/forgot", null, "POST", { email: emailLogin.email }, 201, emailBase);
    const reset = await mailToken("reset");
    await request("/auth/reset", null, "POST", { token: reset, password: "UpdatedDemo2Password!" }, 201, emailBase);
    await request("/auth/reset", null, "POST", { token: reset, password: "UpdatedAgain12345!" }, 400, emailBase);
    await request("/me", verified.token, "GET", undefined, 401, emailBase);
    await request("/auth/login", null, "POST", emailLogin, 401, emailBase);
    await request("/auth/login", null, "POST", { email: emailLogin.email, password: "UpdatedDemo2Password!" }, 201, emailBase);
    passed("Password reset email, single-use reset tokens and old-session invalidation");
    const inviteMail = await db.mailJob.findFirst({ where: { recipient: other.user.email, subject: { startsWith: "Invitation to " }, sentAt: { not: null } } });
    assert(inviteMail);
    passed("Team invitation email delivery is recorded by the outbox");
  } else console.log("SKIP SMTP end-to-end checks: SMTP_HOST is not configured.");
  console.log(groups + " Demo 2 integration groups passed.");
} finally {
  for (const socket of sockets) socket.disconnect();
  if (emailServer && emailServer.exitCode === null) {
    emailServer.kill("SIGTERM");
    await Promise.race([once(emailServer, "exit"), new Promise(resolve => setTimeout(resolve, 5000))]);
  }
  const ids = accounts.map(account => account.user.id), emails = accounts.map(account => account.user.email);
  const teams = await db.team.findMany({ where: { ownerId: { in: ids } }, select: { id: true } });
  const teamIds = teams.map(team => team.id);
  await db.$transaction([
    db.mailJob.deleteMany({ where: { recipient: { in: emails } } }),
    db.notice.deleteMany({ where: { userId: { in: ids } } }),
    db.application.deleteMany({ where: { OR: [{ userId: { in: ids } }, { teamId: { in: teamIds } }] } }),
    db.membership.deleteMany({ where: { OR: [{ userId: { in: ids } }, { teamId: { in: teamIds } }] } }),
    db.team.deleteMany({ where: { id: { in: teamIds } } }),
    db.user.deleteMany({ where: { id: { in: ids } } }),
  ]);
  await db.$disconnect();
}
