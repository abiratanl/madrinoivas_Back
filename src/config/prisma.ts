import path from 'path';

// Ensures the .env is read from the project root regardless of where the process starts
import dotenv from 'dotenv';

import { PrismaClient, type Prisma } from '@prisma/client';

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

// Reuse a single PrismaClient across tsx watch restarts / hot reloads
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

const logLevels: Prisma.LogLevel[] =
  process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'];

const prisma = globalForPrisma.prisma ?? new PrismaClient({ log: logLevels });

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.prisma = prisma;
}

// `export =` keeps compatibility with existing CommonJS consumers:
// `const prisma = require('../config/prisma')` returns the client directly.
export = prisma;
