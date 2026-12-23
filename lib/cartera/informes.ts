// ════════════════════════════════════════════════════════════════════
// Informes mensuales de gestión de cartera (franja «Informe mensual» en /cartera).
// Tipos, lista fija de proyectos, cálculos (subtotales e indicadores) y
// validación de lo que llega a la API. Compartido por servidor y cliente.
//
// Estructura tomada del «Cuadro control de recaudo y mora» y del
// «Informe de Gestión de Cartera» mensual:
//   · Recaudo real = recaudo pagado − separaciones eliminadas del proyecto.
//   · Indicador de recaudo = recaudo real / recaudo programado.
//   · Indicador de cartera = cartera en mora / cartera total.
// ════════════════════════════════════════════════════════════════════

/**
 * Todos los proyectos que puede tener un informe. Los informes manuales separan
 * Aqua en dos etapas (como el cuadro de control en Excel); los generados desde
 * SmartHome lo reportan como uno solo, porque SmartHome no distingue etapas.
 */
export const PROYECTOS_INFORME = [
  { id: "cascada_real_e1", nombre: "Cascada Real Etapa 1" },
  { id: "aqua_e1", nombre: "Aqua Etapa 1" },
  { id: "aqua_e2", nombre: "Aqua Etapa 2" },
  { id: "aqua", nombre: "Aqua Club Residencial" },
  { id: "lotes_manantial", nombre: "Lotes Reserva del Manantial" },
] as const;

export type ProyectoInforme = (typeof PROYECTOS_INFORME)[number]["id"];

/** «manual»: lo digita cartera. «smarthome»: lo genera la app al corte del mes. */
export type OrigenInforme = "manual" | "smarthome";

/** Cascada Real no está en SmartHome: se llena con su cuota fija (`cascadaDelMes`) y se puede corregir a mano. */
export const PROYECTO_MANUAL: ProyectoInforme = "cascada_real_e1";
/** Proyectos que se calculan desde SmartHome en un informe generado. */
export const PROYECTOS_SMARTHOME: ProyectoInforme[] = ["aqua", "lotes_manantial"];

const IDS_POR_ORIGEN: Record<OrigenInforme, ProyectoInforme[]> = {
  manual: ["cascada_real_e1", "aqua_e1", "aqua_e2", "lotes_manantial"],
  smarthome: ["cascada_real_e1", "aqua", "lotes_manantial"],
};

/** Proyectos que lleva un informe según su origen, en el orden del cuadro de control. */
export function proyectosDe(origen: OrigenInforme = "manual") {
  return PROYECTOS_INFORME.filter((p) => IDS_POR_ORIGEN[origen].includes(p.id));
}

export const NOMBRE_PROYECTO: Record<ProyectoInforme, string> = Object.fromEntries(
  PROYECTOS_INFORME.map((p) => [p.id, p.nombre]),
) as Record<ProyectoInforme, string>;

export function esProyectoInforme(v: unknown): v is ProyectoInforme {
  return PROYECTOS_INFORME.some((p) => p.id === v);
}

export interface CifraProyecto {
  proyecto: ProyectoInforme;
  /** Todo lo pagado en el mes, incluidas las separaciones. */
  recaudo_pagado: number;
  recaudo_programado: number;
  mora: number;
  cartera_total: number;
  /**
   * Explicación de un cambio grande de la cartera total frente al informe
   * anterior. Ya no se pide en el formulario; se conserva la de informes
   * anteriores (p. ej. la carga histórica) y se muestra al ver el informe.
   */
  justificacion_cartera?: string | null;
}

export interface SeparacionInforme {
  proyecto: ProyectoInforme;
  cliente: string;
  lote: string;
  manzana: string;
  valor: number;
}

export interface MoraDestacada {
  proyecto: ProyectoInforme;
  cliente: string;
  /** Cliente de la tabla `cartera` cuando se eligió de la lista. */
  prospect_id: string | null;
  /** Lote, manzana, cuota o mes en mora. */
  detalle: string;
  valor: number;
}

// ── Límite del adjunto ──────────────────────────────────────────────
// El adjunto viaja en base64 dentro del JSON del informe (+33 % de tamaño) y
// Vercel rechaza cuerpos de más de 4,5 MB con un 413 antes de llegar a la API.
// 3 MB de archivo ≈ 4,2 MB en base64: deja margen para cifras y textos.
export const MAX_ADJUNTO_INFORME_BYTES = 3 * 1024 * 1024;
/** Largo máximo del dataUrl equivalente (base64 + cabecera `data:...;base64,`). */
export const MAX_DATAURL_INFORME = Math.ceil(MAX_ADJUNTO_INFORME_BYTES / 3) * 4 + 256;
export const TEXTO_LIMITE_ADJUNTO = "máximo 3 MB";

