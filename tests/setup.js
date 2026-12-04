// Jest setup: loads the .env and, when running the test suite, points Prisma
// to the dedicated test database (falls back to DATABASE_URL when
// DATABASE_URL_TEST is not configured).
require('dotenv').config();

if (process.env.NODE_ENV === 'test' && process.env.DATABASE_URL_TEST) {
  process.env.DATABASE_URL = process.env.DATABASE_URL_TEST;
}
