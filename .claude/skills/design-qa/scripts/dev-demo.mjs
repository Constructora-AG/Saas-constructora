// design-qa · arranca «next dev» en modo demo, sin datos de producción.
//
//   node .claude/skills/design-qa/scripts/dev-demo.mjs [--puerto 3000]
//
// Next carga .env.local, pero no reemplaza una variable que ya existe con valor. Por eso se pasan valores de relleno:
// con «TU-PROYECTO» en la URL, lib/demo.ts y el middleware activan el modo demo (sin sesión y con datos inventados), y
// Smarthome y el asistente apuntan a un puerto local cerrado para que ninguna pantalla consulte una API real.
import { spawn } from "node:child_process";
import { parseArgs } from "node:util";

const { values: o } = parseArgs({ options: { puerto: { type: "string", default: "3000" } } });

const RELLENO = "demo-sin-credenciales";
const SIN_RED = "http://127.0.0.1:9";
const entorno = {
  ...process.env,
  NEXT_PUBLIC_SUPABASE_URL: "https://TU-PROYECTO.supabase.co",
  NEXT_PUBLIC_SUPABASE_ANON_KEY: RELLENO,
  SUPABASE_SERVICE_ROLE_KEY: RELLENO,
  TRANSPORTE_SUPABASE_URL: "https://TU-PROYECTO.supabase.co",
  TRANSPORTE_SUPABASE_SERVICE_ROLE_KEY: RELLENO,
  SMARTHOME_API_BASE: SIN_RED,
  SMARTHOME_BI_BASE: SIN_RED,
  SMARTHOME_API_KEY: RELLENO,
  SMARTHOME_BI_USERKEY: RELLENO,
  SMARTHOME_COMPANY_CODE: RELLENO,
  CARTERA_SYNC_SECRET: RELLENO,
  CRON_SECRET: RELLENO,
  MCP_TOKEN: RELLENO,
  ASISTENTE_BASE_URL: SIN_RED,
  ASISTENTE_API_KEY: RELLENO,
  DEEPSEEK_API_KEY: RELLENO,
};

const proceso = spawn("npx", ["next", "dev", "-p", String(Number(o.puerto))], { env: entorno, stdio: "inherit", shell: process.platform === "win32" });
for (const senal of ["SIGINT", "SIGTERM"]) process.on(senal, () => proceso.kill(senal));
proceso.on("exit", (codigo) => process.exit(codigo ?? 0));