export interface AdjuntoInforme {
  name: string;
  type: string;
  dataUrl: string;
}

/**
 * borrador → Operación aprueba → enviado → Subgerencia aprueba → aprobado (final)
 *                                        → Subgerencia devuelve → observado → Operación aprueba → enviado
 */
export type EstadoInforme = "borrador" | "enviado" | "observado" | "aprobado";

export const ESTADOS_INFORME: Record<EstadoInforme, { label: string; cls: "ok" | "warn" | "high" | "brand"; ayuda: string }> = {
  borrador: { label: "En preparación", cls: "brand", ayuda: "Operación lo completa; se actualiza cada día con SmartHome" },
  enviado: { label: "En revisión", cls: "warn", ayuda: "Aprobado por Operación; falta la revisión de Subgerencia" },
  observado: { label: "Con observaciones", cls: "high", ayuda: "Subgerencia lo devolvió a Operación para corregirlo" },
  aprobado: { label: "Aprobado", cls: "ok", ayuda: "Revisado por Subgerencia: ya no cambia" },
};

/**
 * ¿Operación todavía lo prepara? Solo entonces se edita y toma las cifras de SmartHome: al aprobarlo quedan
 * fijas, para que Subgerencia revise y descargue lo mismo que se aprobó. Los digitados a mano no cambian.
 */
export function enPreparacion(i: { origen: OrigenInforme; estado: EstadoInforme }): boolean {
  return i.origen === "smarthome" && (i.estado === "borrador" || i.estado === "observado");
}

export type AccionInforme = "generado" | "actualizado" | "creado" | "guardado" | "enviado" | "aprobado" | "devuelto" | "reabierto";

export const ACCION_LABEL: Record<AccionInforme, string> = {
  generado: "Generó el informe desde SmartHome",
  actualizado: "Actualizó las cifras desde SmartHome",
  creado: "Creó el informe",
  guardado: "Guardó cambios",
  enviado: "Aprobó y envió a Subgerencia",
  aprobado: "Aprobó la revisión",
  devuelto: "Devolvió con observaciones",
  reabierto: "Reabrió el informe",
};

export interface EventoHistorial {
  accion: AccionInforme;
  por: string;
  por_id: string | null;
  at: string;
  nota: string | null;
}

/** Fila de la lista (sin el contenido del adjunto). */
export interface InformeResumen {
  id: string;
  periodo: string; // YYYY-MM-DD (día 1)
  estado: EstadoInforme;
  origen: OrigenInforme;
  /** Período del informe (solo informes generados): del primero al último día del mes. */
  corte_desde: string | null;
  corte_hasta: string | null;
  generado_at: string | null;
  cifras: CifraProyecto[];
  separaciones: SeparacionInforme[];
  mora_destacada: MoraDestacada[];
  analisis: string | null;
  recomendaciones: string | null;
  adjunto_nombre: string | null;
  observaciones: string | null;
  historial: EventoHistorial[];
  creado_por: string | null;
  enviado_at: string | null;
  revisado_por: string | null;
  revisado_at: string | null;
  created_at: string;
  updated_at: string;
}

/** Columnas de la lista: el dataUrl del adjunto solo se pide al abrirlo. */
export const COLUMNAS_LISTA =
  "id, periodo, estado, origen, corte_desde, corte_hasta, generado_at, cifras, separaciones, mora_destacada, analisis, recomendaciones, adjunto_nombre:adjunto->>name, observaciones, historial, creado_por, enviado_at, revisado_por, revisado_at, created_at, updated_at";

// ── Periodo ─────────────────────────────────────────────────────────

export const MESES = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];

/** "2026-10" o "2026-10-01" → "2026-10-01"; null si no es un mes válido. */
export function periodoDesdeMes(v: unknown): string | null {
  const m = /^(\d{4})-(\d{2})(?:-01)?$/.exec(String(v ?? "").trim());
  if (!m) return null;
  const anio = Number(m[1]);
  const mes = Number(m[2]);
  if (anio < 2020 || anio > 2100 || mes < 1 || mes > 12) return null;
  return `${m[1]}-${m[2]}-01`;
}

