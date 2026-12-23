import assert from "node:assert/strict";
import test from "node:test";

import {
  calcularResumen,
  carteraAtipica,
  cascadaDelMes,
  aplicarSmarthome,
  conservarSmarthome,
  proyectosDe,
  formatoVariacion,
  informeAnterior,
  construirCuadroAnual,
  variacionAtipica,
  buscarInformes,
  enPreparacion,
  faltantesDelInforme,
  pendientesDeUsuario,
  limpiarCifras,
  limpiarMoraDestacada,
  limpiarSeparaciones,
  nombrePeriodo,
  periodoDesdeMes,
  type CifraProyecto,
  type SeparacionInforme,
} from "@/lib/cartera/informes";
import { preparaInformes, revisaInformes, moduloDeRuta, puedeVer, rutaInicial } from "@/lib/auth/modulos";

// Cifras del «Informe de Gestión de Cartera — Octubre 2026».
const OCTUBRE: CifraProyecto[] = [
  { proyecto: "cascada_real_e1", recaudo_pagado: 450_000, recaudo_programado: 450_000, mora: 0, cartera_total: 7_534_090 },
  { proyecto: "aqua_e1", recaudo_pagado: 0, recaudo_programado: 2_977_550, mora: 2_977_550, cartera_total: 2_977_550 },
  { proyecto: "aqua_e2", recaudo_pagado: 0, recaudo_programado: 0, mora: 0, cartera_total: 0 },
  { proyecto: "lotes_manantial", recaudo_pagado: 75_574_450, recaudo_programado: 49_342_621, mora: 3_100_000, cartera_total: 610_144_536 },
];
const SEPARACIONES: SeparacionInforme[] = [
  { proyecto: "lotes_manantial", cliente: "Cliente A", lote: "6", manzana: "3", valor: 500_000 },
  { proyecto: "lotes_manantial", cliente: "Cliente B", lote: "14", manzana: "4", valor: 2_000_000 },
  { proyecto: "lotes_manantial", cliente: "Cliente C", lote: "19", manzana: "4", valor: 1_400_000 },
];

test("el resumen reproduce los totales del informe de octubre", () => {
  const r = calcularResumen(OCTUBRE, SEPARACIONES);
  const lotes = r.proyectos.find((p) => p.proyecto === "lotes_manantial")!;
  assert.equal(lotes.separaciones, 3_900_000);
  assert.equal(lotes.real, 71_674_450);
  assert.equal(lotes.cumplimiento!.toFixed(4), "1.4526");
  assert.equal(r.subtotal.real, 72_124_450);
  assert.equal(r.subtotal.programado, 52_770_171);
  assert.equal(r.subtotal.mora, 6_077_550);
  assert.equal(r.subtotal.carteraTotal, 620_656_176);
  assert.equal(r.subtotal.cumplimiento!.toFixed(4), "1.3668");
  assert.equal(r.subtotal.indicadorCartera!.toFixed(4), "0.0098");
});

test("sin base no hay división por cero (#DIV/0!)", () => {
  const r = calcularResumen(OCTUBRE, []);
  const aqua2 = r.proyectos.find((p) => p.proyecto === "aqua_e2")!;
  assert.equal(aqua2.cumplimiento, null);
  assert.equal(aqua2.indicadorCartera, null);
  assert.equal(calcularResumen([], []).subtotal.cumplimiento, null);
});

test("un informe completo tiene todos sus proyectos; el análisis es opcional", () => {
  assert.deepEqual(faltantesDelInforme({ cifras: OCTUBRE, separaciones: SEPARACIONES }), []);
  const f = faltantesDelInforme({ cifras: OCTUBRE.slice(0, 2), separaciones: [] });
  assert.ok(f.includes("Cifras de Aqua Etapa 2"));
  assert.ok(f.includes("Cifras de Lotes Reserva del Manantial"));
  assert.ok(!f.includes("Análisis del mes")); // el análisis es opcional (puede ir en la presentación adjunta)
  const negativo = faltantesDelInforme({
    cifras: OCTUBRE,
    separaciones: [{ ...SEPARACIONES[0], proyecto: "cascada_real_e1", valor: 1_000_000 }],
  });
  assert.equal(negativo.length, 1);
});

