// ════════════════════════════════════════════════════════════════════
// Informe mensual de cartera generado desde SmartHome, por mes calendario.
// Lo usa /api/cartera/informes/generar para crear el informe y para actualizarlo
// cada día con lo que SmartHome corrija, hasta que toca el del mes siguiente (ahí queda fijo).
// No hay revisión: el informe es definitivo desde que se genera.
//
// Período: del primero al último día del mes; se genera el día 1 del mes
// siguiente, después de la sincronización (así entran los pagos del último día).
//
// Definiciones (acordadas con gerencia, dic 2026), solo cuota inicial:
//   · Recaudo pagado = pagos del período, incluidas las separaciones.
//   · Separaciones = pagos a la primera cuota de cada venta (ventas nuevas).
//   · Recaudo programado = cuotas que vencen en el período, menos lo que ya
//     se había pagado de ellas antes de empezar (anticipos). Sin separaciones, que
//     tampoco están en el recaudo real: el cumplimiento compara los dos.
//   · Mora = por venta, lo vencido al corte menos lo pagado (nunca menos de cero),
//     incluidas las deudas de meses anteriores. Es el «Saldo en Mora» del reporte de
//     proyección de SmartHome, del que sale el cuadro manual (facturado − pagado).
//     Se compensa dentro de la venta: lo pagado de más en una cuota, o por
//     anticipado, cubre las otras. Cuota por cuota aparecen deudas que no existen.
//   · Cartera total = por venta, cuota inicial menos lo pagado al corte, de las
//     ventas que ya existían (separación hasta el corte).
//   Venta de contado (solo Aqua): sin crédito y con un plan que cubre el valor de la
//   venta. Va aparte, porque un solo apartamento multiplicaría el recaudo del mes: no suma
//   en recaudo, separaciones ni programado. Lo que falte por pagar sí es mora y cartera.
//   Una venta que desistió después del cierre sí cuenta en ese mes: existía y debía. Si no, un
//   desistimiento borraría la mora y subiría el cumplimiento de un mes ya terminado.
//   Ventas por desistir (VENTAS_POR_DESISTIR): lo que deben no suma en programado, mora ni
//   cartera y se informa aparte. Sus pagos sí son recaudo: el dinero entró.
//   El crédito (tipo 5: desembolso del banco u otra financiación) va aparte,
//   informativo. Las cesantías (tipo 3) cuentan como cuota inicial. El subsidio
//   (tipo 2) no entra, porque lo paga un tercero: lo que falta por llegar se
//   informa aparte, como dato ajeno al mes. Lo retirado del plan no cuenta; las
//   cuotas de una venta retirada antes del cierre no son deuda, pero sus pagos sí entran en su período.
//   SmartHome deja de entregar una venta desistida (getCustomerPaymentSummary
//   responde FAIL_INVALIDUSER), así que lo que pague después solo queda en la
//   bitácora del CRM: se avisa en el respaldo, sin sumarlo.
// ════════════════════════════════════════════════════════════════════
import type { CifraProyecto, EstadoInforme, MoraDestacada, OrigenInforme, ProyectoInforme, SeparacionInforme } from "@/lib/cartera/informes";
import { TIPO_SUBSIDIO, repartirPagos, subsidiosPendientes } from "@/lib/cartera/compute";
import { cuotaDeAbono, type ClasePago, type PagoMes } from "@/lib/cartera/referenciaSmarthome";
import { cuentaEnSmarthome, type MotivoRetiro } from "@/lib/smarthome/vigencia";

/** Primer informe que el cron genera solo; los anteriores se digitaron a mano. */
export const PRIMER_PERIODO_AUTOMATICO = "2026-11-01";
/** Cuántos clientes en mora se destacan en el informe. */
export const MAX_MORA_DESTACADA = 10;
/**
 * Desde este día `cartera.retirado_at` sirve de respaldo si el CRM no anotó el desistimiento. Las retiradas
 * antes tienen todas la fecha en que se empezó a marcar (22-dic-2026), aunque desistieron en meses anteriores.
 */
