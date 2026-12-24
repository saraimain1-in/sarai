import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");

const args = new Set(process.argv.slice(2));
const skipDb = args.has("--no-db");
const skipFunctions = args.has("--no-functions");
const skipFounder = args.has("--no-founder");

const IS_WIN = process.platform === "win32";
const RESET = "\x1b[0m";

const COLORS = {
  db: "\x1b[32m", // green
  staff: "\x1b[36m", // cyan
  guest: "\x1b[35m", // magenta
  founder: "\x1b[33m", // yellow
  funcs: "\x1b[34m", // blue
  err: "\x1b[31m", // red
  dim: "\x1b[90m", // gray
};

function checkPortOpen(port, host = "127.0.0.1", timeoutMs = 800) {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    const done = (ok) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));
    socket.connect(port, host);
  });
}

function logLine(prefix, color, line) {
  process.stdout.write(`${color}[${prefix}]${RESET} ${line}\n`);
}

function pipePrefixed(stream, prefix, color, isErr = false) {
  let buf = "";
  const writer = isErr ? process.stderr : process.stdout;
  stream.setEncoding("utf8");
  stream.on("data", (chunk) => {
    buf += chunk;
    const lines = buf.split(/\r?\n/);
    buf = lines.pop() ?? "";
    for (const line of lines) {
      writer.write(`${color}[${prefix}]${RESET} ${line}\n`);
    }
  });
  stream.on("end", () => {
    if (buf.length > 0) {
      writer.write(`${color}[${prefix}]${RESET} ${buf}\n`);
    }
  });
}

function printBanner() {
  const lines = [
    "┌──────────────────────────────────────────────────────────────┐",
    "│  SARAI DESK — LOCAL DEV STACK                                │",
    "├──────────────────────────────────────────────────────────────┤",
    "│  Staff / Owner / Kitchen : http://localhost:8081             │",
    "│  Guest QR & Self Checkin : http://localhost:3000             │",
  ];
  if (!skipFounder) {
    lines.push("│  Founder Admin (Local)   : http://127.0.0.1:3001             │");
  }
  lines.push("│  Supabase API / Funcs    : http://127.0.0.1:54321            │");
  lines.push("│  Supabase Studio         : http://127.0.0.1:54323            │");
  lines.push("├──────────────────────────────────────────────────────────────┤");
  lines.push("│  Press Ctrl+C to stop app servers (Docker DB stays warm)     │");
  lines.push("│  Run `pnpm db:stop` when you want to stop Supabase Docker    │");
  lines.push("└──────────────────────────────────────────────────────────────┘");
  process.stdout.write(`\n${lines.join("\n")}\n\n`);
}

function ensureSupabase() {
  return checkPortOpen(54321, "127.0.0.1").then((isOpen) => {
    if (isOpen) {
      logLine("SUPABASE", COLORS.db, "Already running on http://127.0.0.1:54321");
      return true;
    }
    if (skipDb) {
      logLine("SUPABASE", COLORS.dim, "Skipping DB auto-start (--no-db)");
      return true;
    }
    logLine("SUPABASE", COLORS.db, "Starting local Supabase stack via Docker...");
    const result = spawnSync("pnpm --filter @sarai/supabase run start", {
      cwd: ROOT_DIR,
      stdio: "inherit",
      shell: true,
    });
    if (result.status !== 0) {
      process.stderr.write(
        `\n${COLORS.err}[SUPABASE]${RESET} Failed to start Supabase. Start Docker Desktop and re-run \`pnpm dev\`.\n`,
      );
      return false;
    }
    return true;
  });
}

function buildServices() {
  const services = [
    {
      name: "STAFF  ",
      color: COLORS.staff,
      command: "pnpm --filter @sarai/staff-android run web",
      env: { ...process.env, EXPO_NO_TELEMETRY: "1" },
    },
    {
      name: "GUEST  ",
      color: COLORS.guest,
      command: "pnpm --filter @sarai/guest-web run dev",
      env: { ...process.env },
    },
  ];

  if (!skipFounder) {
    services.push({
      name: "FOUNDER",
      color: COLORS.founder,
      command: "pnpm --filter @sarai/founder-admin run dev",
      env: { ...process.env },
    });
  }

  if (!skipFunctions) {
    const envFilePath = path.join(ROOT_DIR, "packages", "supabase", "supabase", ".env.local");
    const hasEnvFile = fs.existsSync(envFilePath);
    const fnCmd = hasEnvFile
      ? "pnpm --filter @sarai/supabase exec supabase functions serve --no-verify-jwt --env-file supabase/.env.local"
      : "pnpm --filter @sarai/supabase exec supabase functions serve --no-verify-jwt";
    services.push({
      name: "FUNCS  ",
      color: COLORS.funcs,
      command: fnCmd,
      env: { ...process.env },
    });
  }

  return services;
}

const children = [];
let shuttingDown = false;

function cleanupEdgeRuntimeContainer() {
  try {
    spawnSync("docker", ["rm", "-f", "supabase_edge_runtime_supabase"], {
      stdio: "ignore",
    });
  } catch {
    // ignore if Docker or container is absent
  }
}

function killChild(child) {
  if (!child.pid) return;
  if (IS_WIN) {
    try {
      spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
        stdio: "ignore",
      });
    } catch {
      // ignore if already exited
    }
    return;
  }
  try {
    process.kill(-child.pid, "SIGTERM");
  } catch {
    try {
      child.kill("SIGTERM");
    } catch {
      // ignore
    }
  }
}

function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  process.stdout.write(`\n${COLORS.dim}Stopping all Sarai dev servers...${RESET}\n`);
  for (const entry of children) {
    killChild(entry.child);
  }
  if (!skipFunctions) {
    cleanupEdgeRuntimeContainer();
  }
  process.stdout.write(
    `${COLORS.dim}Done. Local Supabase remains running (use \`pnpm db:stop\` to stop it).${RESET}\n`,
  );
  process.exit(exitCode);
}

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

async function main() {
  const dbReady = await ensureSupabase();
  if (!dbReady) {
    process.exit(1);
  }

  printBanner();

  const services = buildServices();
  for (const svc of services) {
    if (svc.name.trim() === "FUNCS") {
      cleanupEdgeRuntimeContainer();
    }
    logLine(svc.name, svc.color, `Starting: ${svc.command}`);
    const child = spawn(svc.command, {
      cwd: ROOT_DIR,
      env: svc.env,
      shell: true,
      detached: !IS_WIN,
      stdio: ["ignore", "pipe", "pipe"],
    });
    children.push({ name: svc.name, color: svc.color, child });

    if (child.stdout) pipePrefixed(child.stdout, svc.name, svc.color, false);
    if (child.stderr) pipePrefixed(child.stderr, svc.name, svc.color, true);

    child.on("exit", (code, signal) => {
      if (shuttingDown) return;
      logLine(
        svc.name,
        code === 0 ? COLORS.dim : COLORS.err,
        `Exited (code=${code ?? "null"}, signal=${signal ?? "none"})`,
      );
    });
    child.on("error", (err) => {
      if (shuttingDown) return;
      logLine(svc.name, COLORS.err, `Spawn error: ${err.message}`);
    });
  }
}

void main();
