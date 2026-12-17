import 'dotenv/config';

import { createPrismaClient } from '../dist/prisma-client.js';

const seedLocalDemo = process.env.SEED_LOCAL_DEMO === 'true';
const configuredEmail = process.env.SEED_DEMO_EMAIL?.trim().toLowerCase();
const configuredHash = process.env.SEED_DEMO_PASSWORD_HASH;

if ((configuredEmail === undefined) !== (configuredHash === undefined)) {
  throw new Error('SEED_DEMO_EMAIL and SEED_DEMO_PASSWORD_HASH must be provided together.');
}

const email = configuredEmail ?? (seedLocalDemo ? 'admin@gmail.com' : undefined);
// Argon2id hash of the documented local demo password.
const localPasswordHash =
  '$argon2id$v=19$m=19456,p=1,t=2$2h5F1GFeV0ZZlxWVaRNM9Q$5tjsZ3DxOR8MoBiQyyBMtQc0uOeXh7cYJ0s6xlBmRNk';
const passwordHash = configuredHash ?? (seedLocalDemo ? localPasswordHash : undefined);

if (email === undefined || passwordHash === undefined) {
  console.log(
    'Seed skipped: set SEED_DEMO_EMAIL and SEED_DEMO_PASSWORD_HASH to create a demo user.',
  );
  process.exit(0);
}

const databaseUrl = process.env.DATABASE_URL;
if (databaseUrl === undefined) {
  throw new Error('DATABASE_URL is required.');
}

const prisma = createPrismaClient(databaseUrl);

try {
  await prisma.user.upsert({
    where: { email },
    update: seedLocalDemo ? {} : { displayName: 'Demo Instructor', passwordHash },
    create: { email, displayName: 'Demo Instructor', passwordHash },
  });
  console.log(`Seeded demo instructor: ${email}`);
} finally {
  await prisma.$disconnect();
}
