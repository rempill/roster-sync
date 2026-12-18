import { createRequire } from "node:module";
const require = createRequire(new URL("../package.json", import.meta.url));
const { PrismaClient } = require("@prisma/client");
const { seedDemo } = require("../dist/demo-seed");
const { scryptSync, randomBytes } = require("node:crypto");
if (process.env.APP_ENV !== "demo" || process.env.DEMO_SEED !== "true" || !process.argv.includes("--confirm-demo-reset")) throw new Error("Reset is allowed only in the demo workspace with --confirm-demo-reset.");
const db = new PrismaClient();
try {
  const users = await db.user.findMany();
  const demo = users.filter(user => /^(alex|mara|vlad|ioana|andrei)@stud\.ubbcluj\.ro$/.test(user.email) || /^demo\.student\.\d{2}@stud\.ubbcluj\.ro$/.test(user.email));
  const ids = demo.map(user => user.id);
  const teams = await db.team.findMany({ where: { ownerId: { in: ids } } });
  const teamIds = teams.map(team => team.id);
  await db.$transaction([
    db.mailJob.deleteMany({ where: { recipient: { in: demo.map(user => user.email) } } }),
    db.notice.deleteMany({ where: { userId: { in: ids } } }),
    db.application.deleteMany({ where: { OR: [{ userId: { in: ids } }, { teamId: { in: teamIds } }] } }),
    db.membership.deleteMany({ where: { OR: [{ userId: { in: ids } }, { teamId: { in: teamIds } }] } }),
    db.team.deleteMany({ where: { id: { in: teamIds } } }),
    db.user.deleteMany({ where: { id: { in: ids } } }),
    db.demoState.deleteMany({ where: { id: "demo2-v1" } }),
  ]);
  await seedDemo(db, password => { const salt = randomBytes(16).toString("hex"); return salt + ":" + scryptSync(password, salt, 64).toString("hex"); });
  console.log("Demo accounts and teams reset. Alex is free; Mara owns StudyFlow. Non-demo accounts remain.");
} finally { await db.$disconnect(); }