test("la validación rechaza proyectos inventados, repetidos y valores negativos", () => {
  assert.equal(limpiarCifras(OCTUBRE).length, 4);
  assert.throws(() => limpiarCifras([{ ...OCTUBRE[0], proyecto: "otro" }]), /proyecto inválido/);
  assert.throws(() => limpiarCifras([OCTUBRE[0], OCTUBRE[0]]), /repetido/);
  assert.throws(() => limpiarCifras([{ ...OCTUBRE[0], mora: -1 }]), /valor inválido/);
  assert.throws(() => limpiarCifras("x"), /lista/);
  assert.throws(() => limpiarSeparaciones([{ proyecto: "aqua_e1", cliente: "", valor: 1 }]), /falta el cliente/);
  assert.deepEqual(
    limpiarMoraDestacada([{ proyecto: "lotes_manantial", cliente: " Ana ", prospect_id: "", detalle: "Lote 1", valor: "600000" }]),
    [{ proyecto: "lotes_manantial", cliente: "Ana", prospect_id: null, detalle: "Lote 1", valor: 600_000 }],
  );
});

test("periodo mensual", () => {
  assert.equal(periodoDesdeMes("2026-10"), "2026-10-01");
  assert.equal(periodoDesdeMes("2026-10-01"), "2026-10-01");
  assert.equal(periodoDesdeMes("2026-13"), null);
  assert.equal(periodoDesdeMes("2026-10-15"), null);
  assert.equal(nombrePeriodo("2026-10-01"), "Octubre 2026");
});

test("el permiso para comparar con SmartHome no bloquea la ruta ni cambia la página de inicio", () => {
  assert.equal(moduloDeRuta("/cartera")?.id, "cartera");
  assert.equal(puedeVer({ rol: "operacion", modulos: [] }, "cartera_revision"), false);
  assert.equal(puedeVer({ rol: "operacion", modulos: ["cartera_revision"] }, "cartera_revision"), true);
  assert.equal(puedeVer({ rol: "superadmin", modulos: [] }, "cartera_revision"), true);
  assert.equal(rutaInicial({ rol: "comercial", modulos: ["cartera_revision"] }), "/marketing");
});

test("el cuadro anual reproduce acumulados del Excel y promedia sobre meses con informe", () => {
  // Subtotales reales y programados enero–octubre 2026 del «Cuadro control de recaudo y mora».
  const real = [11_550_055, 20_318_536, 34_690_265, 74_164_254, 84_808_377, 82_608_578, 77_210_754, 77_128_718, 89_292_805, 72_124_450];
  const prog = [14_344_278, 29_301_399, 29_216_830, 67_254_899, 65_601_255, 67_107_296, 74_021_386, 66_549_863, 84_573_118, 52_770_171];
  const informes = real.map((r, k) => ({
    id: String(k),
    periodo: `2026-${String(k + 1).padStart(2, "0")}-01`,
    cifras: [{ proyecto: "lotes_manantial" as const, recaudo_pagado: r, recaudo_programado: prog[k], mora: 0, cartera_total: 1 }],
    separaciones: [],
  }));
  const c = construirCuadroAnual(informes, 2026);
  assert.equal(c.acumuladoReal[9], 623_896_792);
  assert.equal(c.acumuladoProgramado[9], 550_740_495);
  assert.equal(c.acumuladoReal[10], null); // después del último informe no se repite el acumulado
  assert.equal(c.mesesConInforme, 10);
  assert.equal(Math.round(c.promedioReal!), 62_389_679); // no 51.991.399 (÷12)
  assert.equal(c.meses[0].resumen!.subtotal.cumplimiento!.toFixed(4), "0.8052"); // 80,52 % de enero
});

test("variación atípica: la cartera total de Aqua E1 en mayo salta a la vista", () => {
  assert.ok(variacionAtipica(92_795_198, 330_092_363)! > 2.5);
  assert.ok(variacionAtipica(330_092_363, 94_871_310)! < -0.7);
  assert.equal(variacionAtipica(148_222_825, 92_795_198), null); // −37 %: dentro del umbral
  assert.equal(variacionAtipica(0, 5), null);
});

test("la cartera total atípica se detecta, pero no exige explicación", () => {
  const abril = { periodo: "2026-04-01", cifras: [{ proyecto: "aqua_e1" as const, recaudo_pagado: 0, recaudo_programado: 0, mora: 0, cartera_total: 92_795_198 }] };
  const mayo = [
    ...OCTUBRE.filter((c) => c.proyecto !== "aqua_e1"),
    { proyecto: "aqua_e1" as const, recaudo_pagado: 8_270_008, recaudo_programado: 2_903_076, mora: 2_356_926, cartera_total: 330_092_363 },
  ];
  const v = carteraAtipica(mayo, abril);
  assert.equal(v.length, 1);
  assert.equal(formatoVariacion(v[0].variacion), "+256 %");
  // No falta nada, aunque no haya explicación.
  assert.deepEqual(faltantesDelInforme({ cifras: mayo, separaciones: [] }), []);
  // La explicación existente se conserva para mostrarla al ver el informe.
  const conExplicacion = mayo.map((c) => (c.proyecto === "aqua_e1" ? { ...c, justificacion_cartera: "Error de digitación corregido en junio" } : c));
  assert.equal(carteraAtipica(conExplicacion, abril)[0].justificacion, "Error de digitación corregido en junio");
  assert.equal(formatoVariacion(-0.7118), "−71 %");
});

