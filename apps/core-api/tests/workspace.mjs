import { verifiedAccount } from "./verification-fixture.mjs";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { once } from "node:events";
const require = createRequire(new URL("../package.json", import.meta.url));
const { PrismaClient } = require("@prisma/client");
const { io } = require("socket.io-client");
const db = new PrismaClient();
const base = process.env.API_URL || "http://127.0.0.1:8000";
const accounts = [], sockets = [];
let team;
async function api(path, token, method = "GET", body, expected = 200) {
  const response = await fetch(base + path, { method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const result = await response.json();
  assert.equal(response.status, expected, JSON.stringify(result));
  return result;
}
try {
  for (let i = 0; i < 3; i++) {
    const credentials = { email: "workspacetest-" + Date.now() + "-" + i + "@stud.ubbcluj.ro", name: "Workspace Test", password: "Workspace123!" };
    accounts.push(await verifiedAccount(await api("/auth/register", null, "POST", credentials, 201), credentials, base));
  }
  const [owner, member, outsider] = accounts;
  team = await api("/teams", owner.token, "POST", { name: "Workspace Test", description: "Private workspace integration fixture.", requiredSkills: [], capacity: 3 }, 201);
  const path = "/teams/" + team.id;
  const invite = await api(path + "/invite", owner.token, "POST", { email: member.user.email }, 201);
  await api("/invitations/" + invite.id + "/accept", member.token, "POST", {}, 201);
  for (const account of accounts) {
    const socket = io(base, { auth: { token: account.token }, transports: ["websocket"], reconnection: false });
    sockets.push(socket);
    await once(socket, "connect", { signal: AbortSignal.timeout(5000) });
  }
  const outsiderEvents = [];
  sockets[2].on("workspace.updated", event => outsiderEvents.push(event));
  await api(path + "/workspace", null, "GET", undefined, 401);
  await api(path + "/workspace", outsider.token, "GET", undefined, 403);
  await api(path + "/messages", outsider.token, "POST", { body: "Forbidden" }, 403);
  for (const actor of [member, outsider]) {
    await api(path + "/project-status", actor.token, "PUT", { status: "FINISHED" }, 403);
    await api(path + "/goals", actor.token, "POST", { title: "Forbidden" }, 403);
  }
  assert.equal((await api(path + "/workspace", member.token)).projectStatus, "NOT_STARTED");
  await api(path + "/project-status", owner.token, "PUT", { status: "INVALID" }, 400);
  await api(path + "/project-status", owner.token, "PUT", { status: "IN_PROGRESS" });
  await api(path + "/goals", owner.token, "POST", { title: "Wrong assignment", assigneeId: outsider.user.id }, 400);
  const goal = await api(path + "/goals", owner.token, "POST", { title: "Deliver prototype", assigneeId: member.user.id }, 201);
  await api(path + "/goals/" + goal.id, member.token, "PUT", { title: "Forged" }, 403);
  await api(path + "/goals/" + goal.id, member.token, "DELETE", undefined, 403);
  await api(path + "/goals/" + goal.id, owner.token, "PUT", { title: "Review prototype", completed: true, assigneeId: member.user.id });
  const delivery = once(sockets[0], "workspace.updated", { signal: AbortSignal.timeout(5000) });
  const sent = await api(path + "/messages", member.token, "POST", { body: "  Hello <script>literal text</script>  " }, 201);
  assert.equal((await delivery)[0].teamId, team.id);
  assert.equal(sent.body, "Hello <script>literal text</script>");
  assert.deepEqual(Object.keys(sent.author).sort(), ["id", "name"]);
  await api(path + "/messages", member.token, "POST", { body: "   " }, 400);
  await api(path + "/messages", member.token, "POST", { body: "x".repeat(2001) }, 400);
  await db.teamMessage.createMany({ data: Array.from({ length: 60 }, (_, i) => ({ teamId: team.id, authorId: owner.user.id, body: "History " + i, createdAt: new Date(Date.now() - 120000 - i * 1000) })) });
  const first = await api(path + "/workspace", member.token);
  assert.equal(first.messages.length, 50);
  assert.equal(first.hasMore, true);
  const older = await api(path + "/workspace?before=" + first.messages[0].id, member.token);
  assert.equal(older.messages.length, 11);
  assert.equal(older.hasMore, false);
  assert.equal(new Set([...older.messages, ...first.messages].map(item => item.id)).size, 61);
  await api(path + "/workspace?before=nonexistent", member.token, "GET", undefined, 400);
  assert.equal(first.goals[0].completed, true);
  assert.equal(first.goals[0].assigneeId, member.user.id);
  await db.teamMessage.createMany({ data: Array.from({ length: 30 }, () => ({ teamId: team.id, authorId: owner.user.id, body: "Recent rate-limit fixture" })) });
  await api(path + "/messages", owner.token, "POST", { body: "Rate limited" }, 429);
  await api(path + "/leave", member.token, "POST", {}, 201);
  assert.equal((await api(path + "/workspace", owner.token)).goals[0].assigneeId, null);
  await api(path + "/workspace", member.token, "GET", undefined, 403);
  await api(path + "/messages", member.token, "POST", { body: "After leaving" }, 403);
  await api(path + "/goals/" + goal.id, owner.token, "DELETE");
  await api(path + "/project-status", owner.token, "PUT", { status: "FINISHED" });
  await api(path, owner.token, "DELETE");
  assert.equal(await db.teamMessage.count({ where: { teamId: team.id } }), 0);
  assert.equal(await db.teamGoal.count({ where: { teamId: team.id } }), 0);
  assert.deepEqual(outsiderEvents, []);
  console.log("PASS Private chat, pagination, validation, throttling, live delivery, leader-only goals/status, assignment, leave access revocation and cascading cleanup");
} finally {
  sockets.forEach(socket => socket.close());
  if (team) {
    await db.application.deleteMany({ where: { teamId: team.id } });
    await db.membership.deleteMany({ where: { teamId: team.id } });
    await db.team.deleteMany({ where: { id: team.id } });
  }
  const ids = accounts.map(account => account.user.id);
  await db.mailJob.deleteMany({ where: { recipient: { in: accounts.map(account => account.user.email) } } });
  await db.notice.deleteMany({ where: { userId: { in: ids } } });
  await db.user.deleteMany({ where: { id: { in: ids } } });
  await db.$disconnect();
}
