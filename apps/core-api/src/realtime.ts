import type { Server as HttpServer } from "node:http";
import { Server } from "socket.io";

function cookieToken(header?: string) {
  const cookie = header?.split(";").map(part => part.trim()).find(part => part.startsWith("roster_session="));
  return cookie ? cookie.slice("roster_session=".length) : undefined;
}

export function attachRealtime(
  server: HttpServer,
  verify: (token: string) => Promise<{ sub: string }>,
  origins: string[],
) {
  const io = new Server(server, {
    cors: { origin: origins, credentials: true },
    maxHttpBufferSize: 10000,
  });

  io.use(async (socket, next) => {
    try {
      const origin = socket.handshake.headers.origin;
      if (origin && origins.length > 0 && !origins.includes(origin)) {
        throw new Error("Invalid origin");
      }
      const authToken = typeof socket.handshake.auth?.token === "string" ? socket.handshake.auth.token : undefined;
      const sessionToken = !authToken ? cookieToken(socket.handshake.headers.cookie) : undefined;
      if (sessionToken && (!origin || origins.length === 0 || !origins.includes(origin))) {
        throw new Error("Invalid origin");
      }
      const token = authToken || sessionToken;
      if (!token) throw new Error("Missing token");
      const identity = await verify(token);
      if (typeof identity.sub !== "string") throw new Error("Invalid identity");
      socket.data.userId = identity.sub;
      next();
    } catch {
      next(new Error("Unauthorized"));
    }
  });

  io.on("connection", socket => {
    socket.join("user:" + socket.data.userId);
  });

  return {
    teamUpdated: (teamId: string) => io.emit("team.updated", { teamId }),
    workspaceUpdated: (teamId: string, userIds: string[]) => {
      for (const userId of new Set(userIds)) {
        io.to("user:" + userId).emit("workspace.updated", { teamId });
      }
    },
    notify: (userId: string, notice: unknown) => io.to("user:" + userId).emit("notification", notice),
    revoke: (userId: string) => {
      io.in("user:" + userId).disconnectSockets(true);
    },
    close: () => io.close(),
  };
}
