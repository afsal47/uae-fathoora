/**
 * Rebuild prisma/schema.prisma from prisma/models/*.prisma
 * so both the combined schema and separate model files stay in sync.
 *
 * Usage (from backend/):
 *   node scripts/sync-prisma-schema.js
 */
const fs = require('fs');
const path = require('path');

const backendRoot = path.join(__dirname, '..');
const modelsDir = path.join(backendRoot, 'prisma', 'models');
const schemaFile = path.join(backendRoot, 'prisma', 'schema.prisma');

const header = `generator client {
  provider      = "prisma-client-js"
  binaryTargets = ["native", "debian-openssl-3.0.x"]
}

datasource db {
  provider = "sqlserver"
  url      = env("DATABASE_URL")
}

`;

const files = fs
  .readdirSync(modelsDir)
  .filter((f) => f.endsWith('.prisma'))
  .sort((a, b) => a.localeCompare(b));

if (files.length === 0) {
  console.error(`No model files found in ${modelsDir}`);
  process.exit(1);
}

const bodies = files.map((f) =>
  fs.readFileSync(path.join(modelsDir, f), 'utf8').trimEnd(),
);

fs.writeFileSync(schemaFile, `${header}${bodies.join('\n\n')}\n`);
console.log(`Synced ${files.length} models into prisma/schema.prisma`);
files.forEach((f) => console.log(`  - ${f}`));