/** "2026-10-01" → "Octubre 2026". */
export function nombrePeriodo(periodo: string): string {
  const m = /^(\d{4})-(\d{2})/.exec(periodo);
  if (!m) return periodo;
  return `${MESES[Number(m[2]) - 1] ?? m[2]} ${m[1]}`;
}

/** Búsqueda del historial: «mes» 01-12 y «anio» AAAA; vacío = cualquiera. */
export interface BusquedaInformes { mes: string; anio: string }
export const SIN_BUSQUEDA: BusquedaInformes = { mes: "", anio: "" };

export function buscarInformes<T extends Pick<InformeResumen, "periodo">>(informes: T[], { mes, anio }: BusquedaInformes): T[] {
  return informes.filter((i) => (!anio || i.periodo.slice(0, 4) === anio) && (!mes || i.periodo.slice(5, 7) === mes));
}

// ── Cálculos ────────────────────────────────────────────────────────

export interface ResumenProyecto {
  proyecto: ProyectoInforme;
  nombre: string;
  pagado: number;
  separaciones: number;
  real: number;
  programado: number;
  mora: number;
  carteraTotal: number;
  /** real / programado; null cuando no hay programado (evita #DIV/0!). */
  cumplimiento: number | null;
  /** mora / cartera total; null cuando no hay cartera. */
  indicadorCartera: number | null;
}

export interface ResumenInforme {
  proyectos: ResumenProyecto[];
  subtotal: Omit<ResumenProyecto, "proyecto" | "nombre">;
}

const ratio = (a: number, b: number) => (b > 0 ? a / b : null);

export function calcularResumen(cifras: CifraProyecto[], separaciones: SeparacionInforme[], origen: OrigenInforme = "manual"): ResumenInforme {
  const proyectos = proyectosDe(origen).map(({ id, nombre }) => {
    const c = cifras.find((x) => x.proyecto === id);
    const pagado = c?.recaudo_pagado ?? 0;
    const sep = separaciones.filter((s) => s.proyecto === id).reduce((s, x) => s + x.valor, 0);
    const real = pagado - sep;
    const programado = c?.recaudo_programado ?? 0;
    const mora = c?.mora ?? 0;
    const carteraTotal = c?.cartera_total ?? 0;
    return {
      proyecto: id, nombre, pagado, separaciones: sep, real, programado, mora, carteraTotal,
      cumplimiento: ratio(real, programado), indicadorCartera: ratio(mora, carteraTotal),
    };
  });
  const sum = (k: "pagado" | "separaciones" | "real" | "programado" | "mora" | "carteraTotal") => proyectos.reduce((s, p) => s + p[k], 0);
  const real = sum("real"), programado = sum("programado"), mora = sum("mora"), carteraTotal = sum("carteraTotal");
  return {
    proyectos,
    subtotal: {
      pagado: sum("pagado"), separaciones: sum("separaciones"), real, programado, mora, carteraTotal,
      cumplimiento: ratio(real, programado), indicadorCartera: ratio(mora, carteraTotal),
    },
  };
}

/** Qué le falta al informe para enviarlo a Subgerencia (vacío = completo). */
export function faltantesDelInforme(i: { cifras: CifraProyecto[]; separaciones: SeparacionInforme[]; origen?: OrigenInforme }): string[] {
  const faltan: string[] = [];
  for (const p of proyectosDe(i.origen)) {
    if (!i.cifras.some((c) => c.proyecto === p.id)) faltan.push(`Cifras de ${p.nombre}`);
  }
  const r = calcularResumen(i.cifras, i.separaciones, i.origen);
  for (const p of r.proyectos) {
    if (p.real < 0) faltan.push(`${p.nombre}: las separaciones superan el recaudo pagado`);
  }
  return faltan;
}

// ── Variable de recaudo ─────────────────────────────────────────────

/**
 * Bono del trabajador según el cumplimiento total del informe. `texto` es el tramo como lo define la
 * empresa; entre uno y otro quedan huecos (90-91, 104-105), así que cada tramo llega hasta donde empieza
 * el siguiente. Confirmado en dic 2026.
 */
export const TRAMOS_RECAUDO = [
  { desde: 0.8, texto: "80 - 90 %", bono: 600_000 },
  { desde: 0.91, texto: "91 - 104 %", bono: 900_000 },
  { desde: 1.05, texto: "> 105 %", bono: 1_200_000 },
] as const;

