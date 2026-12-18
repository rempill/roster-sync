import { PrismaClient, Prisma } from "@prisma/client";
import nodemailer from "nodemailer";
import { createHash, randomBytes, randomInt } from "node:crypto";

export const tokenDigest = (token: string) => createHash("sha256").update(token).digest("hex");

export async function queueAuthMail(tx: Prisma.TransactionClient, user: { id: string; email: string }, kind: "VERIFY" | "RESET" | "LOGIN", force = false) {
  if (kind !== "RESET") {
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${user.id} FOR UPDATE`;
    const recent = await tx.authToken.findFirst({ where: { userId: user.id, kind: kind + "_CODE", consumedAt: null, expiresAt: { gt: new Date(Date.now() + 9 * 60000) } } });
    if (recent && !force) return;
  }
  const token = randomBytes(32).toString("hex");
  const code = kind !== "RESET" ? String(randomInt(1000000)).padStart(6, "0") : null;
  await tx.authToken.updateMany({ where: { userId: user.id, kind: kind !== "RESET" ? { in: [kind, kind + "_CODE"] } : kind, consumedAt: null }, data: { consumedAt: new Date() } });
  await tx.authToken.create({ data: { id: tokenDigest(token), userId: user.id, kind, expiresAt: new Date(Date.now() + (kind !== "RESET" ? 10 * 60000 : 3600000)) } });
  if (code) await tx.authToken.create({ data: { id: tokenDigest((kind === "LOGIN" ? "login-code:" : "verify-code:") + user.id + ":" + code), userId: user.id, kind: kind + "_CODE", expiresAt: new Date(Date.now() + 10 * 60000) } });
  const base = (process.env.PUBLIC_WEB_URL || "http://localhost:3000").replace(/\/$/, "");
  const link = base + "/#" + (kind === "VERIFY" ? "verify" : "reset") + "=" + token;
  await tx.mailJob.create({ data: { recipient: user.email, subject: kind === "LOGIN" ? "Your RosterSync login code" : kind === "VERIFY" ? "Verify your RosterSync email" : "Reset your RosterSync password",
    text: kind === "LOGIN" ? "Your login code: " + code + "\nThis code expires in 10 minutes. Use it to finish signing in." : (kind === "VERIFY" ? "Your verification code: " + code + "\nThis code expires in 10 minutes.\nYou can also verify your student email: " : "Choose a new password: ") + link + "\nIf you did not request this, ignore this message." } });
}

export function startMailWorker(db: PrismaClient) {
  if (!process.env.SMTP_HOST) return () => {};
  const transport = nodemailer.createTransport({
    host: process.env.SMTP_HOST, port: Number(process.env.SMTP_PORT || 587), secure: process.env.SMTP_SECURE === "true",
    requireTLS: process.env.APP_ENV === "production" && process.env.SMTP_SECURE !== "true",
    ...(process.env.SMTP_USER ? { auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD } } : {}),
    connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000,
  });
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const jobs = await db.mailJob.findMany({ where: { sentAt: null, attempts: { lt: 5 }, nextAttemptAt: { lte: new Date() } }, orderBy: { createdAt: "asc" }, take: 10 });
      for (const job of jobs) {
        const claimed = await db.mailJob.updateMany({ where: { id: job.id, attempts: job.attempts, sentAt: null, nextAttemptAt: { lte: new Date() } },
          data: { attempts: { increment: 1 }, nextAttemptAt: new Date(Date.now() + 120000) } });
        if (!claimed.count) continue;
        try {
          await transport.sendMail({ from: process.env.MAIL_FROM, to: job.recipient, subject: job.subject, text: job.text, messageId: job.id + "@rostersync.local" });
          await db.mailJob.update({ where: { id: job.id }, data: { sentAt: new Date(), lastError: null, text: "[delivered]" } });
        } catch {
          await db.mailJob.update({ where: { id: job.id }, data: { lastError: "SMTP delivery failed", nextAttemptAt: new Date(Date.now() + 30000 * 2 ** job.attempts) } });
        }
      }
    } catch (error) {
      console.error(JSON.stringify({ event: "mail_worker_failed", message: error instanceof Error ? error.message : "Unknown error" }));
    } finally { running = false; }
  };
  const interval = setInterval(() => { void tick(); }, 5000);
  interval.unref();
  void tick();
  return () => { clearInterval(interval); transport.close(); };
}
