import assert from "node:assert/strict";
import test from "node:test";

import { VENTAS_POR_DESISTIR, fechasDesistimiento, generarInformeSmarthome, informeCerrado, rangoCorte, ultimoDiaAbierto, ultimoPeriodoCerrado, type AbonoGen, type CuotaGen, type EventoPagoGen } from "@/lib/cartera/informeSmarthome";

test("el período es el mes calendario completo, del primero al último día", () => {
  assert.deepEqual(rangoCorte("2026-01-01"), { desde: "2026-01-01", hasta: "2026-01-31" });
  assert.deepEqual(rangoCorte("2026-02-01"), { desde: "2026-02-01", hasta: "2026-02-28" });
  assert.deepEqual(rangoCorte("2028-02-01"), { desde: "2028-02-01", hasta: "2028-02-29" }); // bisiesto
  assert.deepEqual(rangoCorte("2026-04-01"), { desde: "2026-04-01", hasta: "2026-04-30" });
  assert.deepEqual(rangoCorte("2026-12-01"), { desde: "2026-12-01", hasta: "2026-12-31" });
});

test("el período a informar es el último mes ya terminado", () => {
  assert.equal(ultimoPeriodoCerrado("2026-12-21"), "2026-11-01");
  assert.equal(ultimoPeriodoCerrado("2026-12-31"), "2026-11-01"); // el último día aún no cierra el mes
  assert.equal(ultimoPeriodoCerrado("2027-01-01"), "2026-12-01"); // cambio de año
  assert.equal(ultimoPeriodoCerrado("2027-03-01"), "2027-02-01");
});

// Octubre 2026: del 1 al 31 de octubre.
const L = "Lotes Reservas del Manantial", AQ = "Aqua Club Residencial";
const uuid = (s: string) => s.padEnd(36, "0");
const cuota = (id: string, pid: string, proyecto: string, fecha: string, programado: number, tipo = 0, motivo_retiro: CuotaGen["motivo_retiro"] = null): CuotaGen =>
  ({ payment_id: uuid(id), prospect_id: pid, project_name: proyecto, fecha, tipo, programado, motivo_retiro });
const pago = (id: string, pid: string, fecha: string, monto: number, n: number, motivo_retiro: AbonoGen["motivo_retiro"] = null): AbonoGen =>
  ({ id: `${uuid(id)}-${uuid(`p${n}`)}`, prospect_id: pid, fecha, monto, motivo_retiro });

