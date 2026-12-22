import assert from "node:assert/strict";
import test from "node:test";

import { computeCartera, creditoAparte, creditosVencidos, subsidiosPendientes } from "@/lib/cartera/compute";
import type { PaymentSummaryItem } from "@/lib/smarthome/types";

const HOY = new Date("2026-12-22T12:00:00Z");
const cuota = (n: number, date: string, valor: number, pagado: number, paymentType = 1): PaymentSummaryItem => ({
  paymentId: `c${n}`, paymentType, paymentTypeDescription: "", title: `cuota ${n}`, date: `${date}T00:00:00`, isVerified: true,
  paymentAmountValue: pagado, scheduledPaymentAmountValue: valor,
  payments: pagado ? [{ paymentId: `p${n}`, title: "", date: `${date}T00:00:00`, amountValue: pagado, isVerified: true }] : [],
});

test("un cliente que pagó de más una cuota y de menos otra está al día (torre 2 apto 406)", () => {
  // Debía $128.115.000 en dos cuotas y los pagó completos, repartidos de forma desigual.
  const c = computeCartera([cuota(1, "2026-06-30", 64_057_500, 88_942_500), cuota(2, "2026-06-30", 64_057_500, 39_172_500)], HOY);
  assert.deepEqual([c.montoEnMora, c.cuotasVencidas, c.diasMora, c.semaforo, c.saldo], [0, 0, 0, "al_dia", 0]);
  assert.deepEqual([c.cuotasPagadas, c.proximaCuotaFecha], [2, null]);
});

test("lo pagado cubre primero las cuotas más antiguas: mora, días y próxima cuota salen de lo que falta", () => {
  // Pagó 2,5M de 5M: cubre septiembre y octubre, y la mitad de noviembre. El anticipo a enero también compensa.
  const c = computeCartera([
    cuota(4, "2027-01-15", 1_000_000, 500_000), // SmartHome no garantiza el orden de las cuotas
    cuota(1, "2026-09-15", 1_000_000, 1_000_000),
    cuota(2, "2026-10-15", 1_000_000, 0),
    cuota(3, "2026-11-15", 1_000_000, 1_000_000),
    cuota(5, "2027-02-15", 1_000_000, 0),
  ], HOY);
  assert.deepEqual([c.montoEnMora, c.moraInicial, c.cuotasVencidas, c.diasMora, c.semaforo], [500_000, 500_000, 1, 37, "d31_60"]);
  assert.deepEqual([c.cuotasPagadas, c.cuotasPorVencer, c.cuotasTotal, c.saldo], [2, 2, 5, 2_500_000]);
  assert.deepEqual([c.proximaCuotaFecha, c.proximaCuotaValor], ["2027-01-15", 1_000_000]);
});

test("los pagos de cuota inicial no tapan el crédito vencido, ni al revés", () => {
  const c = computeCartera([
    cuota(1, "2026-06-30", 10_000_000, 12_000_000), // $2M pagados de más en la cuota inicial
    cuota(2, "2026-09-30", 100_000_000, 0, 5), // desembolso del banco pendiente
  ], HOY);
  assert.deepEqual([c.moraInicial, c.moraCredito, c.montoEnMora, c.cuotasVencidas], [0, 100_000_000, 100_000_000, 1]);
});

test("un subsidio pendiente no es mora del cliente ni su próxima cuota", () => {
  // Torre 2 apto 505: el cliente pagó su parte y falta que llegue el subsidio (tipo 2), vencido y otro por vencer.
  const c = computeCartera([
    cuota(1, "2026-09-01", 1_000_000, 1_000_000),
    cuota(2, "2026-10-30", 13_183_305, 0, 2),
    cuota(3, "2027-01-10", 2_000_000, 0, 2),
    cuota(4, "2027-03-30", 127_640_000, 0, 5),
  ], HOY);
  assert.deepEqual([c.montoEnMora, c.moraInicial, c.cuotasVencidas, c.diasMora, c.semaforo], [0, 0, 0, 0, "al_dia"]);
  assert.deepEqual([c.proximaCuotaFecha, c.proximaCuotaValor], ["2027-03-30", 127_640_000]);
  // Las cuotas que se cuentan son las del cliente (sin subsidios), y cuadran entre sí.
  assert.deepEqual([c.cuotasPagadas, c.cuotasPorVencer, c.cuotasTotal], [1, 1, 2]);
  assert.equal(c.saldo, 142_823_305); // el saldo de la venta sí lo incluye: ese dinero falta por entrar
});

