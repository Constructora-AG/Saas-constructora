import type { PaymentSummaryItem } from "@/lib/smarthome/types";

export type Semaforo = "al_dia" | "d1_30" | "d31_60" | "d61_90" | "d90_mas";

/** Tipo de cuota «SUBSIDIO AG» / «Caja de Compensación» en SmartHome: lo paga un tercero, no el cliente. */
export const TIPO_SUBSIDIO = 2;

/** Días de atraso desde los que un crédito sin desembolsar se marca para revisar. */
export const DIAS_CREDITO_POR_REVISAR = 90;

export interface CarteraCalc {
  totalProgramado: number;
  totalPagado: number;
  saldo: number;
  saldoInicial: number; // falta de cuota inicial (separación + cuotas)
  saldoCredito: number; // falta del crédito
  cuotasVencidas: number;
  cuotasPagadas: number;   // cuotas cubiertas (pagadas al 100%)
  cuotasPorVencer: number; // cuotas futuras aún no pagadas
  cuotasTotal: number; // cuotas del cliente (sin subsidios ni crédito aparte)
  montoEnMora: number;
  moraInicial: number; // vencido de cuota inicial (separación + cuotas)
  moraCredito: number; // vencido del crédito
  diasMora: number;
  semaforo: Semaforo;
  proximaCuotaFecha: string | null;
  proximaCuotaValor: number | null;
}

function dayDiff(from: Date, to: Date): number {
  return Math.floor((to.getTime() - from.getTime()) / 86_400_000);
}

export function semaforoFromDias(dias: number): Semaforo {
  if (dias <= 0) return "al_dia";
  if (dias <= 30) return "d1_30";
  if (dias <= 60) return "d31_60";
  if (dias <= 90) return "d61_90";
  return "d90_mas";
}

export const SEMAFORO_LABEL: Record<Semaforo, string> = {
  al_dia: "Al día",
  d1_30: "1-30 días",
  d31_60: "31-60 días",
  d61_90: "61-90 días",
  d90_mas: "+90 días",
};

export const SEMAFORO_COLOR: Record<Semaforo, string> = {
  al_dia: "#2f9e5b",
  d1_30: "#c9a227",
  d31_60: "#d98324",
  d61_90: "#cf5b2c",
  d90_mas: "#c0392b",
};

/**
 * Reparte lo pagado de una venta entre sus cuotas, de la más antigua a la más nueva, y
 * devuelve cuánto falta de cada una. SmartHome puede anotar de más en una cuota y de menos
 * en otra: mirando cada cuota por separado aparecen deudas de clientes que están al día.
 * Es la regla de su reporte de proyección («Saldo en Mora» = facturado − pagado de la venta).
 */
export function repartirPagos<T extends { fecha: string | null; programado: number }>(cuotas: readonly T[], pagado: number): (T & { falta: number })[] {
  let disponible = pagado;
  return [...cuotas].sort((a, b) => (a.fecha ?? "9999").localeCompare(b.fecha ?? "9999")).map((c) => {
    const cubierto = Math.min(c.programado, disponible);
    disponible -= cubierto;
    return { ...c, falta: c.programado - cubierto };
  });
}

/** Subsidio que falta por entrar de cada venta (`cuotas`: solo las de TIPO_SUBSIDIO). Sin pendientes, no aparece. */
export function subsidiosPendientes(cuotas: readonly { prospect_id: string; programado: number | null; pagado: number | null }[]): Map<string, number> {
  const porVenta = new Map<string, number>();
  for (const c of cuotas) porVenta.set(c.prospect_id, (porVenta.get(c.prospect_id) ?? 0) + Number(c.programado ?? 0) - Number(c.pagado ?? 0));
  return new Map([...porVenta].filter(([, falta]) => falta > 0.5));
}

/**
 * Proyectos donde el crédito lo desembolsa el banco: va aparte de la mora del cliente.
 * Decisión de cartera (22-dic-2026): solo Aqua; en Lotes el crédito vencido sí es mora.
 */
export function creditoAparte(proyecto: string | null | undefined): boolean {
  return /aqua/i.test(proyecto ?? "");
}

export interface CreditoVencido { valor: number; dias: number }

/**
 * Crédito vencido sin desembolsar de cada venta de los proyectos con crédito aparte
 * (`cuotas`: solo las de tipo 5). Los días se cuentan desde el más antiguo sin cubrir.
 */