const cuotas: CuotaGen[] = [
  cuota("a0", "A", L, "2026-01-10", 2_000_000), // separación de A (enero)
  cuota("a1", "A", L, "2026-05-15", 1_000_000), // sin pago propio: la cubren los demás pagos de A
  cuota("a2", "A", L, "2026-10-15", 1_000_000), // del mes, pagada en octubre
  cuota("a3", "A", L, "2026-11-15", 1_000_000), // anticipo parcial
  cuota("a4", "A", L, "2026-10-31", 1_000_000), // vence el último día del mes: ya está vencida al corte
  cuota("a6", "A", L, "2026-10-20", 1_000_000), // del mes, pagada antes (septiembre)
  cuota("a5", "A", L, "2027-01-01", 50_000_000, 5), // crédito
  cuota("ot", "A", L, "2026-10-10", 9_000_000, 2), // tipo 2: no es recaudo de cuota inicial
  cuota("t3", "A", L, "2026-10-12", 500_000, 3), // tipo 3: sí es recaudo de cuota inicial
  cuota("ax", "A", L, "2026-10-15", 1_000_000, 0, "retirado_del_plan"), // versión vieja de a2
  cuota("b0", "B", L, "2026-10-05", 3_000_000), // separación de B (venta nueva)
  cuota("b1", "B", L, "2026-11-05", 1_000_000),
  cuota("r0", "R", L, "2026-08-01", 5_000_000, 0, "venta_retirada"),
  cuota("r1", "R", L, "2026-10-10", 1_000_000, 0, "venta_retirada"),
  cuota("v0", "V", L, "2026-01-05", 2_500_000), // mora de enero sin ningún pago: suma, pero no es «por revisar»
  cuota("n0", "N", L, "2026-11-05", 4_000_000), // venta hecha después del corte: no existía al 30 de octubre
  cuota("n5", "N", L, "2027-06-01", 80_000_000, 5),
  cuota("q0", "Q", AQ, "2025-01-01", 4_000_000),
  cuota("q1", "Q", AQ, "2026-10-12", 2_000_000),
  cuota("w0", "W", AQ, "2025-03-01", 1_500_000),
  cuota("w1", "W", AQ, "2025-04-01", 1_000_000), // W debe desde 2025, aunque también espera el crédito
  cuota("w5", "W", AQ, "2026-12-01", 100_000_000, 5),
  cuota("ws", "W", AQ, "2026-10-01", 13_000_000, 2), // subsidio que no ha llegado: ajeno al mes
  cuota("e0", "E", AQ, "2026-06-01", 64_000_000), // E pagó de más esta cuota…
  cuota("e1", "E", AQ, "2026-06-30", 64_000_000), // …y de menos esta: en total está al día
  cuota("c0", "C", L, "2026-09-01", 1_000_000), // C debe $38 por redondeo
];
const abonos: AbonoGen[] = [
  pago("a0", "A", "2026-01-10", 2_000_000, 1),
  { ...pago("a2", "A", "2026-10-10", 1_000_000, 2), primera_vez_at: "2026-11-06T15:00:00Z" }, // registrado en SmartHome después del cierre
  { ...pago("a3", "A", "2026-10-20", 400_000, 3), primera_vez_at: "2026-11-01T03:00:00Z" }, // 10 p. m. del 31 en Colombia (1 nov en UTC): aún dentro del mes
  pago("a6", "A", "2026-09-25", 1_000_000, 4),
  pago("ot", "A", "2026-10-10", 9_000_000, 5),
  pago("ax", "A", "2026-10-10", 1_000_000, 6, "retirado_del_plan"), // el mismo pago guardado dos veces
  pago("b0", "B", "2026-10-05", 3_000_000, 7),
  pago("r1", "R", "2026-10-10", 1_000_000, 8, "venta_retirada"),
  pago("b1", "B", "2026-10-12", 500_000, 11, "retirado_del_plan"), // pago anulado en SmartHome: la cuota sigue pendiente
  pago("q0", "Q", "2025-01-01", 4_000_000, 9),
  pago("q1", "Q", "2026-10-31", 2_000_000, 10), // el último día del mes: entra en octubre
  pago("t3", "A", "2026-10-12", 500_000, 12),
  pago("w1", "W", "2026-10-15", 200_000, 16),
  pago("e0", "E", "2026-06-12", 89_000_000, 17),
  pago("e1", "E", "2026-06-23", 39_000_000, 18),
  pago("c0", "C", "2026-09-01", 999_962, 19),
  pago("r0", "R", "2026-07-01", 2_000_000, 15, "venta_retirada"), // separación de R, pagada en julio
];
const ventas = [
  { prospect_id: "A", cliente: "Ana  Ruiz Pérez", module: "MANZANA 2 LOTE 3", project_name: L },
  { prospect_id: "B", cliente: "Beto Díaz Gómez", module: "MANZANA 4 LOTE 14" },
  { prospect_id: "R", cliente: "Rita Mora Peña", module: "MANZANA 5 LOTE 1", project_name: L, vigente: false },
  { prospect_id: "Q", cliente: "Quique Ortiz Sol", module: "TORRE 1 APTO 204" },
  { prospect_id: "V", cliente: "Vale Ríos Luna", module: "MANZANA 9 LOTE 9" },
  { prospect_id: "W", cliente: "Wilmer Paz Rey", module: "TORRE 2 APTO 105" },
  { prospect_id: "E", cliente: "Elsa Pino Mar", module: "TORRE 2 APTO 406" },
  { prospect_id: "C", cliente: "Caro Lara Paz", module: "MANZANA 4 LOTE 2" },
];
// Bitácora del CRM: recibos registrados (la fecha es la del registro, a veces semanas después del pago).
const ev = (fecha: string, monto: number, recibo: string, contenido: string, pid = "R"): EventoPagoGen =>
  ({ prospect_id: pid, fecha: `${fecha}T14:00:00Z`, monto, recibo, contenido });