/** Tramo ganado con ese cumplimiento, sin redondearlo. Null: por debajo del 80 % o sin programado. */
export function tramoRecaudo(cumplimiento: number | null): (typeof TRAMOS_RECAUDO)[number] | null {
  return cumplimiento === null ? null : TRAMOS_RECAUDO.findLast((t) => cumplimiento >= t.desde) ?? null;
}

// ── Informes generados desde SmartHome ──────────────────────────────

/** Cascada Real no está en SmartHome, pero paga lo mismo cada mes (acordado en dic 2026). */
export const CUOTA_CASCADA = 450_000;

/**
 * Cascada Real del mes siguiente a `anterior`: su cuota fija, que baja la cartera. Un mes distinto se corrige
 * a mano en el informe. Null si el mes anterior no tiene Cascada: no hay saldo del que partir.
 */
export function cascadaDelMes(anterior: CifraProyecto[]): CifraProyecto | null {
  const c = anterior.find((x) => x.proyecto === PROYECTO_MANUAL);
  if (!c) return null;
  const pago = Math.min(CUOTA_CASCADA, c.cartera_total);
  return { proyecto: PROYECTO_MANUAL, recaudo_pagado: pago, recaudo_programado: pago, mora: c.mora, cartera_total: Math.round((c.cartera_total - pago) * 100) / 100 };
}

type ContenidoInforme = { cifras: CifraProyecto[]; separaciones: SeparacionInforme[]; mora_destacada: MoraDestacada[] };

/** Informe generado con lo nuevo de SmartHome: reemplaza Aqua y Lotes y conserva lo de Cascada Real. */
export function aplicarSmarthome(actual: ContenidoInforme, nuevo: ContenidoInforme): ContenidoInforme & { cambio: boolean } {
  const mezclar = <T extends { proyecto: ProyectoInforme }>(guardado: T[], calculado: T[]) =>
    [...calculado.filter((x) => x.proyecto !== PROYECTO_MANUAL), ...guardado.filter((x) => x.proyecto === PROYECTO_MANUAL)];
  const r = {
    cifras: mezclar(actual.cifras, nuevo.cifras),
    separaciones: mezclar(actual.separaciones, nuevo.separaciones),
    mora_destacada: mezclar(actual.mora_destacada, nuevo.mora_destacada),
  };
  // Mismo orden de filas y de campos en ambos lados (jsonb no conserva el de los campos): solo
  // cuenta como cambio una cifra, separación o cliente distinto.
  const fila = (x: object) => JSON.stringify(Object.entries(x).sort(([a], [b]) => a.localeCompare(b)));
  const firma = (c: ContenidoInforme) => JSON.stringify([c.cifras, c.separaciones, c.mora_destacada].map((xs) => xs.map(fila).sort()));
  return { ...r, cambio: firma(r) !== firma(actual) };
}

/**
 * Cambios aceptados de un usuario en un informe generado: lo de SmartHome no se
 * edita a mano (solo cambia al actualizarse desde SmartHome) y del body solo entra
 * lo de Cascada Real. Modifica `patch` (campos ya validados).
 */
export function conservarSmarthome(
  patch: { cifras?: unknown; separaciones?: unknown; mora_destacada?: unknown },
  actual: { cifras: CifraProyecto[]; separaciones: SeparacionInforme[]; mora_destacada: MoraDestacada[] },
): void {
  const mezclar = <T extends { proyecto: ProyectoInforme }>(guardado: T[], nuevo: T[]) =>
    [...guardado.filter((x) => x.proyecto !== PROYECTO_MANUAL), ...nuevo.filter((x) => x.proyecto === PROYECTO_MANUAL)];
  if (patch.cifras !== undefined) patch.cifras = mezclar(actual.cifras, patch.cifras as CifraProyecto[]);
  if (patch.separaciones !== undefined) patch.separaciones = mezclar(actual.separaciones, patch.separaciones as SeparacionInforme[]);
  if (patch.mora_destacada !== undefined) patch.mora_destacada = mezclar(actual.mora_destacada, patch.mora_destacada as MoraDestacada[]);
}

// ── Comparación con el informe anterior ─────────────────────────────

