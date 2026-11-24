/**
 * One-off data migration: MySQL (legacy madri_db) -> PostgreSQL/Neon via Prisma.
 *
 * Reads every table from the legacy MySQL server (recovery container on
 * 127.0.0.1:3307) and inserts rows through the Prisma client, so column types
 * are normalized automatically (tinyint(1) -> boolean, datetime -> timestamp,
 * enums, JSON). Existing rows in PostgreSQL are preserved (skipDuplicates).
 *
 * Usage: node src/scripts/migrateMysqlData.js
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const prisma = require('../config/prisma');

// The recovery MySQL container shares its socket via a host bind mount
// (TCP is unreliable with innodb_force_recovery), so connect through it.
const MYSQL_CONFIG = {
  socketPath: process.env.MYSQL_LEGACY_SOCKET || '/tmp/mysql-sock/mysqld.sock',
  user: process.env.MYSQL_LEGACY_USER || 'root',
  password: process.env.MYSQL_LEGACY_PASSWORD || '',
  database: process.env.MYSQL_LEGACY_DATABASE || 'madri_db',
};

// Insertion order respects foreign key dependencies.
const TABLE_ORDER = [
  'stores',
  'users',
  'categories', // self-referencing: handled in two passes (parents first)
  'collections',
  'products',
  'product_images',
  'product_logs',
  'product_transfers',
  'banners',
  'customers',
  'addresses',
  'contacts',
  'rentals',
  'rental_items',
  'installments',
  'payments',
  'receipts',
  'contracts',
];

const SCALAR_TYPES = new Set([
  'String',
  'Boolean',
  'Int',
  'BigInt',
  'Float',
  'Decimal',
  'DateTime',
  'Json',
  'Bytes',
]);

/**
 * Parses prisma/schema.prisma and returns, per @@map table name:
 * { delegate, fields: { fieldName: 'String'|'Boolean'|...|<EnumName> } }
 */
function parseSchema() {
  const schemaPath = path.join(__dirname, '..', '..', 'prisma', 'schema.prisma');
  const schema = fs.readFileSync(schemaPath, 'utf8');

  const enumNames = new Set();
  for (const match of schema.matchAll(/enum\s+(\w+)\s*\{/g)) {
    enumNames.add(match[1]);
  }

  const tables = {};
  const modelRegex = /model\s+(\w+)\s*\{([\s\S]*?)\n\}/g;
  for (const modelMatch of schema.matchAll(modelRegex)) {
    const modelName = modelMatch[1];
    const body = modelMatch[2];

    const mapMatch = body.match(/@@map\("(\w+)"\)/);
    if (!mapMatch) continue;
    const tableName = mapMatch[1];

    const fields = {};
    for (const line of body.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('@@')) continue;
      const parts = trimmed.split(/\s+/);
      if (parts.length < 2) continue;
      const fieldName = parts[0];
      const rawType = parts[1].replace(/[?[\]]/g, '');
      // Keep scalar columns and enums; skip relation fields (model types with
      // a relation attribute or array types are not scalars/enums).
      if (SCALAR_TYPES.has(rawType) || enumNames.has(rawType)) {
        fields[fieldName] = rawType;
      }
    }

    const delegate = modelName.charAt(0).toLowerCase() + modelName.slice(1);
    tables[tableName] = { delegate, fields };
  }
  return tables;
}

function toBoolean(value) {
  if (value === null || value === undefined) return value;
  if (Buffer.isBuffer(value)) return value.length > 0 && value[0] !== 0;
  if (typeof value === 'string') return value !== '0' && value !== '' && value.toLowerCase() !== 'false';
  return Boolean(value);
}

function toDate(value) {
  if (value === null || value === undefined) return value;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/**
 * Normalizes a raw MySQL row into a Prisma create() payload, dropping columns
 * unknown to the model and converting booleans, dates and JSON.
 */
function normalizeRow(row, fields) {
  const data = {};
  for (const [key, value] of Object.entries(row)) {
    const type = fields[key];
    if (!type) continue; // column removed/renamed in the Prisma schema
    if (value === null) {
      data[key] = null;
      continue;
    }
    switch (type) {
      case 'Boolean':
        data[key] = toBoolean(value);
        break;
      case 'DateTime':
        data[key] = toDate(value);
        break;
      case 'Json': {
        if (typeof value === 'string') {
          try {
            data[key] = JSON.parse(value);
          } catch {
            data[key] = null;
          }
        } else {
          data[key] = value;
        }
        break;
      }
      case 'Int':
        data[key] = Number(value);
        break;
      default:
        // MySQL ENUM '' is not a valid Prisma enum value
        data[key] = value === '' ? null : value;
    }
  }
  return data;
}

async function migrateTable(conn, tableName, meta) {
  const [rows] = await conn.query(`SELECT * FROM \`${tableName}\``);
  const normalized = rows.map((row) => normalizeRow(row, meta.fields));

  let inserted = 0;
  if (tableName === 'categories') {
    // Self-referencing hierarchy: insert roots first, then children.
    const roots = normalized.filter((r) => !r.parent_id);
    const children = normalized.filter((r) => r.parent_id);
    const r1 = await prisma[meta.delegate].createMany({ data: roots, skipDuplicates: true });
    const r2 = await prisma[meta.delegate].createMany({ data: children, skipDuplicates: true });
    inserted = r1.count + r2.count;
  } else if (normalized.length > 0) {
    const result = await prisma[meta.delegate].createMany({ data: normalized, skipDuplicates: true });
    inserted = result.count;
  }

  return { total: rows.length, inserted, skipped: rows.length - inserted };
}

async function main() {
  const tables = parseSchema();
  const conn = await mysql.createConnection(MYSQL_CONFIG);
  console.log(`Connected to legacy MySQL at ${MYSQL_CONFIG.socketPath}/${MYSQL_CONFIG.database}`);

  const summary = [];
  try {
    for (const tableName of TABLE_ORDER) {
      const meta = tables[tableName];
      if (!meta) {
        console.warn(`Skipping ${tableName}: not found in schema.prisma`);
        continue;
      }
      const result = await migrateTable(conn, tableName, meta);
      summary.push({ table: tableName, ...result });
      console.log(
        `${tableName.padEnd(20)} mysql=${result.total} inserted=${result.inserted} skipped=${result.skipped}`,
      );
    }
  } finally {
    await conn.end();
    await prisma.$disconnect();
  }

  const failed = summary.filter((s) => s.skipped > 0);
  if (failed.length > 0) {
    console.log('\nRows skipped (already existed in PostgreSQL or duplicates):');
    for (const f of failed) console.log(`  ${f.table}: ${f.skipped}`);
  }
  console.log('\nMigration finished.');
}

main().catch(async (error) => {
  console.error('Migration failed:', error);
  await prisma.$disconnect();
  process.exit(1);
});