const eventos: EventoPagoGen[] = [
  ev("2026-10-12", 1_000_000, "10", "Pago Cuota Inicial . Recibo de caja No. 10."), // es r1 (10 oct): ya está sincronizado
  ev("2026-10-18", 700_000, "11", "Pago Cuota Inicial . Recibo de caja No. 11."), // R ya desistió: SmartHome no lo entrega
  ev("2026-10-18", 700_000, "11", "Pago Cuota Inicial . Recibo de caja No. 11."), // el mismo recibo anotado dos veces
  ev("2026-10-20", 500_000, "12", "Pago Cuota Inicial . Recibo de caja No. 12."),
  ev("2026-10-20", 500_000, "12", "El recibo de caja parcial No. 12 Ref. Pago con el valor $500,000.00 ha sido eliminado. Comentario: error"),
  ev("2026-10-22", 13_000_000, "13", "Pago SUBSIDIO AG . Recibo de caja No. 13."), // subsidio: no es recaudo de cuota inicial
  ev("2026-10-25", 2_000_000, "14", "Pago separación . Recibo de caja No. 14."), // separación de julio registrada en octubre: ya sincronizada
  ev("2026-11-03", 300_000, "15", "Pago Cuota Inicial . Recibo de caja No. 15."), // otro mes
  ev("2026-10-27", 9_999, "16", "Pago Cuota Inicial . Recibo de caja No. 16.", "A"), // venta vigente: su pago llega por SmartHome
];
const inf = generarInformeSmarthome("2026-10-01", cuotas, abonos, ventas, "2026-10-31T09:47:00Z", eventos);

test("calcula las cifras de cada proyecto con las definiciones acordadas", () => {
  const lotes = inf.cifras.find((c) => c.proyecto === "lotes_manantial")!;
  // Pagos del período: a2 + a3 (anticipo) + b0 (separación) + r1 (venta retirada) + t3 (tipo 3). Sin el tipo 2 ni el duplicado.
  assert.equal(lotes.recaudo_pagado, 5_900_000);
  // Vencen en el período: a2 (1M) + a4 (1M) + a6 (ya pagada antes: 0) + t3 (0,5M). Sin la venta retirada ni b0,
  // la separación de B: tampoco cuenta en el recaudo real, y el cumplimiento compara los dos.
  assert.equal(lotes.recaudo_programado, 2_500_000);
  // Mora y cartera por venta, como «Saldo en Mora» de SmartHome (vencido − pagado de toda la venta):
  // A debe 1,6M (venció 6,5M y pagó 4,9M), V 2,5M de enero y C 38 pesos.
  assert.equal(lotes.mora, 4_100_038);
  assert.equal(lotes.cartera_total, 6_100_038); // A 2,6M + B 1M (sin el pago anulado) + V 2,5M + C, sin crédito, venta retirada ni venta posterior al corte

  // Aqua: W debe 2,3M aunque espere el crédito. E está al día: lo pagado de más en una cuota cubre la otra.
  const aqua = inf.cifras.find((c) => c.proyecto === "aqua")!;
  assert.deepEqual([aqua.recaudo_pagado, aqua.recaudo_programado, aqua.mora, aqua.cartera_total], [2_200_000, 2_000_000, 2_300_000, 2_300_000]);

  // El subsidio pendiente de W va aparte: no suma en mora, cartera ni programado. El de A ya llegó.
  assert.deepEqual(inf.detalle.proyectos.map((p) => [p.proyecto, p.subsidioPendiente, p.ventasConSubsidio]), [["aqua", 13_000_000, 1], ["lotes_manantial", 0, 0]]);

  // Parte de la mora que viene de meses anteriores (los pagos cubren primero lo más antiguo): V y C en Lotes, W en Aqua.
  assert.deepEqual(inf.detalle.proyectos.map((p) => [p.proyecto, p.moraAnterior]), [["aqua", 2_300_000], ["lotes_manantial", 2_500_038]]);
});