/** Informe más reciente ANTERIOR al periodo dado (no necesariamente el mes inmediato). */
export function informeAnterior<T extends Pick<InformeResumen, "periodo">>(informes: T[], periodo: string): T | null {
  return informes.filter((i) => i.periodo < periodo).sort((a, b) => b.periodo.localeCompare(a.periodo))[0] ?? null;
}

/** "+256 %" / "−71 %". */
export function formatoVariacion(v: number): string {
  const n = Math.round(v * 100);
  return `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n)} %`;
}

export interface VariacionCartera {
  proyecto: ProyectoInforme;
  anterior: number;
  actual: number;
  variacion: number;
  periodoAnterior: string;
  justificacion: string | null;
}

/** Proyectos cuya cartera total cambió más del 50 % frente al informe anterior. */
export function carteraAtipica(cifras: CifraProyecto[], anterior?: Pick<InformeResumen, "periodo" | "cifras"> | null): VariacionCartera[] {
  if (!anterior) return [];
  const out: VariacionCartera[] = [];
  for (const c of cifras) {
    const a = anterior.cifras.find((x) => x.proyecto === c.proyecto);
    const v = variacionAtipica(a?.cartera_total, c.cartera_total);
    if (a && v !== null) {
      out.push({
        proyecto: c.proyecto, anterior: a.cartera_total, actual: c.cartera_total, variacion: v,
        periodoAnterior: anterior.periodo, justificacion: c.justificacion_cartera?.trim() || null,
      });
    }
  }
  return out;
}

// ── Validación de entrada (API) ─────────────────────────────────────

const MAX_TEXTO = 8000;
const MAX_FILAS = 100;

function monto(v: unknown, campo: string): number {
  const n = typeof v === "number" ? v : Number(String(v ?? "").trim());
  if (!Number.isFinite(n) || n < 0) throw new Error(`${campo}: valor inválido`);
  if (n > 1e13) throw new Error(`${campo}: valor fuera de rango`);
  return Math.round(n * 100) / 100;
}

function texto(v: unknown, max = 200): string {
  return String(v ?? "").trim().slice(0, max);
}

export function limpiarTextoLargo(v: unknown): string | null {
  const t = String(v ?? "").trim();
  return t ? t.slice(0, MAX_TEXTO) : null;
}

function lista(v: unknown, campo: string): Record<string, unknown>[] {
  if (!Array.isArray(v)) throw new Error(`${campo}: debe ser una lista`);
  if (v.length > MAX_FILAS) throw new Error(`${campo}: demasiadas filas`);
  return v.map((x) => (x && typeof x === "object" ? (x as Record<string, unknown>) : {}));
}

function proyecto(v: unknown, campo: string): ProyectoInforme {
  if (!esProyectoInforme(v)) throw new Error(`${campo}: proyecto inválido`);
  return v;
}

export function limpiarCifras(v: unknown): CifraProyecto[] {
  const vistos = new Set<string>();
  return lista(v, "Cifras").map((c) => {
    const p = proyecto(c.proyecto, "Cifras");
    if (vistos.has(p)) throw new Error(`Cifras: ${NOMBRE_PROYECTO[p]} está repetido`);
    vistos.add(p);
    const n = NOMBRE_PROYECTO[p];
    return {
      proyecto: p,
      recaudo_pagado: monto(c.recaudo_pagado, `${n} · recaudo pagado`),
      recaudo_programado: monto(c.recaudo_programado, `${n} · recaudo programado`),
      mora: monto(c.mora, `${n} · cartera en mora`),
      cartera_total: monto(c.cartera_total, `${n} · cartera total`),
      justificacion_cartera: texto(c.justificacion_cartera, 600) || null,
    };
  });
}

export function limpiarSeparaciones(v: unknown): SeparacionInforme[] {
  return lista(v, "Separaciones").map((s, i) => {
    const cliente = texto(s.cliente);
    if (!cliente) throw new Error(`Separación ${i + 1}: falta el cliente`);
    return {
      proyecto: proyecto(s.proyecto, `Separación ${i + 1}`),
      cliente,
      lote: texto(s.lote, 40),
      manzana: texto(s.manzana, 40),
      valor: monto(s.valor, `Separación ${i + 1}`),
    };
  });
}

