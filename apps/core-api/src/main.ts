import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { Module, Controller, Get, Post, Put, Delete, Query, Body, Param, Headers, Res, Injectable, HttpException, Catch, ArgumentsHost, ExceptionFilter } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { JwtService } from "@nestjs/jwt";
import { PrismaClient, Prisma } from "@prisma/client";
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { z, ZodError } from "zod";
import { attachRealtime } from "./realtime";
import { seedDemo } from "./demo-seed";
import { configureHttp, isProduction, sessionCookie, validateRuntime } from "./runtime";
import { queueAuthMail, startMailWorker, tokenDigest } from "./mail";

const db = new PrismaClient();
const jwt = new JwtService({ secret: process.env.JWT_SECRET });
let events: ReturnType<typeof attachRealtime>;
let stopMail = () => {};
const slots = z.array(z.number().int().min(0).max(1)).length(336);
const skills = z.array(z.string().trim().min(1).max(40)).max(30);
const profileInput = z.object({ name: z.string().trim().min(2).max(80), skills, ambition: z.number().int().min(1).max(10), availability: slots });
const studentEmail = z.string().trim().toLowerCase().email().endsWith("@stud.ubbcluj.ro");
const credentials = z.object({ email: studentEmail, password: z.string().min(8).max(128) });
const teamInput = z.object({ name: z.string().trim().min(3).max(80), description: z.string().trim().min(5).max(1000), requiredSkills: skills, capacity: z.number().int().min(2).max(10) });
const userSelect = { id: true, email: true, name: true, skills: true, ambition: true, availability: true } as const;
const selfSelect = { ...userSelect, emailVerified: true } as const;
const teamInclude = { members: { include: { user: { select: userSelect } } } } as const;
const defaultAvailability = () => Array.from({ length: 336 }, (_, i) => +(Math.floor(i / 48) < 5 && i % 48 >= 18 && i % 48 < 36));
const fail = (status: number, message: string): never => { throw new HttpException(message, status); };