test("las separaciones salen de la primera cuota de cada venta, con su unidad", () => {
  assert.deepEqual(inf.separaciones, [{ proyecto: "lotes_manantial", cliente: "Beto Díaz Gómez", lote: "14", manzana: "4", valor: 3_000_000 }]);
});

test("destaca a los clientes en mora y marca por revisar a quien paga pero debe desde hace meses", () => {
  // C debe 38 pesos: suma en la mora, pero no es un cliente para destacar.
  assert.deepEqual(inf.mora_destacada.map((m) => [m.cliente, m.valor, m.detalle]), [
    ["Vale Ríos Luna", 2_500_000, "manzana 9 lote 9 · 1 cuota vencida · 299 días"],
    ["Wilmer Paz Rey", 2_300_000, "torre 2 apto 105 · 2 cuotas vencidas · 609 días"],
    ["Ana Ruiz Pérez", 1_600_000, "manzana 2 lote 3 · 2 cuotas vencidas · 11 días"],
  ]);
  // W debe desde 2025 y pagó en octubre. V no ha pagado nada y A solo tiene 11 días de mora.
  assert.deepEqual(inf.detalle.porRevisar.map((v) => [v.cliente, v.mora, v.diasMora, v.ultimoPago, v.pagadoReciente]), [["Wilmer Paz Rey", 2_300_000, 609, "2026-10-15", 200_000]]);
});

test("guarda cada pago del período con su clasificación, y el crédito aparte", () => {
  const lotes = inf.detalle.proyectos.find((p) => p.proyecto === "lotes_manantial")!;
  assert.deepEqual(lotes.pagos.map((p) => [p.fecha, p.monto, p.clase, p.ventaRetirada]), [
    ["2026-10-05", 3_000_000, "separacion", false],
    ["2026-10-10", 1_000_000, "del_mes", false],
    ["2026-10-10", 1_000_000, "del_mes", true],
    ["2026-10-12", 500_000, "del_mes", false],
    ["2026-10-20", 400_000, "anticipo", false],
  ]);
  assert.equal(lotes.pagos.reduce((t, p) => t + p.monto, 0), inf.cifras.find((c) => c.proyecto === "lotes_manantial")!.recaudo_pagado);
  assert.deepEqual([lotes.creditoSaldo, lotes.creditoMora, lotes.ventasEnMora], [50_000_000, 0, 2]);
  assert.deepEqual(inf.detalle.corte, { desde: "2026-10-01", hasta: "2026-10-31" });
});

test("marca los pagos que entraron a SmartHome después del cierre del mes", () => {
  const lotes = inf.detalle.proyectos.find((p) => p.proyecto === "lotes_manantial")!;
  assert.deepEqual(lotes.pagos.filter((p) => p.registradoTarde).map((p) => [p.fecha, p.monto]), [["2026-10-10", 1_000_000]]);
  assert.equal(lotes.registradoTarde, 1_000_000);
  // Sin el dato (pagos de antes de la migración) no se marca nada.
  assert.equal(lotes.pagos.find((p) => p.fecha === "2026-10-05")!.registradoTarde, false);
});

test("avisa los pagos de ventas retiradas que solo aparecen en el CRM, sin sumarlos", () => {
  assert.deepEqual(inf.detalle.pagosSinSmarthome.map((p) => [p.proyecto, p.cliente, p.fecha, p.monto]), [
    ["lotes_manantial", "Rita Mora Peña", "2026-10-18", 700_000],
  ]);
  assert.equal(inf.cifras.find((c) => c.proyecto === "lotes_manantial")!.recaudo_pagado, 5_900_000); // no cambia el recaudo
});

