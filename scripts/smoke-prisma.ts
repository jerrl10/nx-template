import 'dotenv/config';
import { prisma } from '../libs/data-access-prisma/src/client';

async function main() {
  const users = await prisma.user.findMany({
    include: { sparkmaps: true }
  });
  console.log(JSON.stringify(users, null, 2));
}
main().finally(() => prisma.$disconnect());