function hash(password: string) {
  const salt = randomBytes(16).toString("hex");
  return salt + ":" + scryptSync(password, salt, 64).toString("hex");
}
function passwordMatches(password: string, stored: string) {
  const [salt, digest] = stored.split(":");
  const actual = scryptSync(password, salt, 64);
  const expected = Buffer.from(digest, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
async function identity(header?: string) {
  try {
    if (!header?.startsWith("Bearer ")) return fail(401, "Sign in first.");
    const payload = await jwt.verifyAsync(header.slice(7));
    if (typeof payload.sub !== "string") return fail(401, "Invalid token.");
    const user = await db.user.findUnique({ where: { id: payload.sub }, select: { ...selfSelect, sessionVersion: true } });
    if (!user || (payload.v ?? 0) !== user.sessionVersion) return fail(401, "Invalid or expired session.");
    const { sessionVersion, ...profile } = user;
    return profile;
  } catch {
    return fail(401, "Invalid or expired session.");
  }
}
function publicTeam(team: any) {
  return { ...team, members: team.members.map((membership: any) => membership.user), openSpots: team.capacity - team.members.length, status: team.members.length >= team.capacity ? "FULL" : "OPEN" };
}

async function profileChanged(userId: string) {
  const membership = await db.membership.findUnique({ where: { userId } });
  events?.teamUpdated(membership?.teamId || "profile:" + userId);
}

async function lockedTeam(tx: Prisma.TransactionClient, teamId: string) {
  await tx.$queryRaw`SELECT id FROM "Team" WHERE id = ${teamId} FOR UPDATE`;
  const team = await tx.team.findUnique({ where: { id: teamId }, include: { members: { orderBy: { userId: "asc" } } } });
  return team ?? fail(404, "Team not found.");
}

const goalInput = z.object({ title: z.string().trim().min(1).max(200), assigneeId: z.string().min(1).max(80).nullable().default(null), completed: z.boolean().default(false) });
async function workspaceTeam(tx: Prisma.TransactionClient, id: string, userId: string, ownerOnly = false) {
  const team = await lockedTeam(tx, id);
  if (!team.members.some(member => member.userId === userId)) return fail(403, "Only team members can access this workspace.");
  if (ownerOnly && team.ownerId !== userId) return fail(403, "Only the team lead can manage this project.");
  return team;
}
async function workspaceChanged(teamId: string) {
  const members = await db.membership.findMany({ where: { teamId }, select: { userId: true } });
  events?.workspaceUpdated(teamId, members.map(member => member.userId));
}

async function submitRequest(tx: Prisma.TransactionClient, teamId: string, userId: string, kind: string) {
  const previous = await tx.application.findUnique({ where: { teamId_userId: { teamId, userId } } });
  if (previous && !["REJECTED", "WITHDRAWN", "DECLINED", "CLOSED"].includes(previous.status)) return fail(409, "A request already exists.");
  return tx.application.upsert({ where: { teamId_userId: { teamId, userId } }, create: { teamId, userId, kind }, update: { status: "PENDING", kind, createdAt: new Date() } });
}
async function notice(userId: string, message: string) {
  const created = await db.notice.create({ data: { userId, message } });
  events?.notify(userId, created);
}
async function matching(path: string, payload: unknown) {
  try {
    const response = await fetch((process.env.MATCHING_SERVICE_URL || "http://matching:8001") + path, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload), signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) {
      const error = await response.json() as any;
      return fail(response.status >= 500 ? 503 : 400, typeof error.detail === "string" ? error.detail : "Invalid matching input.");
    }
    return await response.json();
  } catch (error) {
    if (error instanceof HttpException) throw error;
    return fail(503, "Matching service unavailable.");
  }
}

@Catch()
class ApiErrors implements ExceptionFilter {
  catch(error: any, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse();
    if (error instanceof HttpException) return response.status(error.getStatus()).json({ message: error.message });
    if (error instanceof ZodError) return response.status(400).json({ message: error.issues.map(i => i.path.join(".") + ": " + i.message).join("; ") });
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return response.status(409).json({ message: "This record already exists or the student already belongs to a team." });
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025") return response.status(404).json({ message: "Record not found." });
    if (error?.status === 400 || error?.status === 413) return response.status(error.status).json({ message: "Invalid request body." });
    console.error(error);
    return response.status(500).json({ message: "An unexpected error occurred." });
  }
}

@Controller()
class Api {
  @Get("health")
  async health() {
    await db.$queryRaw`SELECT 1`;
    return { status: "ok", service: "core-api" };
  }

  @Get("ready")
  async ready() {
    try {
      await db.$queryRaw`SELECT 1`;
      const response = await fetch((process.env.MATCHING_SERVICE_URL || "http://matching-service:8001") + "/health", { signal: AbortSignal.timeout(3000) });
      if (!response.ok) return fail(503, "Matching service is not ready.");
      return { status: "ok", database: "ready", matching: "ready" };
    } catch { return fail(503, "Application dependencies are not ready."); }
  }

  @Post("auth/register")
  async register(@Body() body: unknown, @Res({ passthrough: true }) response: any) {
    const input = credentials.extend({ name: z.string().trim().min(2).max(80) }).parse(body);
    if (isProduction() && input.password.length < 12) return fail(400, "Use a password with at least 12 characters.");
    const requireVerification = process.env.REQUIRE_EMAIL_VERIFICATION !== "false";
    const user = await db.$transaction(async tx => {
      const created = await tx.user.create({ data: { email: input.email, name: input.name, passwordHash: hash(input.password), skills: [], emailVerified: !requireVerification, availability: defaultAvailability() }, select: selfSelect });
      if (requireVerification) await queueAuthMail(tx, created, "VERIFY");
      return created;
    });
    if (requireVerification) return { verificationRequired: true, message: "Enter the 6-digit verification code sent to your university email." };
    const token = await jwt.signAsync({ sub: user.id, v: 0 }, { expiresIn: "8h" });
    if (isProduction()) sessionCookie(response, token);
    return { token: isProduction() ? "cookie" : token, user };
  }

  @Post("auth/login")
  async login(@Body() body: unknown, @Res({ passthrough: true }) response: any) {
    const input = credentials.parse(body);
    const user = await db.user.findUnique({ where: { email: input.email } });
    if (!user || !passwordMatches(input.password, user.passwordHash)) return fail(401, "Email or password is incorrect.");
    if (!user.emailVerified) {
      const token = await jwt.signAsync({ sub: user.id, v: user.sessionVersion }, { expiresIn: "8h" });
      if (isProduction()) sessionCookie(response, token);
      const publicUser = await db.user.findUniqueOrThrow({ where: { id: user.id }, select: selfSelect });
      return { token: isProduction() ? "cookie" : token, user: publicUser };
    }
    const challenge = randomBytes(32).toString("hex");
    await db.$transaction(async tx => {
      await queueAuthMail(tx, user, "LOGIN", true);
      await tx.authToken.create({ data: { id: tokenDigest(challenge), userId: user.id, kind: "LOGIN_CHALLENGE", expiresAt: new Date(Date.now() + 10 * 60000) } });
    });
    response.cookie("roster_login_challenge", challenge, { httpOnly: true, secure: isProduction(), sameSite: "lax", path: "/", maxAge: 10 * 60000 });
    return { verificationRequired: true, challenge, loginVerification: true, message: "Enter the 6-digit code sent to your university email." };
  }

  @Post("auth/logout")
  async logout(@Headers("authorization") auth: string, @Res({ passthrough: true }) response: any) {
    const user = await identity(auth);
    await db.user.update({ where: { id: user.id }, data: { sessionVersion: { increment: 1 } } });
    events.revoke(user.id);
    if (isProduction()) sessionCookie(response, "", true);
    return { signedOut: true };
  }

  @Post("auth/verify")
  async verifyEmail(@Body() body: unknown) {
    const { token } = z.object({ token: z.string().regex(/^[a-f0-9]{64}$/) }).parse(body);
    await db.$transaction(async tx => {
      const found = await tx.authToken.findUnique({ where: { id: tokenDigest(token) } });
      if (!found || found.kind !== "VERIFY" || found.consumedAt || found.expiresAt < new Date()) return fail(400, "Invalid or expired verification link.");
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${found.userId} FOR UPDATE`;
      const consumed = await tx.authToken.updateMany({ where: { id: found.id, consumedAt: null }, data: { consumedAt: new Date() } });
      if (!consumed.count) return fail(400, "Verification link already used.");
      await tx.authToken.updateMany({ where: { userId: found.userId, kind: { in: ["VERIFY", "VERIFY_CODE"] }, consumedAt: null }, data: { consumedAt: new Date() } });
      await tx.user.update({ where: { id: found.userId }, data: { emailVerified: true } });
    });
    return { message: "Email verified. You can sign in." };
  }

  @Post("auth/verify-code")
  async verifyCode(@Body() body: unknown, @Headers("cookie") cookies: string | undefined, @Res({ passthrough: true }) response: any) {
    const input = z.object({ email: studentEmail, code: z.string().regex(/^[0-9]{6}$/), challenge: z.string().regex(/^[a-f0-9]{64}$/).optional() }).parse(body);
    const cookieChallenge = cookies?.split(";").map(part => part.trim()).find(part => part.startsWith("roster_login_challenge="))?.slice("roster_login_challenge=".length);
    const loginChallenge = input.challenge || cookieChallenge;
    let signingIn = false;
    const error = await db.$transaction(async tx => {
      const user = await tx.user.findUnique({ where: { email: input.email } });
      if (!user) return "Invalid or expired verification code.";
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${user.id} FOR UPDATE`;
      signingIn = user.emailVerified;
      const challenge = user.emailVerified && loginChallenge ? await tx.authToken.findUnique({ where: { id: tokenDigest(loginChallenge) } }) : null;
      if (user.emailVerified && (!challenge || challenge.userId !== user.id || challenge.kind !== "LOGIN_CHALLENGE" || challenge.consumedAt || challenge.expiresAt <= new Date())) return "Sign in with your password before entering the code.";
      const code = await tx.authToken.findFirst({ where: { userId: user.id, kind: user.emailVerified ? "LOGIN_CODE" : "VERIFY_CODE", consumedAt: null }, orderBy: { expiresAt: "desc" } });
      if (!code || code.expiresAt <= new Date() || code.attempts >= 5) return "Invalid or expired verification code. Request a new code if needed.";
      if (code.id !== tokenDigest((user.emailVerified ? "login-code:" : "verify-code:") + user.id + ":" + input.code)) {
        await tx.authToken.update({ where: { id: code.id }, data: { attempts: { increment: 1 } } });
        return "Invalid verification code. After 5 incorrect attempts, request a new code.";
      }
      await tx.authToken.updateMany({ where: { userId: user.id, kind: { in: user.emailVerified ? ["LOGIN", "LOGIN_CODE"] : ["VERIFY", "VERIFY_CODE"] }, consumedAt: null }, data: { consumedAt: new Date() } });
      if (challenge) await tx.authToken.update({ where: { id: challenge.id }, data: { consumedAt: new Date() } });
      if (!user.emailVerified) await tx.user.update({ where: { id: user.id }, data: { emailVerified: true } });
      return null;
    });
    if (error) return fail(400, error);
    response.clearCookie("roster_login_challenge", { httpOnly: true, secure: isProduction(), sameSite: "lax", path: "/" });
    const user = await db.user.findUniqueOrThrow({ where: { email: input.email }, select: { ...selfSelect, sessionVersion: true } });
    const token = await jwt.signAsync({ sub: user.id, v: user.sessionVersion }, { expiresIn: "8h" });
    if (isProduction()) sessionCookie(response, token);
    const { sessionVersion, ...profile } = user;
    return { message: signingIn ? "Signed in." : "Email verified.", token: isProduction() ? "cookie" : token, user: profile };
  }

  @Post("auth/resend")
  async resend(@Body() body: unknown) {
    const { email } = z.object({ email: studentEmail }).parse(body);
    const user = await db.user.findUnique({ where: { email } });
    if (user && !user.emailVerified) await db.$transaction(tx => queueAuthMail(tx, user, "VERIFY"));
    return { message: "If verification is needed, a new message will arrive in your inbox." };
  }

  @Post("auth/resend-login")
  async resendLogin(@Body() body: unknown) {
    const input = z.object({ email: studentEmail, challenge: z.string().regex(/^[a-f0-9]{64}$/) }).parse(body);
    await db.$transaction(async tx => {
      const user = await tx.user.findUnique({ where: { email: input.email } });
      const challenge = await tx.authToken.findUnique({ where: { id: tokenDigest(input.challenge) } });
      if (!user?.emailVerified || !challenge || challenge.userId !== user.id || challenge.kind !== "LOGIN_CHALLENGE" || challenge.consumedAt || challenge.expiresAt <= new Date()) return fail(400, "Login attempt expired. Sign in again.");
      await queueAuthMail(tx, user, "LOGIN");
    });
    return { message: "Check your inbox for your login code." };
  }

  @Post("auth/forgot")
  async forgot(@Body() body: unknown) {
    const { email } = z.object({ email: studentEmail }).parse(body);
    const user = await db.user.findUnique({ where: { email } });
    if (user) await db.$transaction(tx => queueAuthMail(tx, user, "RESET"));
    return { message: "If an account exists, password reset instructions will arrive in your inbox." };
  }

  @Post("auth/reset")
  async resetPassword(@Body() body: unknown) {
    const { token, password } = z.object({ token: z.string().regex(/^[a-f0-9]{64}$/), password: z.string().min(12).max(128) }).parse(body);
    const passwordHash = hash(password);
    const userId = await db.$transaction(async tx => {
      const found = await tx.authToken.findUnique({ where: { id: tokenDigest(token) } });
      if (!found || found.kind !== "RESET" || found.consumedAt || found.expiresAt < new Date()) return fail(400, "Invalid or expired reset link.");
      const consumed = await tx.authToken.updateMany({ where: { id: found.id, consumedAt: null }, data: { consumedAt: new Date() } });
      if (!consumed.count) return fail(400, "Reset link already used.");
      await tx.user.update({ where: { id: found.userId }, data: { passwordHash, sessionVersion: { increment: 1 } } });
      return found.userId;
    });
    events.revoke(userId);
    return { message: "Password updated. Sign in with your new password." };
  }

  @Get("me")
  async me(@Headers("authorization") auth: string) { return identity(auth); }

  @Put("me")
  async update(@Headers("authorization") auth: string, @Body() body: unknown) {
    const user = await identity(auth);
    const updated = await db.user.update({ where: { id: user.id }, data: profileInput.parse(body), select: selfSelect });
    await profileChanged(user.id);
    return updated;
  }

  @Delete("me")
  async deleteAccount(@Headers("authorization") auth: string, @Body() body: unknown, @Res({ passthrough: true }) response: any) {
    const user = await identity(auth);
    const { password } = z.object({ password: z.string().min(1).max(128) }).parse(body);
    const teamId = await db.$transaction(async tx => {
      const membership = await tx.membership.findUnique({ where: { userId: user.id } });
      const team = membership ? await lockedTeam(tx, membership.teamId) : null;
      const stored = await tx.user.findUnique({ where: { id: user.id } });
      if (!stored || !passwordMatches(password, stored.passwordHash)) return fail(401, "Password is incorrect.");
      if (team) {
        if (team.members.length === 1) {
          await tx.application.deleteMany({ where: { teamId: team.id } });
          await tx.membership.deleteMany({ where: { teamId: team.id } });
          await tx.team.delete({ where: { id: team.id } });
        } else {
          if (team.ownerId === user.id) await tx.team.update({ where: { id: team.id }, data: { ownerId: team.members.find(member => member.userId !== user.id)!.userId } });
          await tx.membership.deleteMany({ where: { userId: user.id } });
        }
      }
      await tx.application.deleteMany({ where: { userId: user.id } });
      await tx.notice.deleteMany({ where: { userId: user.id } });
      await tx.mailJob.deleteMany({ where: { recipient: user.email } });
      await tx.user.delete({ where: { id: user.id } });
      return team?.id;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    events.revoke(user.id);
    if (teamId) events.teamUpdated(teamId);
    if (isProduction()) sessionCookie(response, "", true);
    return { deleted: true };
  }

  @Post("calendar/import")
  async calendar(@Headers("authorization") auth: string, @Body() body: unknown) {
    const user = await identity(auth);
    const input = z.object({ ics: z.string().min(1).max(1000000), weekStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), timezone: z.string().max(80).default("Europe/Bucharest") }).parse(body);
    const imported = await matching("/calendar/import", input) as any;
    await db.user.update({ where: { id: user.id }, data: { availability: imported.availability } });
    await profileChanged(user.id);
    return imported;
  }

  @Get("teams")
  async teams(@Headers("authorization") auth: string) {
    await identity(auth);
    return (await db.team.findMany({ include: teamInclude, orderBy: { createdAt: "asc" } })).map(publicTeam);
  }

  @Get("teams/rank")
  async rank(@Headers("authorization") auth: string, @Query("minCommonHours") minimum?: string) {
    const user = await identity(auth);
    const teams = (await db.team.findMany({ include: teamInclude })).map(publicTeam);
    const minCommonHours = z.coerce.number().min(0).max(168).parse(minimum ?? 0);
    const open = teams.filter(team => team.openSpots > 0);
    const ranked: any[] = [];
    for (let index = 0; index < open.length; index += 200) {
      ranked.push(...await matching("/rank", { profile: user, teams: open.slice(index, index + 200), minCommonHours }) as any[]);
    }
    return ranked.sort((a, b) => b.score - a.score || (a.teamId < b.teamId ? -1 : a.teamId > b.teamId ? 1 : 0));
  }

  @Get("teams/:id/candidates")
  async recommendedCandidates(@Headers("authorization") auth: string, @Param("id") id: string) {
    const user = await identity(auth);
    const team = await db.team.findUnique({ where: { id }, include: teamInclude });
    if (!team) return fail(404, "Team not found.");
    if (team.ownerId !== user.id) return fail(403, "Only the team lead can view recommendations.");
    if (team.members.length >= team.capacity) return [];
    const candidates = await db.user.findMany({ where: { memberships: { none: {} }, applications: { none: { teamId: id, status: "PENDING" } } }, select: userSelect, orderBy: { id: "asc" }, take: 2000 });
    const results = await matching("/candidates", { team: publicTeam(team), candidates }) as any[];
    const byId = new Map(candidates.map(candidate => [candidate.id, candidate]));
    return results.map(result => ({ ...result, candidate: byId.get(result.candidateId) }));
  }

  @Post("teams")
  async createTeam(@Headers("authorization") auth: string, @Body() body: unknown) {
    const user = await identity(auth);
    const input = teamInput.parse(body);
    const team = await db.team.create({ data: { ...input, ownerId: user.id, members: { create: { userId: user.id } } }, include: teamInclude });
    events.teamUpdated(team.id);
    return publicTeam(team);
  }

  @Get("teams/:id/workspace")
  async workspace(@Headers("authorization") auth: string, @Param("id") id: string, @Query("before") before?: string) {
    const user = await identity(auth);
    return db.$transaction(async tx => {
      const team = await workspaceTeam(tx, id, user.id);
      const cursor = before ? await tx.teamMessage.findFirst({ where: { id: z.string().max(80).parse(before), teamId: id } }) : null;
      if (before && !cursor) return fail(400, "Invalid message cursor.");
      const messages = await tx.teamMessage.findMany({ where: { teamId: id }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 51,
        ...(cursor ? { cursor: { id: cursor.id }, skip: 1 } : {}), include: { author: { select: { id: true, name: true } } } });
      const goals = await tx.teamGoal.findMany({ where: { teamId: id }, orderBy: [{ completed: "asc" }, { completedAt: { sort: "desc", nulls: "last" } }, { createdAt: "asc" }, { id: "asc" }] });
      return { projectStatus: team.projectStatus, goals, messages: messages.slice(0, 50).reverse(), hasMore: messages.length > 50 };
    });
  }

  @Put("teams/:id/project-status")
  async projectStatus(@Headers("authorization") auth: string, @Param("id") id: string, @Body() body: unknown) {
    const user = await identity(auth);
    const input = z.object({ status: z.enum(["NOT_STARTED", "IN_PROGRESS", "FINISHED"]) }).parse(body);
    const result = await db.$transaction(async tx => {
      await workspaceTeam(tx, id, user.id, true);
      return tx.team.update({ where: { id }, data: { projectStatus: input.status }, select: { projectStatus: true } });
    });
    await workspaceChanged(id);
    return result;
  }

  @Post("teams/:id/messages")
  async sendMessage(@Headers("authorization") auth: string, @Param("id") id: string, @Body() body: unknown) {
    const user = await identity(auth);
    const input = z.object({ body: z.string().trim().min(1).max(2000) }).parse(body);
    const result = await db.$transaction(async tx => {
      await workspaceTeam(tx, id, user.id);
      const recent = await tx.teamMessage.count({ where: { authorId: user.id, teamId: id, createdAt: { gte: new Date(Date.now() - 60000) } } });
      if (recent >= 30) return fail(429, "Please wait before sending more messages.");
      return tx.teamMessage.create({ data: { teamId: id, authorId: user.id, body: input.body }, include: { author: { select: { id: true, name: true } } } });
    });
    await workspaceChanged(id);
    return result;
  }

  @Post("teams/:id/goals")
  async createGoal(@Headers("authorization") auth: string, @Param("id") id: string, @Body() body: unknown) {
    const user = await identity(auth);
    const input = goalInput.parse(body);
    const result = await db.$transaction(async tx => {
      const team = await workspaceTeam(tx, id, user.id, true);
      if (input.assigneeId && !team.members.some(member => member.userId === input.assigneeId)) return fail(400, "Assign goals only to current team members.");
      if (await tx.teamGoal.count({ where: { teamId: id } }) >= 200) return fail(409, "This team already has 200 goals.");
      return tx.teamGoal.create({ data: { ...input, teamId: id } });
    });
    await workspaceChanged(id);
    return result;
  }

  @Put("teams/:id/goals/:goalId")
  async updateGoal(@Headers("authorization") auth: string, @Param("id") id: string, @Param("goalId") goalId: string, @Body() body: unknown) {
    const user = await identity(auth);
    const input = goalInput.parse(body);
    const result = await db.$transaction(async tx => {
      const team = await workspaceTeam(tx, id, user.id, true);
      if (input.assigneeId && !team.members.some(member => member.userId === input.assigneeId)) return fail(400, "Assign goals only to current team members.");
      const previous = await tx.teamGoal.findFirst({ where: { id: goalId, teamId: id } });
      if (!previous) return fail(404, "Goal not found.");
      return tx.teamGoal.update({ where: { id: goalId }, data: { ...input, ...(!input.completed ? { completionNotes: null, completedByName: null, completedAt: null } : { completedAt: previous.completedAt || new Date() }) } });
    });
    await workspaceChanged(id);
    return result;
  }

  @Post("teams/:id/goals/:goalId/finish")
  async finishGoal(@Headers("authorization") auth: string, @Param("id") id: string, @Param("goalId") goalId: string, @Body() body: unknown) {
    const user = await identity(auth);
    const { notes } = z.object({ notes: z.string().trim().min(1).max(2000).refine(value => value.split(/\s+/u).length <= 20, "Use at most 20 words.") }).parse(body);
    const result = await db.$transaction(async tx => {
      await workspaceTeam(tx, id, user.id);
      const goal = await tx.teamGoal.findFirst({ where: { id: goalId, teamId: id } });
      if (!goal) return fail(404, "Goal not found.");
      if (goal.assigneeId !== user.id) return fail(403, "Only the assigned member can finish this goal.");
      if (goal.completed) return fail(409, "This goal is already completed.");
      return tx.teamGoal.update({ where: { id: goalId }, data: { completed: true, completionNotes: notes, completedByName: user.name, completedAt: new Date() } });
    });
    await workspaceChanged(id);
    return result;
  }

  @Delete("teams/:id/goals/:goalId")
  async deleteGoal(@Headers("authorization") auth: string, @Param("id") id: string, @Param("goalId") goalId: string) {
    const user = await identity(auth);
    await db.$transaction(async tx => {
      await workspaceTeam(tx, id, user.id, true);
      const result = await tx.teamGoal.deleteMany({ where: { id: goalId, teamId: id } });
      if (!result.count) return fail(404, "Goal not found.");
    });
    await workspaceChanged(id);
    return { deleted: true };
  }

  @Post("teams/:id/leave")
  async leaveTeam(@Headers("authorization") auth: string, @Param("id") teamId: string) {
    const user = await identity(auth);
    const result = await db.$transaction(async tx => {
      const team = await lockedTeam(tx, teamId);
      if (!team.members.some(member => member.userId === user.id)) return fail(403, "You are not a member of this team.");
      if (team.members.length === 1) return fail(409, "You are the only member. Delete the team instead.");
      const nextOwnerId = team.ownerId === user.id ? team.members.find(member => member.userId !== user.id)!.userId : team.ownerId;
      if (nextOwnerId !== team.ownerId) await tx.team.update({ where: { id: teamId }, data: { ownerId: nextOwnerId } });
      await tx.application.deleteMany({ where: { teamId, userId: user.id } });
      await tx.teamGoal.updateMany({ where: { teamId, assigneeId: user.id }, data: { assigneeId: null } });
      await tx.membership.delete({ where: { userId: user.id } });
      return { ownerId: nextOwnerId, ownerChanged: nextOwnerId !== team.ownerId, name: team.name };
    });
    events.teamUpdated(teamId);
    await notice(result.ownerId, user.name + " left " + result.name + "." + (result.ownerChanged ? " You are now the team lead." : ""));
    return { teamId, left: true, ownerId: result.ownerId };
  }

  @Delete("teams/:id")
  async deleteTeam(@Headers("authorization") auth: string, @Param("id") teamId: string) {
    const user = await identity(auth);
    await db.$transaction(async tx => {
      const team = await lockedTeam(tx, teamId);
      if (team.ownerId !== user.id || !team.members.some(member => member.userId === user.id)) return fail(403, "Only the team lead can delete this team.");
      if (team.members.length !== 1) return fail(409, "You can delete a team only when you are its only member.");
      await tx.application.deleteMany({ where: { teamId } });
      await tx.membership.deleteMany({ where: { teamId } });
      await tx.team.delete({ where: { id: teamId } });
    });
    events.teamUpdated(teamId);
    return { teamId, deleted: true };
  }

  @Post("applications/:id/withdraw")
  async withdraw(@Headers("authorization") auth: string, @Param("id") id: string) {
    const user = await identity(auth);
    return resolveOwnRequest(id, user.id, "APPLICATION", "WITHDRAWN");
  }

  @Post("invitations/:id/decline")
  async declineInvitation(@Headers("authorization") auth: string, @Param("id") id: string) {
    const user = await identity(auth);
    return resolveOwnRequest(id, user.id, "INVITE", "DECLINED");
  }

  @Post("teams/:id/apply")
  async apply(@Headers("authorization") auth: string, @Param("id") teamId: string) {
    const user = await identity(auth);
    const application = await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "Team" WHERE id = ${teamId} FOR UPDATE`;
      const team = await tx.team.findUnique({ where: { id: teamId }, include: { members: true } });
      if (!team) return fail(404, "Team not found.");
      if (team.members.length >= team.capacity) return fail(409, "Team is full.");
      if (await tx.membership.findUnique({ where: { userId: user.id } })) return fail(409, "You already belong to a team.");
      return submitRequest(tx, teamId, user.id, "APPLICATION");
    });
    const team = await db.team.findUniqueOrThrow({ where: { id: teamId } });
    await notice(team.ownerId, user.name + " applied to " + team.name + ".");
    events.teamUpdated(teamId);
    return application;
  }

  @Get("applications")
  async applications(@Headers("authorization") auth: string) {
    const user = await identity(auth);
    return db.application.findMany({ where: { OR: [{ team: { ownerId: user.id } }, { userId: user.id }] }, include: { user: { select: userSelect }, team: true }, orderBy: { createdAt: "desc" } });
  }

  @Post("applications/:id/approve")
  async approve(@Headers("authorization") auth: string, @Param("id") id: string) {
    const user = await identity(auth);
    return admit(id, user.id, false);
  }

  @Post("applications/:id/reject")
  async reject(@Headers("authorization") auth: string, @Param("id") id: string) {
    const user = await identity(auth);
    const result = await db.$transaction(async tx => {
      const found = await tx.application.findUnique({ where: { id } });
      if (!found) return fail(404, "Application not found.");
      await tx.$queryRaw`SELECT id FROM "Team" WHERE id = ${found.teamId} FOR UPDATE`;
      const application = await tx.application.findUniqueOrThrow({ where: { id }, include: { team: true } });
      if (application.team.ownerId !== user.id) return fail(403, "Only the team owner can reject applications.");
      if (application.status !== "PENDING") return fail(409, "Application already resolved.");
      return tx.application.update({ where: { id }, data: { status: "REJECTED" } });
    });
    await notice(result.userId, "Your application was declined.");
    events.teamUpdated(result.teamId);
    return result;
  }

  @Post("teams/:id/invite")
  async invite(@Headers("authorization") auth: string, @Param("id") teamId: string, @Body() body: unknown) {
    const user = await identity(auth);
    const { email } = z.object({ email: z.string().email().toLowerCase() }).parse(body);
    const invitation = await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "Team" WHERE id = ${teamId} FOR UPDATE`;
      const team = await tx.team.findUnique({ where: { id: teamId }, include: { members: true } });
      if (!team) return fail(404, "Team not found.");
      if (team.ownerId !== user.id) return fail(403, "Only the team owner can invite.");
      if (team.members.length >= team.capacity) return fail(409, "Team is full.");
      const target = await tx.user.findUnique({ where: { email } });
      if (!target) return fail(404, "Student not found.");
      if (await tx.membership.findUnique({ where: { userId: target.id } })) return fail(409, "Student already belongs to a team.");
      const request = await submitRequest(tx, teamId, target.id, "INVITE");
      await tx.mailJob.create({ data: { recipient: target.email, subject: "Invitation to " + team.name,
        text: user.name + " invited you to " + team.name + ". Sign in to accept or decline: " + (process.env.PUBLIC_WEB_URL || "http://localhost:3000") + "\nThe invitation remains subject to team capacity." } });
      return request;
    });
    await notice(invitation.userId, "You received a team invitation.");
    events.teamUpdated(teamId);
    return invitation;
  }

  @Post("invitations/:id/accept")
  async accept(@Headers("authorization") auth: string, @Param("id") id: string) {
    const user = await identity(auth);
    return admit(id, user.id, true);
  }

  @Get("notifications")
  async notifications(@Headers("authorization") auth: string) {
    const user = await identity(auth);
    return db.notice.findMany({ where: { userId: user.id }, orderBy: { createdAt: "desc" }, take: 30 });
  }

  @Post("notifications/read")
  async readNotifications(@Headers("authorization") auth: string) {
    const user = await identity(auth);
    await db.notice.updateMany({ where: { userId: user.id, readAt: null }, data: { readAt: new Date() } });
    return { read: true };
  }

  @Get("teams/:id/roster")
  async roster(@Headers("authorization") auth: string, @Param("id") id: string) {
    const user = await identity(auth);
    const team = await db.team.findUnique({ where: { id }, include: teamInclude });
    if (!team) return fail(404, "Team not found.");
    if (team.ownerId !== user.id) return fail(403, "Only the team owner can export.");
    const escape = (value: string) => '"' + (/^[=+@\-\t\r]/.test(value) ? "'" : "") + value.replace(/"/g, '""') + '"';
    return { filename: "roster.csv", csv: "name,email,skills\r\n" + team.members.map(m => [m.user.name, m.user.email, m.user.skills.join("; ")].map(escape).join(",")).join("\r\n") };
  }
}

async function admit(id: string, actorId: string, invitation: boolean) {
  const result = await db.$transaction(async tx => {
    const found = await tx.application.findUnique({ where: { id } });
    if (!found) return fail(404, "Application not found.");
    await tx.$queryRaw`SELECT id FROM "Team" WHERE id = ${found.teamId} FOR UPDATE`;
    const application = await tx.application.findUniqueOrThrow({ where: { id }, include: { team: { include: { members: true } } } });
    if (invitation ? application.kind !== "INVITE" || application.userId !== actorId : application.kind !== "APPLICATION" || application.team.ownerId !== actorId) return fail(403, "You cannot approve this request.");
    if (application.status !== "PENDING") return fail(409, "Request already resolved.");
    if (application.team.members.length >= application.team.capacity) return fail(409, "Team is full.");
    if (await tx.membership.findUnique({ where: { userId: application.userId } })) return fail(409, "Student already belongs to a team.");
    await tx.membership.create({ data: { teamId: application.teamId, userId: application.userId } });
    const approved = await tx.application.update({ where: { id }, data: { status: "APPROVED" } });
    const closing: Prisma.ApplicationWhereInput[] = [{ userId: application.userId, id: { not: id } }];
    if (application.team.members.length + 1 >= application.team.capacity) closing.push({ teamId: application.teamId, id: { not: id } });
    await tx.application.updateMany({ where: { status: "PENDING", OR: closing }, data: { status: "CLOSED" } });
    return approved;
  });
  await notice(result.userId, "You joined a team.");
  events.teamUpdated(result.teamId);
  return result;
}

async function resolveOwnRequest(id: string, actorId: string, kind: string, status: string) {
  const result = await db.$transaction(async tx => {
    const found = await tx.application.findUnique({ where: { id } });
    if (!found) return fail(404, "Request not found.");
    const team = await lockedTeam(tx, found.teamId);
    const application = await tx.application.findUniqueOrThrow({ where: { id } });
    if (application.userId !== actorId || application.kind !== kind) return fail(403, "This request is not yours.");
    if (application.status !== "PENDING") return fail(409, "Request already resolved.");
    const updated = await tx.application.update({ where: { id }, data: { status } });
    return { ...updated, ownerId: team.ownerId };
  });
  events.teamUpdated(result.teamId);
  await notice(result.ownerId, status === "WITHDRAWN" ? "A student withdrew an application." : "A student declined an invitation.");
  return result;
}

async function seed() {
  if (process.env.DEMO_SEED !== "true") return;
  await seedDemo(db, hash);
}

@Injectable()
class Lifecycle {
  async onApplicationShutdown() {
    stopMail();
    await events?.close();
    await db.$disconnect();
  }
}

@Module({ controllers: [Api], providers: [Lifecycle] })
class AppModule {}

async function bootstrap() {
  validateRuntime();
  await db.$connect();
  await seed();
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  const origins = (process.env.WEB_ORIGINS || "http://localhost:3000,http://127.0.0.1:3000").split(",");
  configureHttp(app, origins);
  app.useGlobalFilters(new ApiErrors());
  events = attachRealtime(app.getHttpServer(), async token => {
    const payload = await jwt.verifyAsync(token);
    await identity("Bearer " + token);
    return payload;
  }, origins);
  stopMail = startMailWorker(db);
  app.enableShutdownHooks();
  await app.listen(Number(process.env.PORT || 8000), "0.0.0.0");
}
bootstrap().catch(error => { console.error(error); process.exit(1); });