test("una venta de contado de Aqua va aparte: no suma en recaudo, separaciones ni programado", () => {
  // K paga el apartamento completo en dos cuotas, sin crédito (como torre 1 apto 302). Las otras no son de contado:
  // I aún no tiene cargado el crédito (su plan no llega al valor de la venta), H tiene crédito y J es de Lotes.
  const r = generarInformeSmarthome("2026-10-01", [
    cuota("k0", "K", AQ, "2026-10-05", 64_000_000), cuota("k1", "K", AQ, "2026-10-20", 64_000_000), cuota("k2", "K", AQ, "2026-11-20", 2_000_000),
    cuota("i0", "I", AQ, "2026-09-01", 1_000_000), cuota("i1", "I", AQ, "2026-10-15", 3_000_000),
    cuota("h0", "H", AQ, "2026-09-01", 1_000_000), cuota("h1", "H", AQ, "2026-10-15", 129_000_000), cuota("h5", "H", AQ, "2027-01-01", 5_000_000, 5),
    cuota("j0", "J", L, "2026-09-01", 1_000_000), cuota("j1", "J", L, "2026-10-15", 59_000_000),
  ], [
    pago("k0", "K", "2026-10-06", 64_000_000, 1), pago("k1", "K", "2026-10-21", 60_000_000, 2),
    pago("i0", "I", "2026-09-01", 1_000_000, 3), pago("i1", "I", "2026-10-15", 3_000_000, 4),
    pago("h0", "H", "2026-09-01", 1_000_000, 5), pago("h1", "H", "2026-10-15", 129_000_000, 6),
    pago("j0", "J", "2026-09-01", 1_000_000, 7), pago("j1", "J", "2026-10-15", 59_000_000, 8),
  ], [
    { prospect_id: "K", cliente: "Kate Contado", module: "TORRE 1 APTO 302", total_valor: 130_000_000 },
    { prospect_id: "I", cliente: "Iris Nueva", module: "TORRE 1 APTO 303", total_valor: 130_000_000 },
    { prospect_id: "H", cliente: "Hugo Crédito", module: "TORRE 1 APTO 304", total_valor: 130_000_000 },
    { prospect_id: "J", cliente: "Jairo Lote", module: "MANZANA 1 LOTE 1", total_valor: 60_000_000 },
  ], null);
  const [aqua, lotes] = ["aqua", "lotes_manantial"].map((p) => r.cifras.find((c) => c.proyecto === p)!);
  assert.deepEqual([aqua.recaudo_pagado, aqua.recaudo_programado], [132_000_000, 132_000_000]); // solo I y H
  assert.deepEqual([lotes.recaudo_pagado, lotes.recaudo_programado], [59_000_000, 59_000_000]);
  assert.deepEqual(r.separaciones, []);
  // Lo que le falta por pagar a K sí es deuda: 4M vencidos y 2M por vencer.
  assert.deepEqual([aqua.mora, aqua.cartera_total], [4_000_000, 6_000_000]);
  // Los pagos siguen a la vista, con su propia clase.
  const d = r.detalle.proyectos.find((p) => p.proyecto === "aqua")!;
  assert.deepEqual([d.contado, d.ventasContado], [124_000_000, 1]);
  assert.deepEqual(d.pagos.filter((p) => p.clase === "contado").map((p) => p.monto), [64_000_000, 60_000_000]);
  assert.deepEqual(r.detalle.proyectos.find((p) => p.proyecto === "lotes_manantial")!.ventasContado, 0);
});

