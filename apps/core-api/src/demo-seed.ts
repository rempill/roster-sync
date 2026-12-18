import { PrismaClient } from "@prisma/client";

export async function seedDemo(db: PrismaClient, hash: (password: string) => string) {
  if (await db.demoState.findUnique({ where: { id: "demo2-v1" } })) return;
  const availability = (pattern: number) => Array.from({ length: 336 }, (_, slot) => {
    const day = Math.floor(slot / 48), hour = slot % 48 / 2;
    if (day > 4) return 0;
    if (pattern === 0) return +(hour >= 9 && hour < 18);
    if (pattern === 1) return +(hour >= 13 && hour < 18);
    if (pattern === 2) return +(hour >= 9 && hour < 12);
    if (pattern === 3) return +([1, 3].includes(day) && hour >= 10 && hour < 16);
    return +([0, 2, 4].includes(day) && hour >= 14 && hour < 18);
  });
  const people = [
    { email: "alex@stud.ubbcluj.ro", name: "Alex Morgan", skills: ["React", "TypeScript"], ambition: 8, pattern: 0 },
    { email: "mara@stud.ubbcluj.ro", name: "Mara Pop", skills: ["Python", "Data science"], ambition: 9, pattern: 1 },
    { email: "vlad@stud.ubbcluj.ro", name: "Vlad Ionescu", skills: ["Figma", "UX"], ambition: 8, pattern: 2 },
    { email: "ioana@stud.ubbcluj.ro", name: "Ioana Radu", skills: ["Node.js", "PostgreSQL"], ambition: 7, pattern: 3 },
    { email: "andrei@stud.ubbcluj.ro", name: "Andrei Stan", skills: ["Docker", "Python"], ambition: 9, pattern: 4 },
  ];
  const skillSets = [["React", "TypeScript"], ["Python", "Data science"], ["Figma", "UX"], ["Node.js", "PostgreSQL"], ["Docker", "Python"], ["Java", "Testing"]];
  for (let index = 1; index <= 55; index++) people.push({
    email: "demo.student." + String(index).padStart(2, "0") + "@stud.ubbcluj.ro",
    name: "Demo Student " + String(index).padStart(2, "0"),
    skills: skillSets[index % skillSets.length], ambition: 5 + index % 6, pattern: index % 5,
  });
  const passwordHash = hash("Demo12345!");
  await db.$transaction(async tx => {
    const users = [];
    for (const person of people) {
      const { pattern, ...profile } = person;
      users.push(await tx.user.upsert({ where: { email: person.email }, update: {}, create: { ...profile, passwordHash, emailVerified: true, availability: availability(pattern) } }));
    }
    const projects = [
      { id: "demo-studyflow", name: "StudyFlow", description: "A smarter workspace for students. Build a beautiful app that turns study chaos into focus.", requiredSkills: ["React", "TypeScript", "Python"], ownerId: users[1].id, capacity: 4 },
      { id: "demo-campus", name: "Campus Connect", description: "Bring the campus together with a real-time hub for events, clubs and student life.", requiredSkills: ["React", "Figma", "Node.js"], ownerId: users[2].id, capacity: 3 },
      { id: "demo-green", name: "Green Route", description: "Help students discover a greener commute with open data and thoughtful design.", requiredSkills: ["Python", "PostgreSQL", "Docker"], ownerId: users[3].id, capacity: 3 },
    ];
    const names = ["Lab Partner", "Open Campus", "Budget Buddy", "Research Hub", "Code Review", "Study Maps", "Food Share", "Book Swap", "Data Lens", "Quiz Garden", "Access Campus", "Team Pulse"];
    for (let index = 0; index < names.length; index++) projects.push({
      id: "demo2-team-" + (index + 1), name: names[index],
      description: "A fictional university project exploring " + names[index].toLowerCase() + ". Join a team with complementary skills and a shared schedule.",
      requiredSkills: [...skillSets[index % skillSets.length], index % 2 ? "Python" : "React"],
      ownerId: users[index + 5].id, capacity: 3 + index % 3,
    });
    for (const project of projects) {
      if (await tx.team.findUnique({ where: { id: project.id } })) continue;
      if (await tx.membership.findUnique({ where: { userId: project.ownerId } })) continue;
      await tx.team.create({ data: { ...project, members: { create: { userId: project.ownerId } } } });
    }
    for (let index = 0; index < 12; index++) {
      const team = await tx.team.findUnique({ where: { id: "demo2-team-" + (index + 1) }, include: { members: true } });
      const user = users[index + 25];
      if (team && team.members.length < team.capacity && !await tx.membership.findUnique({ where: { userId: user.id } })) {
        await tx.membership.create({ data: { userId: user.id, teamId: team.id } });
      }
    }
    await tx.demoState.create({ data: { id: "demo2-v1" } });
  }, { timeout: 30000 });
}
