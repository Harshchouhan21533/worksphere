import "dotenv/config";
import bcrypt from "bcryptjs";
import { db } from "../src/db";

async function seed() {
  const organization = await db.organization.upsert({
    where: { slug: "northstar-studio" },
    create: { name: "Northstar Studio", slug: "northstar-studio" },
    update: {},
  });
  const user = await db.user.upsert({
    where: { email: "owner@worksphere.local" },
    create: {
      name: "Alex Morgan",
      email: "owner@worksphere.local",
      passwordHash: await bcrypt.hash("WorkSphereDemo!2026", 12),
    },
    update: {},
  });
  await db.membership.upsert({
    where: { organizationId_userId: { organizationId: organization.id, userId: user.id } },
    create: { organizationId: organization.id, userId: user.id, role: "OWNER" },
    update: { role: "OWNER" },
  });
  const project = await db.project.upsert({
    where: { id: "demo-project-northstar" },
    create: {
      id: "demo-project-northstar",
      organizationId: organization.id,
      createdById: user.id,
      name: "Website refresh",
      description: "A thoughtful new home for the Northstar brand.",
      status: "ACTIVE",
    },
    update: { organizationId: organization.id, createdById: user.id },
  });
  await db.task.upsert({
    where: { id: "demo-task-discovery" },
    create: {
      id: "demo-task-discovery",
      organizationId: organization.id,
      projectId: project.id,
      assigneeId: user.id,
      title: "Gather feedback from customers",
      description: "Collect the first round of customer feedback.",
      status: "IN_PROGRESS",
      priority: 2,
    },
    update: { organizationId: organization.id, projectId: project.id, assigneeId: user.id },
  });
  await db.task.upsert({
    where: { id: "demo-task-design" },
    create: {
      id: "demo-task-design",
      organizationId: organization.id,
      projectId: project.id,
      assigneeId: user.id,
      title: "Review the first design direction",
      status: "TODO",
      priority: 1,
    },
    update: { organizationId: organization.id, projectId: project.id, assigneeId: user.id },
  });
  await db.milestone.upsert({
    where: { id: "demo-milestone-discovery" },
    create: {
      id: "demo-milestone-discovery",
      organizationId: organization.id,
      projectId: project.id,
      name: "Discovery complete",
      dueAt: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000),
    },
    update: { organizationId: organization.id, projectId: project.id },
  });
  console.log("Seeded Northstar Studio. Sign in with owner@worksphere.local / WorkSphereDemo!2026");
}

seed()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());