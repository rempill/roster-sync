import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { randomBytes, scryptSync } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";

const require = createRequire(new URL("../package.json", import.meta.url));
const { PrismaClient } = require("@prisma/client");
const { io } = require("socket.io-client");
const db = new PrismaClient();
const password = "ProductionSmoke12345!";
const salt = randomBytes(16).toString("hex");
const user = await db.user.create({ data: {
  email: "productiontest-" + Date.now() + "@stud.ubbcluj.ro", name: "Production Test",
  passwordHash: salt + ":" + scryptSync(password, salt, 64).toString("hex"), skills: [], availability: Array(336).fill(0), emailVerified: true,
} });
const server = spawn(process.execPath, ["dist/main.js"], { env: { ...process.env, PORT: "8011", APP_ENV: "production", JWT_SECRET: randomBytes(48).toString("hex"),
  DEMO_SEED: "false", REQUIRE_EMAIL_VERIFICATION: "true", PUBLIC_WEB_URL: "https://demo.example.test", WEB_ORIGINS: "https://demo.example.test", SMTP_HOST: process.env.SMTP_HOST || "mailpit",
  MAIL_FROM: "test@example.test" }, stdio: ["ignore", "pipe", "pipe"] });
const base = "http://127.0.0.1:8011";
const sockets = [];
try {
  for (let attempt = 0; ; attempt++) {
    try { if ((await fetch(base + "/health")).ok) break; }
    catch {}
    if (server.exitCode !== null || attempt === 99) throw new Error("Production-mode API did not start.");
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  const login = await fetch(base + "/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: user.email, password }) });
  assert.equal(login.status, 201);
  assert.equal((await login.json()).token, "cookie");
  const cookie = login.headers.get("set-cookie");
  assert.match(cookie, /HttpOnly; Secure; SameSite=Lax/);
  const session = cookie.split(";")[0];
  assert.equal((await fetch(base + "/me", { headers: { Cookie: session } })).status, 200);
  const denied = await fetch(base + "/notifications/read", { method: "POST", headers: { Cookie: session, Origin: "https://evil.example.test" } });
  assert.equal(denied.status, 403);
  const allowed = await fetch(base + "/notifications/read", { method: "POST", headers: { Cookie: session, Origin: "https://demo.example.test" } });
  assert.equal(allowed.status, 201);
  for (const [origin, event] of [["https://evil.example.test", "connect_error"], ["https://demo.example.test", "connect"]]) {
    const socket = io(base, { transports: ["websocket"], extraHeaders: { Cookie: session, Origin: origin }, autoConnect: false, reconnection: false });
    sockets.push(socket);
    const result = once(socket, event, { signal: AbortSignal.timeout(5000) });
    socket.connect();
    await result;
  }
  const logout = await fetch(base + "/auth/logout", { method: "POST", headers: { Cookie: session, Origin: "https://demo.example.test" } });
  assert.equal(logout.status, 201);
  assert.match(logout.headers.get("set-cookie"), /Max-Age=0/);
  assert.equal((await fetch(base + "/me", { headers: { Cookie: session } })).status, 401);
  console.log("PASS Production-mode HttpOnly cookies, CSRF origin checks, WebSocket origin checks, logout and session revocation");
} finally {
  for (const socket of sockets) socket.disconnect();
  if (server.exitCode === null) {
    server.kill("SIGTERM");
    await Promise.race([once(server, "exit"), new Promise(resolve => setTimeout(resolve, 5000))]);
  }
  await db.user.delete({ where: { id: user.id } });
  await db.$disconnect();
}