test("un subsidio pagado no tapa las cuotas que debe el cliente", () => {
  const c = computeCartera([cuota(1, "2026-11-30", 1_000_000, 0), cuota(2, "2026-10-30", 5_000_000, 6_000_000, 2)], HOY);
  assert.deepEqual([c.moraInicial, c.cuotasVencidas], [1_000_000, 1]);
});

test("suma los subsidios pendientes por venta", () => {
  const m = subsidiosPendientes([
    { prospect_id: "A", programado: 13_183_305, pagado: 0 },
    { prospect_id: "A", programado: 2_000_000, pagado: 500_000 },
    { prospect_id: "B", programado: 7_000_000, pagado: 7_000_000 }, // ya llegó: no aparece
  ]);
  assert.deepEqual([...m], [["A", 14_683_305]]);
});

test("solo en Aqua el crédito va aparte de la mora", () => {
  assert.deepEqual(["Aqua Club Residencial", "AQUA Etapa 2", "Lotes Reservas del Manantial", "", null].map(creditoAparte), [true, true, false, false, false]);
});

test("con el crédito aparte, un desembolso vencido no es mora, ni cuota, ni próxima cuota del cliente", () => {
  // Torre 1 apto 401: debe $477.550 de la cuota inicial y falta el desembolso, vencido antes que su cuota.
  const plan = [
    cuota(1, "2026-10-30", 1_000_000, 522_450),
    cuota(2, "2026-09-30", 115_303_000, 0, 5),
    cuota(3, "2027-01-30", 5_000_000, 0, 5),
    cuota(4, "2027-02-28", 2_000_000, 0),
  ];
  const c = computeCartera(plan, HOY, { creditoAparte: true });
  assert.deepEqual([c.montoEnMora, c.moraInicial, c.moraCredito, c.cuotasVencidas, c.diasMora, c.semaforo], [477_550, 477_550, 0, 1, 53, "d31_60"]);
  assert.deepEqual([c.proximaCuotaFecha, c.cuotasPagadas, c.cuotasPorVencer, c.cuotasTotal], ["2027-02-28", 0, 1, 2]);
  assert.deepEqual([c.saldoCredito, c.saldo], [120_303_000, 122_780_550]); // ese dinero falta por entrar
  // Lotes: sin la opción, el crédito vencido sigue siendo mora.
  const lotes = computeCartera(plan, HOY);
  assert.deepEqual([lotes.moraCredito, lotes.cuotasVencidas, lotes.diasMora], [115_303_000, 2, 83]);
});

test("créditos vencidos por venta: valor y días desde el más antiguo sin cubrir", () => {
  const credito = (prospect_id: string, fecha: string | null, programado: number, pagado: number, project_name = "Aqua Club Residencial") => ({ prospect_id, project_name, fecha, programado, pagado });
  const m = creditosVencidos([
    credito("A", "2026-08-31", 100_000_000, 0),
    credito("B", "2026-10-31", 40_000_000, 10_000_000), // el pago cubre primero agosto
    credito("B", "2026-08-31", 10_000_000, 0),
    credito("B", "2027-03-31", 60_000_000, 0), // aún no vence
    credito("C", "2026-08-31", 90_000_000, 90_000_000), // ya desembolsado
    credito("D", "2027-01-31", 90_000_000, 0),
    credito("E", null, 90_000_000, 0), // sin fecha no se sabe si venció
    credito("F", "2026-08-31", 90_000_000, 0, "Lotes Reservas del Manantial"), // en Lotes sí es mora
  ], HOY);
  assert.deepEqual([...m], [["A", { valor: 100_000_000, dias: 113 }], ["B", { valor: 40_000_000, dias: 52 }]]);
});