export function creditosVencidos(
  cuotas: readonly { prospect_id: string; project_name: string | null; fecha: string | null; programado: number | null; pagado: number | null }[],
  today: Date = new Date(),
): Map<string, CreditoVencido> {
  const porVenta = new Map<string, { cuotas: { fecha: string | null; programado: number }[]; pagado: number }>();
  for (const c of cuotas) {
    if (!creditoAparte(c.project_name)) continue;
    const v = porVenta.get(c.prospect_id) ?? { cuotas: [], pagado: 0 };
    v.cuotas.push({ fecha: c.fecha, programado: Number(c.programado ?? 0) });
    v.pagado += Number(c.pagado ?? 0);
    porVenta.set(c.prospect_id, v);
  }
  const vencidos = new Map<string, CreditoVencido>();
  for (const [venta, v] of porVenta) {
    const faltan = repartirPagos(v.cuotas, v.pagado).filter((c) => c.falta > 0.5 && c.fecha && new Date(c.fecha) <= today);
    if (faltan.length) vencidos.set(venta, { valor: faltan.reduce((s, c) => s + c.falta, 0), dias: dayDiff(new Date(faltan[0].fecha!), today) });
  }
  return vencidos;
}

/**
 * Calcula la cartera de una venta a partir del plan de pagos de Smarthome.
 * Los pagos se compensan dentro de la venta (ver repartirPagos), por separado para la cuota
 * inicial y el crédito. Una cuota está vencida si su fecha ya pasó y los pagos no la alcanzan a cubrir.
 * Los días de mora se cuentan desde la cuota vencida más antigua sin saldar.
 * Los subsidios suman en el saldo de la venta, pero no son mora ni cuotas del cliente
 * (ver subsidiosPendientes). Con `creditoAparte`, tampoco lo es el crédito (ver creditosVencidos).
 */
export function computeCartera(
  items: PaymentSummaryItem[],
  today: Date = new Date(),
  opciones: { creditoAparte?: boolean } = {},
): CarteraCalc {
  let totalProgramado = 0;
  let totalPagado = 0;
  let cuotasVencidas = 0;
  let montoEnMora = 0;
  let moraInicial = 0, moraCredito = 0;
  let oldestOverdue: Date | null = null;
  // Separado por concepto: crédito (paymentType 5) vs cuota inicial (separación 0 + cuotas 1).
  let progCredito = 0, pagCredito = 0, progInicial = 0, pagInicial = 0, pagSubsidio = 0;
  let cuotasPagadas = 0, cuotasPorVencer = 0;

  const futuras: { fecha: Date; valor: number }[] = [];

  for (const it of items) {
    const esperado = it.scheduledPaymentAmountValue ?? 0;
    const pagado = (it.payments ?? []).reduce((s, p) => s + (p.amountValue ?? 0), 0);
    totalProgramado += esperado;
    totalPagado += pagado;
    if (it.paymentType === 5) { progCredito += esperado; pagCredito += pagado; }
    else { progInicial += esperado; pagInicial += pagado; }
    if (it.paymentType === TIPO_SUBSIDIO) pagSubsidio += pagado;
  }

  const inicial = items.filter((it) => it.paymentType !== 5 && it.paymentType !== TIPO_SUBSIDIO), credito = opciones.creditoAparte ? [] : items.filter((it) => it.paymentType === 5);
  const valores = (xs: PaymentSummaryItem[]) => xs.map((it) => ({ fecha: it.date, programado: it.scheduledPaymentAmountValue ?? 0 }));
  for (const [cuotas, pagado, esCredito] of [[valores(inicial), pagInicial - pagSubsidio, false], [valores(credito), pagCredito, true]] as const) {
    for (const { fecha: vence, falta } of repartirPagos(cuotas, pagado)) {
      const fecha = new Date(vence);
      if (falta <= 0.005) {
        cuotasPagadas += 1; // cubierta al 100%
      } else if (fecha <= today) {
        cuotasVencidas += 1;
        montoEnMora += falta;
        if (esCredito) moraCredito += falta;
        else moraInicial += falta;
        if (!oldestOverdue || fecha < oldestOverdue) oldestOverdue = fecha;
      } else {
        cuotasPorVencer += 1;
        futuras.push({ fecha, valor: falta });
      }
    }
  }

  const saldo = Math.max(0, totalProgramado - totalPagado);
  const diasMora = oldestOverdue ? Math.max(0, dayDiff(oldestOverdue, today)) : 0;
  const semaforo = semaforoFromDias(diasMora);

  futuras.sort((a, b) => a.fecha.getTime() - b.fecha.getTime());
  const prox = futuras[0];

  return {
    totalProgramado,
    totalPagado,
    saldo,
    saldoInicial: Math.max(0, progInicial - pagInicial),
    saldoCredito: Math.max(0, progCredito - pagCredito),
    cuotasVencidas,
    cuotasPagadas,
    cuotasPorVencer,
    cuotasTotal: inicial.length + credito.length,
    montoEnMora,
    moraInicial,
    moraCredito,
    diasMora,
    semaforo,
    proximaCuotaFecha: prox ? prox.fecha.toISOString().slice(0, 10) : null,
    proximaCuotaValor: prox ? prox.valor : null,
  };
}