export function limpiarMoraDestacada(v: unknown): MoraDestacada[] {
  return lista(v, "Clientes en mora").map((m, i) => {
    const cliente = texto(m.cliente);
    if (!cliente) throw new Error(`Cliente en mora ${i + 1}: falta el nombre`);
    const pid = texto(m.prospect_id, 80);
    return {
      proyecto: proyecto(m.proyecto, `Cliente en mora ${i + 1}`),
      cliente,
      prospect_id: pid || null,
      detalle: texto(m.detalle, 300),
      valor: monto(m.valor, `Cliente en mora ${i + 1}`),
    };
  });
}

// ── Avisos de pendientes ────────────────────────────────────────────

/** Evento de ventana que se emite al generar, enviar o revisar un informe (refresca el contador del menú). */
export const EVENTO_INFORMES = "ag:informes-cartera-cambiaron";

export interface PendientesInformes {
  /** Los que esperan la revisión de Subgerencia (vacío para quien no revisa). */
  porRevisar: number;
  /** Los que Operación debe completar y aprobar (vacío para quien no los prepara). */
  porEnviar: number;
}

/** Contador del menú: lo que le toca a cada quien. */
export function pendientesDeUsuario(p: PendientesInformes): { n: number; texto: string } {
  const partes = [
    p.porEnviar && `${p.porEnviar} ${p.porEnviar === 1 ? "informe" : "informes"} de cartera por aprobar y enviar`,
    p.porRevisar && `${p.porRevisar} ${p.porRevisar === 1 ? "informe" : "informes"} de cartera por revisar`,
  ].filter(Boolean);
  return { n: p.porEnviar + p.porRevisar, texto: partes.join("; ") };
}

// ── Cuadro anual (equivalente al «Cuadro control de recaudo y mora») ─

export const MESES_CORTOS = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"];

export interface MesCuadro {
  mes: number; // 1..12
  periodo: string; // YYYY-MM-01
  informe: Pick<InformeResumen, "id"> | null;
  resumen: ResumenInforme | null;
}

export interface CuadroAnual {
  anio: number;
  meses: MesCuadro[];
  /** Recaudo real / programado acumulados; null después del último mes con informe. */
  acumuladoReal: (number | null)[];
  acumuladoProgramado: (number | null)[];
  mesesConInforme: number;
  totalReal: number;
  totalProgramado: number;
  /** Promedio mensual sobre los meses CON informe (no sobre 12). */
  promedioReal: number | null;
  cumplimientoAnio: number | null;
}

/** Arma el cuadro del año a partir de los informes. */
export function construirCuadroAnual(
  informes: (Pick<InformeResumen, "id" | "periodo" | "cifras" | "separaciones"> & { origen?: OrigenInforme })[],
  anio: number,
): CuadroAnual {
  const meses: MesCuadro[] = Array.from({ length: 12 }, (_, k) => {
    const periodo = `${anio}-${String(k + 1).padStart(2, "0")}-01`;
    const inf = informes.find((i) => i.periodo === periodo) ?? null;
    return {
      mes: k + 1,
      periodo,
      informe: inf ? { id: inf.id } : null,
      resumen: inf ? calcularResumen(inf.cifras, inf.separaciones, inf.origen) : null,
    };
  });
  const ultimo = meses.reduce((u, m, k) => (m.resumen ? k : u), -1);
  let r = 0, p = 0;
  const acumuladoReal: (number | null)[] = [];
  const acumuladoProgramado: (number | null)[] = [];
  meses.forEach((m, k) => {
    r += m.resumen?.subtotal.real ?? 0;
    p += m.resumen?.subtotal.programado ?? 0;
    acumuladoReal.push(k <= ultimo ? r : null);
    acumuladoProgramado.push(k <= ultimo ? p : null);
  });
  const conInforme = meses.filter((m) => m.resumen).length;
  return {
    anio,
    meses,
    acumuladoReal,
    acumuladoProgramado,
    mesesConInforme: conInforme,
    totalReal: r,
    totalProgramado: p,
    promedioReal: conInforme ? r / conInforme : null,
    cumplimientoAnio: p > 0 ? r / p : null,
  };
}

/**
 * Variación atípica frente al mes anterior (p. ej. una cartera total que se
 * triplica y al mes siguiente vuelve a su nivel). Devuelve la variación
 * relativa cuando supera el umbral; null si es normal o no hay base.
 */
export function variacionAtipica(anterior: number | null | undefined, actual: number | null | undefined, umbral = 0.5): number | null {
  if (anterior == null || actual == null || anterior <= 0) return null;
  const v = (actual - anterior) / anterior;
  return Math.abs(v) > umbral ? v : null;
}