export const PRIMER_RETIRO_CON_FECHA = "2026-12-23";
/** Por debajo de esto es un residuo de redondeo: suma en la mora, pero no es un cliente en mora. */
export const MIN_MORA_CLIENTE = 1_000;
/** «Por revisar»: ventas con mora más antigua que esto que, aun así, pagaron hace poco. */
export const DIAS_MORA_POR_REVISAR = 90;
export const DIAS_PAGO_RECIENTE = 60;
/**
 * Ventas de Aqua que van a desistir, según cartera (22-dic-2026), aunque SmartHome aún las da por
 * vigentes. Es una lista cerrada por venta (prospect_id) y no por torre: así una venta nueva en esas
 * torres, o en el mismo apartamento, sí cuenta. Quitar cada una cuando SmartHome la marque desistida y
 * estén cerrados los informes anteriores: en esos meses sigue contando como venta existente.
 */
export const VENTAS_POR_DESISTIR: ReadonlySet<string> = new Set([
  "65879441-aa92-43a0-b57e-210e30d5a7e3", // torre 3 apto 112
  "1d5dc66c-7d64-4ec2-bbcc-e3a1ae17e77d", // torre 3 apto 212
  "82371a09-c666-45c5-b013-a6f62ce6e0ef", // torre 3 apto 312
  "8ff10133-81de-497c-a7fb-66d938487e25", // torre 3 apto 409
  "d8bab2c5-4442-4d43-b243-a74e448ac54f", // torre 4 apto 313
  "2a6ec604-1bce-4e48-bee9-8bc4a44534ae", // torre 4 apto 316
  "a75d3e63-0ce5-4655-879d-055497cfd920", // torre 5 apto 418
]);

