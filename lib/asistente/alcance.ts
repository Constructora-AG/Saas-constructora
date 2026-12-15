// ════════════════════════════════════════════════════════════════════
// Alcance de datos del asistente según los módulos que el usuario puede
// ver (rol + módulos extra). Cada área declara sus tablas; el servidor
// (1) solo describe al modelo las áreas permitidas y (2) rechaza toda
// consulta SQL que mencione una tabla fuera del alcance. Gerencia
// (superadmin) ve todo. Las tablas `usuarios` y `app_config` (claves de la IA) nunca se exponen.
// ════════════════════════════════════════════════════════════════════
import { MODULOS, puedeVer, type RolPlataforma } from "@/lib/auth/modulos";

export type Area = "cartera" | "vendedores" | "marketing" | "aaa";
export interface UsuarioAlcance { rol: RolPlataforma; modulos?: string[] }

export const AREA_LABEL: Record<Area, string> = {
  cartera: "Cartera, cobranza y recaudo",
  vendedores: "Vendedores (asesores comerciales)",
  marketing: "Marketing y leads",
  aaa: "Proyecto Triple A (Transporte, Alquiler y Prefacturas)",
};

/** Tablas/vistas que pertenecen a cada área. */
export const AREA_TABLAS: Record<Area, string[]> = {
  cartera: ["cartera", "cartera_gestion", "gestion_log", "cobradores", "sh_cuotas", "sh_abonos", "sh_eventos", "v_actividad_cobrador"],
  vendedores: ["sh_prospectos", "sh_contactos"],
  marketing: ["mk_leads", "mk_inversion", "sh_prospectos", "sh_contactos", "cartera"],
  aaa: ["aaa_prefacturas", "aaa_facturas", "transporte_kv"],
};

/** Módulo de la plataforma → área de datos. */
const MODULO_AREA: Record<string, Area | undefined> = {
  resumen: "cartera", cartera: "cartera", bitacora: "cartera", recaudo: "cartera",
  vendedores: "vendedores",
  marketing: "marketing",
  aaa: "aaa", transporte: "aaa", alquiler: "aaa",
};

/** Todas las tablas conocidas (para detectar referencias en el SQL). */
export const TODAS_LAS_TABLAS = [...new Set(Object.values(AREA_TABLAS).flat())];
const PROHIBIDAS = ["usuarios", "usuarios_rol", "asistente_conversaciones", "mk_sync_estado", "app_config", "cartera_informes"];

export function areasDe(u: UsuarioAlcance): Area[] {
  if (u.rol === "superadmin") return ["cartera", "vendedores", "marketing", "aaa"];
  const set = new Set<Area>();
  for (const m of MODULOS) { const a = MODULO_AREA[m.id]; if (a && puedeVer(u, m.id)) set.add(a); }
  return [...set];
}

export function tablasPermitidas(u: UsuarioAlcance): Set<string> {
  return new Set(areasDe(u).flatMap((a) => AREA_TABLAS[a]));
}

// Esquemas de Postgres y Supabase con datos internos (cuentas, secretos, extensiones de red).
const ESQUEMA_INTERNO = /\b(information_schema|pg_[a-z0-9_]*|auth|storage|realtime|vault|extensions|net|cron|graphql|graphql_public|pgsodium|pgsodium_masks|supabase_functions|supabase_migrations)\./;
// pg_* cubre pg_read_file, pg_sleep, etc. Las demás ejecutan SQL armado como texto
// (query_to_xml('sel' || 'ect …')), que esquivaría la revisión de nombres de tabla,
// o leen la configuración del servidor (current_setting).
const FUNCION_PROHIBIDA = /\b(information_schema|pg_[a-z0-9_]+|[a-z_]*_to_xml[a-z_]*|ts_stat|current_setting|set_config|dblink[a-z_]*|lo_[a-z_]+)\b/;

/**
 * Variantes del SQL para revisar: sin comillas dobles ni espacios alrededor del punto,
 * para que `"auth".users` o `auth . users` se lean como `auth.users`. La segunda
 * variante quita comentarios (`auth/**\/.users`); se revisan las dos porque quitar
 * `--` dentro de un literal ('--') borraría texto real de la consulta.
 */
function variantes(sql: string): string[] {
  const base = sql.toLowerCase();
  const sinComentarios = base.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/--[^\n]*/g, " ");
  return [base, sinComentarios].map((s) => s.replace(/"/g, "").replace(/\s*\.\s*/g, "."));
}

/**
 * Valida que el SQL solo toque tablas del alcance. Devuelve el motivo del rechazo o null.
 * Es una defensa adicional: la barrera real es el rol asistente_lector de
 * supabase/asistente.sql, que solo puede leer las tablas de negocio.
 */
export function validarAlcanceSql(sql: string, permitidas: Set<string>): string | null {
  // U&"\0061pp_config" es app_config escrito con escapes Unicode.
  if (/u&\s*["']/i.test(sql)) return "No se permiten identificadores ni textos con escapes Unicode (U&).";
  for (const s of variantes(sql)) {
    if (ESQUEMA_INTERNO.test(s) || FUNCION_PROHIBIDA.test(s)) return "No se permite consultar catálogos del sistema ni esquemas internos.";
    const ident = new Set(s.match(/[a-z_][a-z0-9_]*/g) ?? []);
    for (const t of PROHIBIDAS) if (ident.has(t)) return `La tabla ${t} no está disponible para el asistente.`;
    const fuera = TODAS_LAS_TABLAS.filter((t) => ident.has(t) && !permitidas.has(t));
    if (fuera.length) return `Sin permiso para consultar: ${fuera.join(", ")}. El usuario solo tiene acceso a ${[...permitidas].join(", ")}.`;
  }
  return null;
}