test("las siete ventas de Aqua por desistir van aparte, sus pagos sí son recaudo y una venta nueva en esas torres cuenta normal", () => {
  // X y Z están en la lista; D también, pero ya desistió. Y (torre 2) y M (lotes) siguen igual, y N compró
  // después el mismo apartamento de X: es otra venta, así que cuenta.
  const X = "65879441-aa92-43a0-b57e-210e30d5a7e3", Z = "2a6ec604-1bce-4e48-bee9-8bc4a44534ae", D = "d8bab2c5-4442-4d43-b243-a74e448ac54f";
  const r = generarInformeSmarthome("2026-10-01", [
    cuota("x0", X, AQ, "2026-08-01", 1_000_000), cuota("x1", X, AQ, "2026-09-15", 4_000_000), cuota("x2", X, AQ, "2026-10-15", 3_000_000),
    cuota("x3", X, AQ, "2026-12-15", 2_000_000), cuota("xs", X, AQ, "2026-10-01", 11_000_000, 2), cuota("x5", X, AQ, "2026-10-01", 100_000_000, 5),
    cuota("z0", Z, AQ, "2026-08-01", 1_000_000), cuota("z5", Z, AQ, "2027-01-01", 90_000_000, 5),
    cuota("y0", "Y", AQ, "2026-08-01", 1_000_000), cuota("y1", "Y", AQ, "2026-10-15", 5_000_000), cuota("ys", "Y", AQ, "2026-10-01", 7_000_000, 2), cuota("y5", "Y", AQ, "2027-01-01", 80_000_000, 5),
    cuota("n0", "N", AQ, "2026-09-01", 1_000_000), cuota("n1", "N", AQ, "2026-10-15", 2_000_000), cuota("n5", "N", AQ, "2027-01-01", 100_000_000, 5),
    cuota("m0", "M", L, "2026-08-01", 1_000_000), cuota("m1", "M", L, "2026-10-15", 6_000_000),
    cuota("d0", D, AQ, "2026-08-01", 1_000_000, 0, "venta_retirada"), cuota("d1", D, AQ, "2026-10-01", 9_000_000, 0, "venta_retirada"),
  ], [
    pago("x0", X, "2026-08-01", 1_000_000, 1), pago("x1", X, "2026-10-20", 1_500_000, 2),
    pago("z0", Z, "2026-08-01", 1_000_000, 3), pago("y0", "Y", "2026-08-01", 1_000_000, 4), pago("m0", "M", "2026-08-01", 1_000_000, 5), pago("n0", "N", "2026-09-01", 1_000_000, 6),
  ], [
    { prospect_id: X, cliente: "Ximena Torre Tres", module: "TORRE 3 APTO 112", total_valor: 121_000_000 },
    { prospect_id: Z, cliente: "Zoe Torre Doce", module: "TORRE 4 APTO 316", total_valor: 91_000_000 },
    { prospect_id: "Y", cliente: "Yesid Torre Dos", module: "TORRE 2 APTO 312", total_valor: 93_000_000 },
    { prospect_id: "N", cliente: "Nora Nueva", module: "TORRE 3 APTO 112", total_valor: 103_000_000 },
    { prospect_id: "M", cliente: "Mía Lote", module: "MANZANA 3 LOTE 3", total_valor: 7_000_000 },
    { prospect_id: D, cliente: "Dora Desistida", module: "TORRE 4 APTO 313", total_valor: 120_000_000, vigente: false },
  ], null);
  const [aqua, lotes] = ["aqua", "lotes_manantial"].map((p) => r.cifras.find((c) => c.proyecto === p)!);
  assert.deepEqual([aqua.recaudo_pagado, aqua.recaudo_programado, aqua.mora, aqua.cartera_total], [1_500_000, 7_000_000, 7_000_000, 7_000_000]); // el pago de X entra; lo demás es de Y y N
  assert.deepEqual([lotes.recaudo_programado, lotes.mora, lotes.cartera_total], [6_000_000, 6_000_000, 6_000_000]);
  assert.deepEqual(r.mora_destacada.map((m) => m.prospect_id), ["M", "Y", "N"]);
  assert.deepEqual(r.detalle.porRevisar, []);
  const [dA, dL] = ["aqua", "lotes_manantial"].map((p) => r.detalle.proyectos.find((x) => x.proyecto === p)!);
  // Lo de X y Z se informa aparte: vencido 4M + 3M − 1,5M, más 2M por vencer; con su subsidio y su crédito.
  assert.deepEqual(dA.porDesistir, { ventas: 2, mora: 5_500_000, saldo: 7_500_000, subsidio: 11_000_000, credito: 190_000_000 });
  assert.deepEqual([dA.ventasEnMora, dA.moraAnterior, dA.subsidioPendiente, dA.ventasConSubsidio, dA.creditoSaldo, dA.creditoMora], [2, 0, 7_000_000, 1, 180_000_000, 0]);
  assert.deepEqual(dA.pagos.map((p) => [p.prospect_id, p.clase]), [[X, "mora_recuperada"]]);
  assert.equal(dL.porDesistir.ventas, 0);
  assert.equal(VENTAS_POR_DESISTIR.size, 7);
});

