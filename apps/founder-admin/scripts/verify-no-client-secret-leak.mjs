import fs from "node:fs";
import path from "node:path";

const STATIC_DIR = path.resolve(process.cwd(), ".next", "static");

const FORBIDDEN_MARKERS = [
  "SUPABASE_SERVICE_ROLE_KEY",
  "service_role",
  "founder-supabase",
  "getFounderSupabaseClient",
  "FOUNDER_SUPABASE_NOT_CONFIGURED",
];

// Include actual configured secret value if present in environment
const envSecret = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
if (envSecret && envSecret.length >= 16) {
  FORBIDDEN_MARKERS.push(envSecret);
}

// Always check against the standard local Supabase demo service-role JWT
FORBIDDEN_MARKERS.push(
  "EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU",
);

function walkFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkFiles(full));
    } else {
      out.push(full);
    }
  }
  return out;
}

if (!fs.existsSync(STATIC_DIR)) {
  console.error(`ERROR: ${STATIC_DIR} not found. Run 'pnpm --filter @sarai/founder-admin build' first.`);
  process.exit(1);
}

const files = walkFiles(STATIC_DIR);
const leaks = [];

for (const file of files) {
  const ext = path.extname(file).toLowerCase();
  if (![".js", ".mjs", ".cjs", ".css", ".json", ".map", ".html"].includes(ext)) {
    continue;
  }
  const content = fs.readFileSync(file, "utf8");
  for (const marker of FORBIDDEN_MARKERS) {
    if (content.includes(marker)) {
      leaks.push({
        file: path.relative(process.cwd(), file),
        marker: marker === envSecret ? "<ACTUAL_SUPABASE_SERVICE_ROLE_KEY>" : marker,
      });
    }
  }
}

if (leaks.length > 0) {
  console.error("SECRET LEAK DETECTED in client bundles:");
  for (const leak of leaks) {
    console.error(`  - ${leak.file}: matched "${leak.marker}"`);
  }
  process.exit(1);
}

console.log(`PASS: Scanned ${files.length} files under .next/static — 0 service-role secret leaks found.`);