test("el informe anterior es el más reciente antes del periodo, aunque falten meses", () => {
  const xs = [{ periodo: "2026-06-01" }, { periodo: "2026-08-01" }, { periodo: "2026-10-01" }];
  assert.equal(informeAnterior(xs, "2026-10-01")?.periodo, "2026-08-01");
  assert.equal(informeAnterior(xs, "2026-07-01")?.periodo, "2026-06-01");
  assert.equal(informeAnterior(xs, "2026-06-01"), null);
});

test("el adjunto máximo cabe en el límite de 4,5 MB de Vercel con margen para el resto del informe", async () => {
  const { MAX_ADJUNTO_INFORME_BYTES, MAX_DATAURL_INFORME } = await import("../../lib/cartera/informes");
  const base64 = Math.ceil(MAX_ADJUNTO_INFORME_BYTES / 3) * 4;
  assert.ok(MAX_DATAURL_INFORME >= base64, "un archivo del tamaño máximo debe pasar la validación del servidor");
  assert.ok(MAX_DATAURL_INFORME + 200_000 < 4.5 * 1000 * 1000, "el cuerpo completo debe quedar por debajo de 4,5 MB");
});

// ── Informes generados desde SmartHome ──

test("un informe generado no deja cambiar las cifras de SmartHome, solo las de Cascada Real", () => {
  const actual = {
    cifras: [
      { proyecto: "aqua" as const, recaudo_pagado: 1, recaudo_programado: 2, mora: 3, cartera_total: 4 },
      { proyecto: "lotes_manantial" as const, recaudo_pagado: 5, recaudo_programado: 6, mora: 7, cartera_total: 8 },
    ],
    separaciones: [{ proyecto: "lotes_manantial" as const, cliente: "Beto", lote: "14", manzana: "4", valor: 3 }],
    mora_destacada: [],
  };
  const patch = {
    cifras: [
      { proyecto: "lotes_manantial" as const, recaudo_pagado: 0, recaudo_programado: 0, mora: 0, cartera_total: 0 }, // intento de borrar la mora
      { proyecto: "cascada_real_e1" as const, recaudo_pagado: 9, recaudo_programado: 9, mora: 9, cartera_total: 9 },
    ],
    separaciones: [],
  };
  conservarSmarthome(patch, actual);
  assert.deepEqual(patch.cifras.map((c) => [c.proyecto, c.mora]), [["aqua", 3], ["lotes_manantial", 7], ["cascada_real_e1", 9]]);
  assert.deepEqual(patch.separaciones, actual.separaciones); // la separación de SmartHome no se puede quitar
  assert.equal("mora_destacada" in patch, false); // lo que no vino en el body no se toca
});

test("un informe generado lleva Aqua como un solo proyecto y sin Cascada queda incompleto", () => {
  assert.deepEqual(proyectosDe("smarthome").map((p) => p.id), ["cascada_real_e1", "aqua", "lotes_manantial"]);
  assert.deepEqual(proyectosDe("manual").map((p) => p.id), ["cascada_real_e1", "aqua_e1", "aqua_e2", "lotes_manantial"]);
  const generadas = [
    { proyecto: "aqua" as const, recaudo_pagado: 0, recaudo_programado: 0, mora: 0, cartera_total: 0 },
    { proyecto: "lotes_manantial" as const, recaudo_pagado: 0, recaudo_programado: 0, mora: 0, cartera_total: 0 },
  ];
  assert.deepEqual(faltantesDelInforme({ cifras: generadas, separaciones: [], origen: "smarthome" }), ["Cifras de Cascada Real Etapa 1"]);
  assert.equal(calcularResumen(generadas, [], "smarthome").proyectos.length, 3);
});

