import { createRequire } from "node:module";
const require = createRequire(new URL("../package.json", import.meta.url));
const { PrismaClient } = require("@prisma/client");
const db = new PrismaClient();
try {
  const users = await db.user.findMany({ select: { id: true, email: true } });
  const demo = users.filter(user => /^(alex|mara|vlad|ioana|andrei)@stud\.ubbcluj\.ro$/.test(user.email) || /^demo\.student\.\d{2}@stud\.ubbcluj\.ro$/.test(user.email));
  const alex = demo.find(user => user.email === "alex@stud.ubbcluj.ro");
  const mara = demo.find(user => user.email === "mara@stud.ubbcluj.ro");
  const studyflow = await db.team.findUnique({ where: { id: "demo-studyflow" }, include: { members: true } });
  const alexMembership = alex ? await db.membership.findUnique({ where: { userId: alex.id } }) : null;
  const ready = !!alex && !!mara && !alexMembership && studyflow?.ownerId === mara.id && studyflow.members.length < studyflow.capacity;
  console.log(JSON.stringify({ checkedAt: new Date().toISOString(), demoStudents: demo.length, totalUsers: users.length, teams: await db.team.count(),
    alexFree: !!alex && !alexMembership, maraLeadsStudyflow: studyflow?.ownerId === mara?.id,
    studyflowOpenPositions: studyflow ? studyflow.capacity - studyflow.members.length : 0, readyForDemo: ready }, null, 2));
} finally { await db.$disconnect(); }
