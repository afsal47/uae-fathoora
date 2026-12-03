/**
 * Run prisma/seeds/seed-hub-ingest.sql against DATABASE_URL from .env
 *
 * Usage (from backend/):
 *   npm run prisma:seed:hub-ingest
 */
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const backendRoot = path.join(__dirname, '..');
const seedFile = path.join(backendRoot, 'prisma', 'seeds', 'seed-hub-ingest.sql');
const schemaFile = path.join(backendRoot, 'prisma', 'schema.prisma');
const envFile = path.join(backendRoot, '.env');
const prismaBin = path.join(
  backendRoot,
  'node_modules',
  '.bin',
  process.platform === 'win32' ? 'prisma.cmd' : 'prisma',
);

function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return;
  const text = fs.readFileSync(filePath, 'utf8');
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

function quote(value) {
  return `"${String(value).replace(/"/g, '\\"')}"`;
}

loadEnvFile(envFile);

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is missing. Set it in backend/.env');
  process.exit(1);
}

if (!fs.existsSync(seedFile)) {
  console.error(`Seed file not found: ${seedFile}`);
  process.exit(1);
}

if (!fs.existsSync(prismaBin)) {
  console.error(`Prisma CLI not found at ${prismaBin}. Run npm install first.`);
  process.exit(1);
}

console.log(`Running HUB_INGEST seed:\n  ${seedFile}`);

const command = [
  quote(prismaBin),
  'db',
  'execute',
  '--file',
  quote(seedFile),
  '--schema',
  quote(schemaFile),
].join(' ');

const result = spawnSync(command, {
  cwd: backendRoot,
  env: process.env,
  stdio: 'inherit',
  shell: true,
});

if (result.error) {
  console.error(result.error);
  process.exit(1);
}

if (result.status !== 0) {
  console.error(`Seed failed with exit code ${result.status ?? 1}`);
  process.exit(result.status ?? 1);
}

console.log('HUB_INGEST seed completed successfully.');
console.log('Ensure backend/.env has: HUB_INGEST_ENABLED=true');