test("un desistimiento posterior al cierre no cambia el mes: la venta existía y debía", () => {
  // La sincronización (3 a. m. en Colombia) detecta por la mañana lo que desistió el día anterior.
  const generar = (periodo: string, retirado_at: string | null) => generarInformeSmarthome(periodo, [
    cuota("s0", "S", L, "2026-10-01", 2_000_000, 0, "venta_retirada"), cuota("s1", "S", L, "2026-12-15", 5_000_000, 0, "venta_retirada"),
    cuota("s2", "S", L, "2027-02-15", 8_000_000, 0, "venta_retirada"), cuota("s5", "S", L, "2027-06-01", 30_000_000, 5, "venta_retirada"),
    cuota("sv", "S", L, "2026-12-15", 5_000_000, 0, "retirado_del_plan"), // versión vieja del plan: nunca cuenta
  ], [pago("s0", "S", "2026-10-01", 2_000_000, 1, "venta_retirada")],
  [{ prospect_id: "S", cliente: "Sara Desiste", module: "MANZANA 4 LOTE 24", project_name: L, vigente: false, retirado_at }], null);
  const lotes = (r: ReturnType<typeof generar>) => { const c = r.cifras.find((x) => x.proyecto === "lotes_manantial")!; return [c.recaudo_programado, c.mora, c.cartera_total]; };

  const despues = generar("2026-12-01", "2027-01-02T08:21:00Z"); // desistió el 1 de enero
  assert.deepEqual(lotes(despues), [5_000_000, 5_000_000, 13_000_000]);
  assert.deepEqual(despues.mora_destacada.map((m) => m.prospect_id), ["S"]);
  assert.equal(despues.detalle.proyectos.find((p) => p.proyecto === "lotes_manantial")!.creditoSaldo, 30_000_000);

  assert.deepEqual(lotes(generar("2026-12-01", "2027-01-01T08:21:00Z")), [0, 0, 0]); // desistió el 31: ya no era deuda al cierre
  assert.deepEqual(lotes(generar("2027-01-01", "2027-01-02T08:21:00Z")), [0, 0, 0]); // el mes en que desistió
  // Las retiradas el 22-dic-2026 son de antes, sin fecha conocida: no se reviven.
  assert.deepEqual(lotes(generar("2026-11-01", "2026-12-22T08:21:33Z")), [0, 0, 0]);
  assert.deepEqual(lotes(generar("2026-11-01", "2026-12-23T08:21:40Z")), [0, 0, 13_000_000]);
  assert.deepEqual(lotes(generar("2026-12-01", null)), [0, 0, 0]);
});

