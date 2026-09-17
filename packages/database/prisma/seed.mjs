import 'dotenv/config';

import { createPrismaClient } from '../dist/prisma-client.js';

const email = process.env.SEED_DEMO_EMAIL?.trim().toLowerCase();
const passwordHash = process.env.SEED_DEMO_PASSWORD_HASH;

if (email === undefined && passwordHash === undefined) {
  console.log(
    'Seed skipped: set SEED_DEMO_EMAIL and SEED_DEMO_PASSWORD_HASH to create a demo user.',
  );
  process.exit(0);
}

if (email === undefined || passwordHash === undefined) {
  throw new Error('SEED_DEMO_EMAIL and SEED_DEMO_PASSWORD_HASH must be provided together.');
}

const databaseUrl = process.env.DATABASE_URL;
if (databaseUrl === undefined) {
  throw new Error('DATABASE_URL is required.');
}

const prisma = createPrismaClient(databaseUrl);

try {
  await prisma.user.upsert({
    where: { email },
    update: { displayName: 'Demo Instructor', passwordHash },
    create: { email, displayName: 'Demo Instructor', passwordHash },
  });
  console.log(`Seeded demo instructor: ${email}`);
} finally {
  await prisma.$disconnect();
}
