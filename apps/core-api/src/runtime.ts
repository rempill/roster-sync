import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import { randomUUID } from "node:crypto";
import type { NestExpressApplication } from "@nestjs/platform-express";

export const isProduction = () => process.env.APP_ENV === "production";

export function validateRuntime() {
  const secret = process.env.JWT_SECRET || "";
  if (secret.length < 32) throw new Error("JWT_SECRET must contain at least 32 characters.");
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required.");
  if (!isProduction()) return;
  if (secret.length < 48) throw new Error("Production JWT_SECRET must contain at least 48 random characters.");
  if (/development|local|demo|replace|change-before/i.test(secret)) throw new Error("Production requires a private randomly generated JWT_SECRET.");
  if (process.env.DEMO_SEED !== "false") throw new Error("Set DEMO_SEED=false in production.");
  const web = new URL(process.env.PUBLIC_WEB_URL || "");
  if (web.protocol !== "https:") throw new Error("PUBLIC_WEB_URL must use HTTPS in production.");
  const origins = (process.env.WEB_ORIGINS || "").split(",").filter(Boolean);
  if (!origins.includes(web.origin) || origins.some(origin => new URL(origin).protocol !== "https:")) throw new Error("WEB_ORIGINS must list explicit HTTPS origins including PUBLIC_WEB_URL.");
  if (!process.env.SMTP_HOST || !process.env.MAIL_FROM) throw new Error("SMTP_HOST and MAIL_FROM are required for production email verification.");
  if (process.env.REQUIRE_EMAIL_VERIFICATION !== "true") throw new Error("Enable REQUIRE_EMAIL_VERIFICATION in production.");
}

export function configureHttp(app: NestExpressApplication, origins: string[]) {
  app.disable("x-powered-by");
  app.useBodyParser("json", { limit: "2mb" });
  if (process.env.TRUST_PROXY === "true") app.set("trust proxy", 1);
  app.use(helmet());
  app.use((req: any, res: any, next: () => void) => {
    const requestId = randomUUID();
    res.setHeader("X-Request-Id", requestId);
    res.setHeader("Cache-Control", "no-store");
    if (isProduction() && !["GET", "HEAD", "OPTIONS"].includes(req.method) && req.headers.origin && !origins.includes(req.headers.origin)) return res.status(403).json({ message: "Invalid request origin." });
    const cookie = req.headers.cookie?.split(";").map((part: string) => part.trim()).find((part: string) => part.startsWith("roster_session="));
    if (!req.headers.authorization && cookie) {
      if (!["GET", "HEAD", "OPTIONS"].includes(req.method) && !origins.includes(req.headers.origin)) return res.status(403).json({ message: "Invalid request origin." });
      req.headers.authorization = "Bearer " + cookie.slice("roster_session=".length);
    }
    next();
  });
  app.use(rateLimit({ windowMs: 60000, limit: isProduction() ? 180 : 5000, standardHeaders: "draft-8", legacyHeaders: false }));
  app.use("/auth", rateLimit({ windowMs: 15 * 60000, limit: isProduction() ? 30 : 1000, standardHeaders: "draft-8", legacyHeaders: false,
    message: { message: "Too many authentication attempts. Try again later." } }));
  app.enableCors({ origin: origins, credentials: true, exposedHeaders: ["X-Request-Id"] });
}

export function sessionCookie(response: any, token: string, clear = false) {
  response.setHeader("Set-Cookie", "roster_session=" + (clear ? "" : token) + "; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=" + (clear ? "0" : "28800"));
}