test("la fecha del desistimiento sale del cambio de ciclo en el CRM, no del cambio de apartamento", () => {
  const ciclo = (prospect_id: string, fecha: string | null, de: string, a: string) =>
    ({ prospect_id, fecha, contenido: `Se ha actualizado el detalle de la oportunidad del cliente: Se ha cambiado el ciclo de venta de '${de}' a '${a}'. Se ha cambiado la probabilidad.` });
  const COMPRA = "Ciclo de Compra: Compra", DESISTIDO = " Ciclo Desistido: Cartera", CANCELADO = "Ciclo Cancelado: No interesado";
  const r = fechasDesistimiento([
    ciclo("A", "2026-12-31T23:30:00+00:00", COMPRA, DESISTIDO), // hora de Colombia, aunque diga UTC: sigue siendo el 31
    { prospect_id: "B", fecha: "2026-03-12T09:04:00+00:00", contenido: "Se ha cambiado el estado del inmueble MANZANA 2 LOTE 14 a disponible." }, // cambió de lote
    // Desistió, se reactivó y volvió a desistir (llegan en desorden): vale la última vez.
    ciclo("C", "2026-12-05T15:46:00+00:00", COMPRA, DESISTIDO), ciclo("C", "2026-11-17T14:56:00+00:00", COMPRA, DESISTIDO), ciclo("C", "2026-11-17T15:44:00+00:00", DESISTIDO, COMPRA),
    ciclo("D", "2026-11-17T14:56:00+00:00", COMPRA, DESISTIDO), ciclo("D", "2026-11-18T15:44:00+00:00", DESISTIDO, COMPRA), // reactivada
    // Cambiar el motivo o pasar a cancelado no mueve la fecha.
    ciclo("E", "2026-11-20T10:00:00+00:00", COMPRA, DESISTIDO), ciclo("E", "2026-12-02T10:00:00+00:00", DESISTIDO, " Ciclo Desistido: Negociación Frustrada"), ciclo("E", "2026-12-03T10:00:00+00:00", DESISTIDO, CANCELADO),
    ciclo("F", null, COMPRA, DESISTIDO),
  ]);
  assert.deepEqual(Object.fromEntries(r), { A: "2026-12-31", C: "2026-12-05", E: "2026-11-20" });
});

test("manda la fecha real del CRM aunque la sincronización detecte tarde el desistimiento", () => {
  const cartera = (periodo: string, desistio_el: string | null, retirado_at: string) => generarInformeSmarthome(periodo, [
    cuota("s0", "S", L, "2026-08-01", 2_000_000, 0, "venta_retirada"), cuota("s1", "S", L, "2026-12-15", 5_000_000, 0, "venta_retirada"),
  ], [pago("s0", "S", "2026-08-01", 2_000_000, 1, "venta_retirada")],
  [{ prospect_id: "S", cliente: "Sara Desiste", module: "MANZANA 4 LOTE 24", project_name: L, vigente: false, retirado_at, desistio_el }], null)
    .cifras.find((x) => x.proyecto === "lotes_manantial")!.cartera_total;
  assert.equal(cartera("2026-12-01", "2026-12-31", "2027-01-03T08:21:00Z"), 0); // la sincronización falló el 1 y el 2 de enero
  assert.equal(cartera("2026-12-01", "2027-01-01", "2027-01-01T18:00:00Z"), 5_000_000); // detectada el mismo día
  // Las marcadas el 22-dic-2026 también tienen fecha en el CRM.
  assert.equal(cartera("2026-09-01", "2026-10-22", "2026-12-22T08:21:33Z"), 5_000_000);
  assert.equal(cartera("2026-11-01", "2026-10-22", "2026-12-22T08:21:33Z"), 0);
  assert.equal(cartera("2026-12-01", null, "2027-01-02T08:21:00Z"), 5_000_000); // sin fecha en el CRM: la de detección
});

test("un informe se actualiza hasta el último día del mes siguiente y ahí se cierra solo", () => {
  assert.equal(ultimoDiaAbierto("2026-11-01"), "2026-12-31");
  assert.equal(ultimoDiaAbierto("2027-01-01"), "2027-02-28");
  const nov = { origen: "smarthome" as const, estado: "enviado" as const, periodo: "2026-11-01" };
  assert.equal(informeCerrado(nov, "2026-12-31"), false);
  assert.equal(informeCerrado(nov, "2027-01-01"), true); // ese día se genera el de diciembre
  assert.equal(informeCerrado({ ...nov, estado: "aprobado" }, "2026-12-23"), true); // aprobado cuando había revisión
  assert.equal(informeCerrado({ ...nov, origen: "manual" }, "2026-12-23"), true);
});