test("al actualizar desde SmartHome cambian Aqua y Lotes, y lo de Cascada Real se conserva", () => {
  const cascada = { proyecto: "cascada_real_e1" as const, recaudo_pagado: 9, recaudo_programado: 9, mora: 9, cartera_total: 9 };
  const actual = {
    cifras: [{ proyecto: "lotes_manantial" as const, recaudo_pagado: 5, recaudo_programado: 6, mora: 106, cartera_total: 847 }, cascada],
    separaciones: [{ proyecto: "cascada_real_e1" as const, cliente: "Carlos", lote: "", manzana: "", valor: 2 }],
    mora_destacada: [],
  };
  const nuevo = {
    cifras: [{ proyecto: "lotes_manantial" as const, recaudo_pagado: 5, recaudo_programado: 6, mora: 65, cartera_total: 779 }],
    separaciones: [],
    mora_destacada: [{ proyecto: "lotes_manantial" as const, cliente: "Ana", prospect_id: "A", detalle: "", valor: 1 }],
  };
  const r = aplicarSmarthome(actual, nuevo);
  assert.deepEqual(r.cifras.map((c) => [c.proyecto, c.mora]), [["lotes_manantial", 65], ["cascada_real_e1", 9]]);
  assert.deepEqual(r.separaciones, actual.separaciones);
  assert.deepEqual(r.mora_destacada, nuevo.mora_destacada);
  assert.equal(r.cambio, true);
  // Sin cambios en SmartHome no hay nada que registrar, aunque el orden de las filas sea otro.
  assert.equal(aplicarSmarthome(r, { ...nuevo, cifras: [...nuevo.cifras] }).cambio, false);
  assert.equal(aplicarSmarthome({ ...r, cifras: [...r.cifras].reverse() }, nuevo).cambio, false);
});

test("actualizar sin cambios no cuenta como cambio aunque la base devuelva los campos en otro orden", () => {
  const nuevo = {
    cifras: [{ proyecto: "aqua" as const, recaudo_pagado: 1, recaudo_programado: 2, mora: 3, cartera_total: 4 }],
    separaciones: [{ proyecto: "aqua" as const, cliente: "Ana", lote: "1", manzana: "2", valor: 5 }],
    mora_destacada: [{ proyecto: "aqua" as const, cliente: "Ana", prospect_id: "p", detalle: "d", valor: 3 }],
  };
  // jsonb no conserva el orden de las claves.
  const alReves = <T extends object>(xs: T[]) => xs.map((x) => Object.fromEntries(Object.entries(x).reverse()) as T);
  const guardado = { cifras: alReves(nuevo.cifras), separaciones: alReves(nuevo.separaciones), mora_destacada: alReves(nuevo.mora_destacada) };
  assert.equal(aplicarSmarthome(guardado, nuevo).cambio, false);
  assert.equal(aplicarSmarthome({ ...guardado, cifras: [{ ...guardado.cifras[0], mora: 9 }] }, nuevo).cambio, true);
});

test("en el cuadro anual, «Último mes» de mora y cartera suma el subtotal aunque cambien los proyectos", async () => {
  const { bloquesDe } = await import("@/app/cartera/_informes/CuadroAnual");
  const nov: CifraProyecto[] = [
    { proyecto: "aqua", recaudo_pagado: 2, recaudo_programado: 0, mora: 7, cartera_total: 70 },
    { proyecto: "lotes_manantial", recaudo_pagado: 8, recaudo_programado: 6, mora: 5, cartera_total: 50 },
  ];
  const cuadro = construirCuadroAnual([
    { id: "o", periodo: "2026-10-01", cifras: OCTUBRE, separaciones: [] },
    { id: "n", periodo: "2026-11-01", cifras: nov, separaciones: [], origen: "smarthome" },
  ], 2026);
  for (const [titulo, total] of [["Cartera total en mora", 12], ["Cartera total", 120]] as const) {
    const filas = bloquesDe(cuadro).find((b) => b.titulo === titulo)!.filas;
    const proyectos = filas.filter((f) => f.tipo !== "subtotal");
    assert.equal(proyectos.reduce((t, f) => t + (f.final ?? 0), 0), total);
    assert.equal(filas.find((f) => f.tipo === "subtotal")!.final, total);
  }
});