const iso = (d: Date) => d.toISOString().slice(0, 10);
const ultimoDia = (anio: number, mes: number) => new Date(Date.UTC(anio, mes, 0)).getUTCDate();
const masDias = (fecha: string, n: number) => {
  const d = new Date(`${fecha}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return iso(d);
};
const diasEntre = (desde: string, hasta: string) => Math.round((Date.parse(hasta) - Date.parse(desde)) / 86_400_000);

export interface RangoCorte { desde: string; hasta: string }

/** Período del informe de `periodo` (YYYY-MM-01): el mes calendario completo. */
export function rangoCorte(periodo: string): RangoCorte {
  const anio = Number(periodo.slice(0, 4)), mes = Number(periodo.slice(5, 7));
  return { desde: `${periodo.slice(0, 7)}-01`, hasta: `${periodo.slice(0, 7)}-${String(ultimoDia(anio, mes)).padStart(2, "0")}` };
}

/** Último mes ya terminado (`hoy` = YYYY-MM-DD): el que corresponde informar. El mes en curso cierra su último día. */
export function ultimoPeriodoCerrado(hoy: string): string {
  const d = new Date(Date.UTC(Number(hoy.slice(0, 4)), Number(hoy.slice(5, 7)) - 2, 1));
  return `${iso(d).slice(0, 7)}-01`;
}

/** Último día en que el informe de `periodo` toma cambios de SmartHome: el del mes siguiente. */
export function ultimoDiaAbierto(periodo: string): string {
  return rangoCorte(masDias(rangoCorte(periodo).hasta, 1)).hasta;
}

/**
 * ¿Las cifras del informe ya quedaron fijas? Solo sigue abierto el generado del último mes terminado. Los
 * digitados a mano y los que se aprobaron cuando había revisión están cerrados.
 */
export function informeCerrado(i: { origen: OrigenInforme; estado: EstadoInforme; periodo: string }, hoy: string = hoyColombia()): boolean {
  return i.origen !== "smarthome" || i.estado === "aprobado" || hoy > ultimoDiaAbierto(i.periodo);
}

/** Fecha de hoy en Colombia (YYYY-MM-DD): los cortes son por día calendario local. */
export function hoyColombia(ahora: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bogota" }).format(ahora);
}

// ── Datos de entrada (filas de sh_cuotas, sh_abonos y cartera) ──────

export interface CuotaGen { payment_id: string; prospect_id: string; project_name: string | null; fecha: string | null; tipo: number | null; programado: number | null; motivo_retiro?: MotivoRetiro | null }
/** `primera_vez_at`: cuándo la sincronización vio el pago por primera vez (null: antes de guardarse ese dato). */
export interface AbonoGen { id: string; prospect_id: string; fecha: string | null; monto: number | null; motivo_retiro?: MotivoRetiro | null; primera_vez_at?: string | null }
/** `desistio_el`: día del desistimiento según el CRM (`fechasDesistimiento`); `retirado_at`: cuándo lo detectó la sincronización. */
export interface VentaGen { prospect_id: string; cliente: string | null; module: string | null; project_name?: string | null; vigente?: boolean; retirado_at?: string | null; desistio_el?: string | null; total_valor?: number | null }
/**
 * Recibo anotado en la bitácora del CRM (sh_eventos con es_pago). `fecha` es la del
 * registro, a veces semanas después del pago; la bitácora también anota los recibos
 * eliminados («… ha sido eliminado») y los subsidios, que no son recaudo de cuota inicial.
 */
export interface EventoPagoGen { prospect_id: string; fecha: string; monto: number | null; recibo?: string | null; contenido?: string | null }

/** Anotación de la bitácora del CRM sobre el ciclo de venta. */
export interface EventoCicloGen { prospect_id: string; fecha: string | null; contenido: string | null }

const CAMBIO_CICLO = /ciclo de venta de '[^']*' a '\s*Ciclo (de|Desistido)\b/i;

/**
 * Día en que desistió cada venta, según su cambio de ciclo en el CRM. No sirve «inmueble … a disponible»:
 * también se anota cuando el cliente se cambia de unidad. Si se reactivó y volvió a desistir, vale la última
 * vez. La bitácora guarda la hora de Colombia rotulada como UTC: el día se toma tal cual, sin convertir.
 */
export function fechasDesistimiento(eventos: readonly EventoCicloGen[]): Map<string, string> {
  const dia = new Map<string, string>();
  for (const e of [...eventos].sort((a, b) => (a.fecha ?? "").localeCompare(b.fecha ?? ""))) {
    const ciclo = CAMBIO_CICLO.exec(e.contenido ?? "")?.[1].toLowerCase();
    if (!e.fecha || !ciclo) continue;
    if (ciclo === "de") dia.delete(e.prospect_id); // volvió a un ciclo de compra o venta
    else if (!dia.has(e.prospect_id)) dia.set(e.prospect_id, e.fecha.slice(0, 10));
  }
  return dia;
}

const ELIMINADO = /ha sido eliminado/i;
const SUBSIDIO = /subsidio/i;

/** Proyecto del informe al que pertenece un proyecto de SmartHome (null: no se informa). */
export function proyectoDeSmarthome(projectName: string | null): ProyectoInforme | null {
  if (/manantial/i.test(projectName ?? "")) return "lotes_manantial";
  if (/aqua/i.test(projectName ?? "")) return "aqua";
  return null;
}

// ── Resultado ───────────────────────────────────────────────────────

export interface VentaPorRevisar {
  proyecto: ProyectoInforme;
  prospect_id: string;
  cliente: string;
  unidad: string;
  mora: number;
  diasMora: number;
  ultimoPago: string | null;
  /** Pagado en los últimos DIAS_PAGO_RECIENTE días antes del corte. */
  pagadoReciente: number;
}

/** Lo que deben al corte las ventas por desistir: no suma en ninguna otra cifra. */
export interface VentasPorDesistir {
  ventas: number;
  /** Cuota inicial vencida. */
  mora: number;
  /** Cuota inicial pendiente, incluida la vencida. */
  saldo: number;
  subsidio: number;
  credito: number;
}

export interface DetalleProyectoSmarthome {
  proyecto: ProyectoInforme;
  /** Cada pago de cuota inicial del período. */
  pagos: PagoMes[];
  /** Parte de los pagos del período que entró a SmartHome después del cierre. */
  registradoTarde: number;
  /** Parte de la mora que viene de cuotas de meses anteriores al período. */
  moraAnterior: number;
  /** Ventas en mora al corte (desde MIN_MORA_CLIENTE). */
  ventasEnMora: number;
  /** Subsidios que faltan por entrar al corte. Ajenos al mes: no suman en ninguna cifra del informe. */
  subsidioPendiente: number;
  ventasConSubsidio: number;
  /** Pagado en el período por ventas de contado: no suma en el recaudo ni en las separaciones. */
  contado: number;
  ventasContado: number;
  porDesistir: VentasPorDesistir;
  /** Crédito (tipo 5) al corte: no suma en la cartera del informe. */
  creditoSaldo: number;
  creditoMora: number;
}

/** Lo que respalda las cifras del informe (se recalcula con ellas). */
export interface DetalleSmarthome {
  corte: RangoCorte;
  /** Última sincronización de SmartHome usada. */
  sincronizado: string | null;
  /** Cuándo se calcularon las cifras por última vez (lo pone la ruta). */
  calculado?: string | null;
  proyectos: DetalleProyectoSmarthome[];
  porRevisar: VentaPorRevisar[];
  /** Pagos del período de ventas retiradas que solo aparecen en el CRM (no suman). */
  pagosSinSmarthome: PagoSinSmarthome[];
}

export interface PagoSinSmarthome { proyecto: ProyectoInforme; prospect_id: string; cliente: string; unidad: string; fecha: string; monto: number }

export interface InformeGenerado {
  cifras: CifraProyecto[];
  separaciones: SeparacionInforme[];
  mora_destacada: MoraDestacada[];
  detalle: DetalleSmarthome;
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const limpio = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();

/** «MANZANA 4 LOTE 14» → manzana 4, lote 14; otra unidad (ej. «TORRE 1 APTO 204») va completa como lote. */
function partesUnidad(module: string): { lote: string; manzana: string } {
  const m = /MANZANA\s*([^\s-]+).*?LOTE\s*([^\s-]+)/i.exec(module);
  return m ? { manzana: m[1], lote: m[2] } : { lote: limpio(module), manzana: "" };
}

/** Cuota inicial: todo menos el crédito (5) y el subsidio (2), que no paga el cliente. */
const esInicial = (c: CuotaGen) => !(c.tipo !== null && [TIPO_SUBSIDIO, 5].includes(c.tipo));

export function generarInformeSmarthome(
  periodo: string,
  todasCuotas: CuotaGen[],
  todosAbonos: AbonoGen[],
  ventas: VentaGen[],
  sincronizado: string | null,
  eventos: EventoPagoGen[] = [],
): InformeGenerado {
  const corte = rangoCorte(periodo);
  const { desde, hasta } = corte;
  const cuotas = todasCuotas.filter(cuentaEnSmarthome);
  const abonos = todosAbonos.filter(cuentaEnSmarthome);
  const porId = new Map(cuotas.map((c) => [c.payment_id, c]));
  const venta = new Map(ventas.map((v) => [v.prospect_id, v]));
  const nombre = (pid: string) => limpio(venta.get(pid)?.cliente) || "Cliente sin nombre";
  const unidad = (pid: string) => limpio(venta.get(pid)?.module);

  // Primera cuota (no crédito) de cada venta = su separación.
  const primera = new Map<string, CuotaGen>();
  for (const c of cuotas) {
    if (c.tipo === 5 || !c.fecha) continue;
    const p = primera.get(c.prospect_id);
    if (!p || c.fecha < (p.fecha as string)) primera.set(c.prospect_id, c);
  }
  const esSeparacion = new Set([...primera.values()].map((c) => c.payment_id));

  // Ventas de contado. Se exige que el plan cubra el valor de la venta: a una venta nueva
  // puede faltarle todavía el crédito en SmartHome, y no es de contado.
  const conCredito = new Set<string>(), planInicial = new Map<string, number>();
  for (const c of cuotas) {
    if (c.tipo === 5) conCredito.add(c.prospect_id);
    else if (esInicial(c) && proyectoDeSmarthome(c.project_name) === "aqua") planInicial.set(c.prospect_id, (planInicial.get(c.prospect_id) ?? 0) + (c.programado ?? 0));
  }
  const deContado = new Set([...planInicial].filter(([pid, plan]) => {
    const valor = Number(venta.get(pid)?.total_valor ?? 0);
    return valor > 0 && !conCredito.has(pid) && plan >= valor - 1;
  }).map(([pid]) => pid));

  // Pagado por cuota: antes del período y hasta el corte.
  const antes = new Map<string, number>(), alCorte = new Map<string, number>();
  const ultimoPago = new Map<string, string>(), reciente = new Map<string, number>();
  const inicioReciente = masDias(hasta, -DIAS_PAGO_RECIENTE);
  for (const a of abonos) {
    if (!a.fecha || a.fecha > hasta) continue;
    const k = cuotaDeAbono(a.id), m = a.monto ?? 0;
    alCorte.set(k, (alCorte.get(k) ?? 0) + m);
    if (a.fecha < desde) antes.set(k, (antes.get(k) ?? 0) + m);
    const c = porId.get(k);
    if (c && esInicial(c)) {
      if ((ultimoPago.get(a.prospect_id) ?? "") < a.fecha) ultimoPago.set(a.prospect_id, a.fecha);
      if (a.fecha > inicioReciente) reciente.set(a.prospect_id, (reciente.get(a.prospect_id) ?? 0) + m);
    }
  }

  const cifras = new Map<ProyectoInforme, CifraProyecto>();
  const detalle = new Map<ProyectoInforme, DetalleProyectoSmarthome>();
  const cifra = (p: ProyectoInforme) => {
    if (!cifras.has(p)) {
      cifras.set(p, { proyecto: p, recaudo_pagado: 0, recaudo_programado: 0, mora: 0, cartera_total: 0 });
      detalle.set(p, { proyecto: p, pagos: [], registradoTarde: 0, moraAnterior: 0, ventasEnMora: 0, subsidioPendiente: 0, ventasConSubsidio: 0, contado: 0, ventasContado: 0, porDesistir: { ventas: 0, mora: 0, saldo: 0, subsidio: 0, credito: 0 }, creditoSaldo: 0, creditoMora: 0 });
    }
    return { c: cifras.get(p)!, d: detalle.get(p)! };
  };
  for (const p of ["aqua", "lotes_manantial"] as const) cifra(p); // siempre presentes, aunque sea en cero

  // 1. Pagos del período.
  const contadoDelMes = new Set<string>();
  const sepPorVenta = new Map<string, { proyecto: ProyectoInforme; valor: number }>();
  for (const a of abonos) {
    if (!a.fecha || a.fecha < desde || a.fecha > hasta) continue;
    const c = porId.get(cuotaDeAbono(a.id));
    const p = c ? proyectoDeSmarthome(c.project_name) : null;
    if (!c || !p || !esInicial(c)) continue;
    const m = a.monto ?? 0;
    const { c: cf, d } = cifra(p);
    let clase: ClasePago;
    if (deContado.has(a.prospect_id)) {
      clase = "contado";
      d.contado += m;
      if (!contadoDelMes.has(a.prospect_id)) d.ventasContado += 1;
      contadoDelMes.add(a.prospect_id);
    } else if (esSeparacion.has(c.payment_id)) {
      clase = "separacion";
      const s = sepPorVenta.get(a.prospect_id) ?? { proyecto: p, valor: 0 };
      s.valor += m;
      sepPorVenta.set(a.prospect_id, s);
    } else if (c.fecha && c.fecha >= desde && c.fecha <= hasta) clase = "del_mes";
    else if (c.fecha && c.fecha > hasta) clase = "anticipo";
    else clase = "mora_recuperada";
    if (clase !== "contado") cf.recaudo_pagado += m;
    const tarde = !!a.primera_vez_at && hoyColombia(new Date(a.primera_vez_at)) > hasta;
    if (tarde) d.registradoTarde += m;
    d.pagos.push({
      id: a.id, prospect_id: a.prospect_id, cliente: nombre(a.prospect_id), unidad: unidad(a.prospect_id),
      fecha: a.fecha, monto: m, venceCuota: c.fecha, clase, ventaRetirada: a.motivo_retiro === "venta_retirada", registradoTarde: tarde,
    });
  }

  // 2. Programado, mora y saldo al corte. Sin ventas retiradas hasta el corte (ya no se cobraban) ni ventas
  // hechas después del corte (su separación es posterior): no existían al cierre del período.
  const posterior = (pid: string) => (primera.get(pid)?.fecha ?? "") > hasta;
  // Manda la fecha del CRM. Sin ella, la de detección: la sincronización corre de madrugada, así que
  // lo que detecta hoy desistió ayer.
  const desistioDespues = (pid: string) => {
    const real = venta.get(pid)?.desistio_el;
    if (real) return real > hasta;
    const at = venta.get(pid)?.retirado_at, detectado = at ? hoyColombia(new Date(at)) : "";
    return detectado >= PRIMER_RETIRO_CON_FECHA && masDias(detectado, -1) > hasta;
  };
  const aparte = new Set<string>(); // ventas por desistir
  const subsidios = new Map<ProyectoInforme, { prospect_id: string; programado: number; pagado: number }[]>();
  const porVenta = new Map<string, { proyecto: ProyectoInforme; cuotas: { fecha: string | null; programado: number }[]; pagado: number }>();
  for (const c of cuotas) {
    const p = proyectoDeSmarthome(c.project_name);
    if (!p || (c.motivo_retiro === "venta_retirada" && !desistioDespues(c.prospect_id)) || posterior(c.prospect_id)) continue;
    const prog = c.programado ?? 0, pagado = alCorte.get(c.payment_id) ?? 0;
    const { c: cf, d } = cifra(p);
    const desiste = VENTAS_POR_DESISTIR.has(c.prospect_id);
    if (desiste && !aparte.has(c.prospect_id)) {
      aparte.add(c.prospect_id);
      d.porDesistir.ventas += 1;
    }
    if (c.tipo === 5) {
      const pendiente = Math.max(0, prog - pagado);
      if (desiste) { d.porDesistir.credito += pendiente; continue; }
      d.creditoSaldo += pendiente;
      if (c.fecha && c.fecha <= hasta) d.creditoMora += pendiente;
      continue;
    }
    if (c.tipo === TIPO_SUBSIDIO) subsidios.set(p, [...(subsidios.get(p) ?? []), { prospect_id: c.prospect_id, programado: prog, pagado }]);
    if (!esInicial(c)) continue;
    if (c.fecha && c.fecha >= desde && c.fecha <= hasta && !esSeparacion.has(c.payment_id) && !deContado.has(c.prospect_id) && !desiste) cf.recaudo_programado += Math.max(0, prog - (antes.get(c.payment_id) ?? 0));
    const v = porVenta.get(c.prospect_id) ?? { proyecto: p, cuotas: [], pagado: 0 };
    v.cuotas.push({ fecha: c.fecha, programado: prog });
    v.pagado += pagado;
    porVenta.set(c.prospect_id, v);
  }
  for (const [p, cs] of subsidios) {
    const { d } = cifra(p);
    for (const [pid, falta] of subsidiosPendientes(cs)) {
      if (aparte.has(pid)) { d.porDesistir.subsidio += falta; continue; }
      d.subsidioPendiente += falta;
      d.ventasConSubsidio += 1;
    }
  }
  // Los pagos de la venta cubren sus cuotas de la más antigua a la más nueva; lo que no
  // alcanza es el saldo, y lo vencido de ese saldo, la mora.
  const moraVenta = new Map<string, { proyecto: ProyectoInforme; mora: number; masAntigua: string; cuotas: number }>();
  for (const [pid, v] of porVenta) {
    const { c: cf, d } = cifra(v.proyecto);
    if (aparte.has(pid)) {
      for (const { fecha, falta } of repartirPagos(v.cuotas, v.pagado)) {
        d.porDesistir.saldo += falta;
        if (fecha && fecha <= hasta) d.porDesistir.mora += falta;
      }
      continue;
    }
    let mora = 0, vencidas = 0, masAntigua: string | null = null;
    for (const { fecha, falta } of repartirPagos(v.cuotas, v.pagado)) {
      cf.cartera_total += falta;
      if (falta <= 0 || !fecha || fecha > hasta) continue;
      mora += falta;
      vencidas += 1;
      masAntigua ??= fecha;
      if (fecha < desde) d.moraAnterior += falta;
    }
    cf.mora += mora;
    if (masAntigua && mora >= MIN_MORA_CLIENTE) moraVenta.set(pid, { proyecto: v.proyecto, mora, masAntigua, cuotas: vencidas });
  }

  // 3. Clientes en mora destacados y ventas por revisar en SmartHome.
  const enMora = [...moraVenta.entries()].sort((a, b) => b[1].mora - a[1].mora);
  for (const [, v] of enMora) cifra(v.proyecto).d.ventasEnMora += 1;
  const mora_destacada: MoraDestacada[] = enMora.slice(0, MAX_MORA_DESTACADA).map(([pid, v]) => {
    const u = unidad(pid), s = v.cuotas === 1 ? "" : "s", dias = diasEntre(v.masAntigua, hasta);
    return {
      proyecto: v.proyecto, cliente: nombre(pid), prospect_id: pid, valor: r2(v.mora),
      detalle: `${u ? `${u.toLowerCase()} · ` : ""}${v.cuotas} cuota${s} vencida${s} · ${dias} día${dias === 1 ? "" : "s"}`,
    };
  });
  const porRevisar: VentaPorRevisar[] = enMora
    .filter(([pid, v]) => diasEntre(v.masAntigua, hasta) > DIAS_MORA_POR_REVISAR && (reciente.get(pid) ?? 0) > 0)
    .map(([pid, v]) => ({
      proyecto: v.proyecto, prospect_id: pid, cliente: nombre(pid), unidad: unidad(pid), mora: r2(v.mora),
      diasMora: diasEntre(v.masAntigua, hasta), ultimoPago: ultimoPago.get(pid) ?? null, pagadoReciente: r2(reciente.get(pid) ?? 0),
    }));

  const separaciones: SeparacionInforme[] = [...sepPorVenta.entries()]
    .map(([pid, s]) => ({ proyecto: s.proyecto, cliente: nombre(pid), ...partesUnidad(unidad(pid)), valor: r2(s.valor) }))
    .sort((a, b) => b.valor - a.valor);

  // 4. Pagos de ventas retiradas que el CRM registró en el período y SmartHome ya no entrega.
  const retiradas = new Map(ventas.filter((v) => v.vigente === false).map((v) => [v.prospect_id, v]));
  const deRetirada = eventos.filter((e) => retiradas.has(e.prospect_id) && (e.monto ?? 0) > 0).sort((a, b) => a.fecha.localeCompare(b.fecha));
  // Recibos válidos: sin los eliminados, sin subsidios y sin anotaciones repetidas del mismo recibo.
  const anulados = new Set(deRetirada.filter((e) => e.recibo && ELIMINADO.test(e.contenido ?? "")).map((e) => `${e.prospect_id}|${e.recibo}`));
  const validos = new Map<string, EventoPagoGen>();
  for (const e of deRetirada) {
    const txt = e.contenido ?? "";
    if (ELIMINADO.test(txt) || SUBSIDIO.test(txt) || (e.recibo && anulados.has(`${e.prospect_id}|${e.recibo}`))) continue;
    const clave = e.recibo ? `${e.prospect_id}|${e.recibo}` : `${e.prospect_id}|${hoyColombia(new Date(e.fecha))}|${Math.round(e.monto ?? 0)}`;
    if (!validos.has(clave)) validos.set(clave, e);
  }
  // Cada recibo consume un pago sincronizado de la misma venta y valor, sin importar la fecha:
  // el recibo puede registrarse semanas después del pago que ya llegó de SmartHome.
  const libres = new Map<string, number[]>();
  for (const a of todosAbonos) if (retiradas.has(a.prospect_id)) libres.set(a.prospect_id, [...(libres.get(a.prospect_id) ?? []), a.monto ?? 0]);
  const pagosSinSmarthome: PagoSinSmarthome[] = [];
  for (const e of validos.values()) {
    const monto = e.monto ?? 0, lista = libres.get(e.prospect_id) ?? [];
    const i = lista.findIndex((m) => Math.abs(m - monto) < 1);
    if (i >= 0) { lista.splice(i, 1); continue; }
    const fecha = hoyColombia(new Date(e.fecha)), p = proyectoDeSmarthome(retiradas.get(e.prospect_id)?.project_name ?? null);
    if (!p || fecha < desde || fecha > hasta) continue;
    pagosSinSmarthome.push({ proyecto: p, prospect_id: e.prospect_id, cliente: nombre(e.prospect_id), unidad: unidad(e.prospect_id), fecha, monto: r2(monto) });
  }

  const orden: ProyectoInforme[] = ["aqua", "lotes_manantial"];
  return {
    cifras: orden.map((p) => {
      const c = cifras.get(p)!;
      return { ...c, recaudo_pagado: r2(c.recaudo_pagado), recaudo_programado: r2(c.recaudo_programado), mora: r2(c.mora), cartera_total: r2(c.cartera_total) };
    }),
    separaciones,
    mora_destacada,
    detalle: {
      corte,
      sincronizado,
      proyectos: orden.map((p) => {
        const d = detalle.get(p)!;
        return {
          ...d,
          moraAnterior: r2(d.moraAnterior),
          subsidioPendiente: r2(d.subsidioPendiente),
          registradoTarde: r2(d.registradoTarde),
          contado: r2(d.contado),
          porDesistir: { ...d.porDesistir, mora: r2(d.porDesistir.mora), saldo: r2(d.porDesistir.saldo), subsidio: r2(d.porDesistir.subsidio), credito: r2(d.porDesistir.credito) },
          creditoSaldo: r2(d.creditoSaldo),
          creditoMora: r2(d.creditoMora),
          pagos: d.pagos.sort((a, b) => a.fecha.localeCompare(b.fecha) || a.cliente.localeCompare(b.cliente, "es")),
        };
      }),
      porRevisar,
      pagosSinSmarthome,
    },
  };
}