test("Cascada Real se llena con su cuota fija y baja la cartera del mes anterior", () => {
  // Noviembre 2026 a partir de octubre: lo mismo que se digitó a mano.
  assert.deepEqual(cascadaDelMes(OCTUBRE), { proyecto: "cascada_real_e1", recaudo_pagado: 450_000, recaudo_programado: 450_000, mora: 0, cartera_total: 7_084_090 });
  // La última cuota es lo que quede; después, cero.
  const con = (cartera_total: number, mora = 0) => cascadaDelMes([{ ...OCTUBRE[0], cartera_total, mora }])!;
  assert.deepEqual([con(334_090).recaudo_pagado, con(334_090).cartera_total], [334_090, 0]);
  assert.deepEqual([con(0).recaudo_programado, con(0).cartera_total], [0, 0]);
  assert.equal(con(1_000_000, 450_000).mora, 450_000); // una mora anotada sigue hasta que se corrija
  assert.equal(cascadaDelMes(OCTUBRE.slice(1)), null);
});

test("un informe solo cambia mientras Operación lo prepara", () => {
  const editable = (estado: "borrador" | "enviado" | "observado" | "aprobado", origen: "smarthome" | "manual" = "smarthome") => enPreparacion({ estado, origen });
  assert.deepEqual([editable("borrador"), editable("observado"), editable("enviado"), editable("aprobado")], [true, true, false, false]);
  assert.equal(editable("borrador", "manual"), false);
});

test("prepara solo el rol Operación; revisa Subgerencia (permiso) o el super admin", () => {
  const u = (rol: "superadmin" | "operacion" | "comercial" | "finanzas", ...modulos: string[]) => ({ rol, modulos });
  assert.deepEqual([u("operacion"), u("superadmin"), u("finanzas", "cartera", "cartera_revision")].map(preparaInformes), [true, false, false]);
  assert.deepEqual([u("operacion"), u("superadmin"), u("finanzas", "cartera", "cartera_revision"), u("finanzas", "cartera")].map(revisaInformes), [false, true, true, false]);
  assert.equal(preparaInformes(null) || revisaInformes(null), false);
});

test("el contador del menú dice qué le toca a cada quien", () => {
  assert.deepEqual(pendientesDeUsuario({ porEnviar: 0, porRevisar: 0 }), { n: 0, texto: "" });
  assert.deepEqual(pendientesDeUsuario({ porEnviar: 1, porRevisar: 0 }), { n: 1, texto: "1 informe de cartera por aprobar y enviar" });
  assert.deepEqual(pendientesDeUsuario({ porEnviar: 0, porRevisar: 2 }), { n: 2, texto: "2 informes de cartera por revisar" });
});

test("el cuadro anual compara con SmartHome solo hasta octubre de 2026", async () => {
  const { bloqueSmarthome } = await import("@/app/cartera/_informes/CuadroAnual");
  const lotes = (recaudo_pagado: number) => [{ proyecto: "lotes_manantial" as const, recaudo_pagado, recaudo_programado: 0, mora: 0, cartera_total: 0 }];
  const cuadro = construirCuadroAnual([
    { id: "o", periodo: "2026-10-01", cifras: lotes(100), separaciones: [], origen: "manual" },
    { id: "n", periodo: "2026-11-01", cifras: lotes(500), separaciones: [], origen: "smarthome" },
  ], 2026);
  const sh = (periodo: string, recaudoReal: number) => ({ periodo, recaudoReal, separacionesTotal: 10, anticipado: 5, nSeparaciones: 1, informeReal: null, diferencia: null, pista: null });
  const b = bloqueSmarthome(cuadro, [sh("2026-10-01", 130), sh("2026-11-01", 900)]);
  const [informe, real, dif, separaciones] = b.filas;
  assert.deepEqual([informe.valores[9], real.valores[9], dif.valores[9]], [100, 130, 30]);
  for (const f of b.filas) assert.deepEqual(f.valores.slice(10), [null, null], f.etiqueta);
  assert.deepEqual([informe.final, real.final, separaciones.final], [100, 130, 10]); // los totales tampoco suman noviembre
  assert.match(b.nota, /en 0 de 1 meses/);
});

test("el historial se busca por mes, por año o por ambos", () => {
  const xs = ["2027-01-01", "2026-12-01", "2026-01-01"].map((periodo) => ({ periodo }));
  const buscar = (mes: string, anio: string) => buscarInformes(xs, { mes, anio }).map((i) => i.periodo);
  assert.deepEqual(buscar("", ""), ["2027-01-01", "2026-12-01", "2026-01-01"]);
  assert.deepEqual(buscar("01", ""), ["2027-01-01", "2026-01-01"]);
  assert.deepEqual(buscar("", "2026"), ["2026-12-01", "2026-01-01"]);
  assert.deepEqual(buscar("01", "2026"), ["2026-01-01"]);
  assert.deepEqual(buscar("12", "2027"), []);
});
