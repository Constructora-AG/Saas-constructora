import assert from "node:assert/strict";
import { mock, test } from "node:test";

import { NextRequest, NextResponse } from "next/server";

type Fila = Record<string, unknown>;
const ID = "11111111-1111-4111-8111-111111111111";

/** El informe guardado y lo que ocurre mientras la ruta lee SmartHome. */
let fila: Fila;
/** Lo insertado y las demás filas de cartera_informes. */
let nuevo: Fila | null = null;
let otras: Fila[] = [];
/** Última sincronización de SmartHome. */
let sincronizado: string | null = null;
let mientrasLee: (() => void) | null = null;
/** Quién hace la petición. */
const OPERACION = { rol: "operacion", modulos: [] }, SUBGERENCIA = { rol: "finanzas", modulos: ["cartera", "cartera_revision"] };
const SUPERADMIN = { rol: "superadmin", modulos: [] }, SOLO_CARTERA = { rol: "finanzas", modulos: ["cartera"] };
let quien: Fila = OPERACION;
/** Lo que ocurre justo después de leer el informe. */
let trasLeer: (() => void) | null = null;

/** Base simulada: `fila` y `otras` en cartera_informes; las tablas de SmartHome, vacías. */
function consulta(tabla: string) {
  const filtros: ((f: Fila) => boolean)[] = [];
  let patch: Fila | null = null;
  let ultima = false;
  const resolver = () => {
    if (tabla !== "cartera_informes") {
      mientrasLee?.();
      mientrasLee = null;
      return tabla === "sh_cuotas" && ultima && sincronizado ? [{ synced_at: sincronizado }] : [];
    }
    if (!filtros.every((f) => f(fila))) return patch ? [] : otras.filter((o) => filtros.every((f) => f(o)));
    if (patch) fila = { ...fila, ...patch, updated_at: `${String(fila.updated_at)}+` }; // como el trigger: cambia siempre
    const copia = structuredClone(fila);
    if (!patch) { trasLeer?.(); trasLeer = null; }
    return [copia];
  };
  const q = {
    select: () => q, order: () => q, limit: () => { ultima = true; return q; }, gt: () => q,
    range: () => q,
    eq: (k: string, v: unknown) => { filtros.push((f) => f[k] === v); return q; },
    in: (k: string, v: unknown[]) => { filtros.push((f) => v.includes(f[k])); return q; },
    update: (p: Fila) => { patch = p; return q; },
    insert: (f: Fila) => ({ select: () => ({ single: async () => { nuevo = f; return { data: f, error: null }; } }) }),
    maybeSingle: async () => ({ data: resolver()[0] ?? null, error: null }),
    then: (ok: (r: { data: Fila[]; error: null }) => unknown) => Promise.resolve({ data: resolver(), error: null }).then(ok),
  };
  return q;
}

mock.module("@/lib/supabase/server", { namedExports: { supabaseAdmin: () => ({ from: consulta }) } });
mock.module("@/lib/auth/servidor", {
  namedExports: {
    exigirModulo: async () => ({ id: "u-1", email: "ana@example.com", nombre: "Ana", ...quien }),
    esRespuestaAutorizacion: (v: unknown): v is NextResponse => v instanceof NextResponse,
  },
});

const cascada = (recaudo_pagado: number) => ({ proyecto: "cascada_real_e1", recaudo_pagado, recaudo_programado: 450_000, mora: 0, cartera_total: 7_000_000 });
const informe = (extra: Fila = {}): Fila => ({
  id: ID, periodo: "2026-11-01", estado: "borrador", origen: "smarthome", cifras: [], separaciones: [], mora_destacada: [],
  analisis: "ok", historial: [], updated_at: "v1", ...extra,
});
const pedir = (url: string, method: string, body: unknown) => new NextRequest(`https://app.test${url}`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const patch = async (body: Fila) => (await import("@/app/api/cartera/informes/route")).PATCH(pedir("/api/cartera/informes", "PATCH", { id: ID, ...body }));

// Con fecha fija: qué mes toca generar depende del día.
mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-23T15:00:00Z") });

test("actualizar con SmartHome no pisa lo que alguien guardó mientras tanto", async () => {
  const { POST } = await import("@/app/api/cartera/informes/generar/route");
  fila = informe();
  mientrasLee = () => { fila = { ...fila, cifras: [cascada(450_000)], updated_at: "v2" }; };
  const res = await POST(pedir("/api/cartera/informes/generar", "POST", { id: ID, accion: "actualizar" }));
  assert.equal(res.status, 409);
  assert.deepEqual(fila.cifras, [cascada(450_000)]);

  // Sin nadie en medio, sí se actualiza y conserva Cascada Real.
  const ok = await POST(pedir("/api/cartera/informes/generar", "POST", { id: ID, accion: "actualizar" }));
  assert.equal(ok.status, 200);
  assert.deepEqual((fila.cifras as Fila[]).map((c) => c.proyecto), ["aqua", "lotes_manantial", "cascada_real_e1"]);
});

const actualizar = async () => (await import("@/app/api/cartera/informes/generar/route")).POST(pedir("/api/cartera/informes/generar", "POST", { id: ID, accion: "actualizar" }));
const cron = async () => {
  process.env.CRON_SECRET = "secreto-de-prueba";
  return (await import("@/app/api/cartera/informes/generar/route")).GET(new NextRequest("https://app.test/api/cartera/informes/generar", { headers: { authorization: "Bearer secreto-de-prueba" } }));
};
const completo = [
  { proyecto: "aqua", recaudo_pagado: 0, recaudo_programado: 0, mora: 0, cartera_total: 0 },
  { proyecto: "lotes_manantial", recaudo_pagado: 0, recaudo_programado: 0, mora: 0, cartera_total: 0 }, cascada(450_000),
];

test("la tarea genera el informe en preparación, con la cuota de Cascada Real, y actualiza los que siguen sin aprobar", async () => {
  mock.timers.setTime(Date.parse("2027-01-01T11:30:00Z"));
  sincronizado = "2027-01-01T09:05:00Z";
  nuevo = null;
  fila = informe({ cifras: [cascada(450_000)] }); // noviembre: Operación aún no lo aprueba
  const res = await cron();
  assert.equal(res.status, 200);
  assert.equal((await res.json() as Fila).generacion, "generado");
  const dic = nuevo as unknown as { periodo: string; cifras: Fila[]; estado?: string };
  assert.equal(dic.periodo, "2026-12-01");
  assert.equal(dic.estado, undefined); // la base lo pone en «borrador»
  assert.deepEqual(dic.cifras.map((c) => c.proyecto), ["aqua", "lotes_manantial", "cascada_real_e1"]);
  assert.deepEqual(dic.cifras[2], { ...cascada(450_000), cartera_total: 6_550_000 });
  assert.notEqual(fila.updated_at, "v1");
  mock.timers.setTime(Date.parse("2026-12-23T15:00:00Z"));
});

test("al aprobarlo Operación las cifras quedan fijas; si Subgerencia lo devuelve, vuelven a actualizarse", async () => {
  for (const estado of ["enviado", "aprobado"]) {
    fila = informe({ estado });
    assert.equal((await cron()).status, 200);
    assert.equal((await actualizar()).status, 409);
    assert.equal((await patch({ analisis: "otro" })).status, 409);
    assert.equal(fila.updated_at, "v1", estado);
  }
  fila = informe({ estado: "observado" });
  assert.equal((await cron()).status, 200);
  assert.notEqual(fila.updated_at, "v1");
  // Los digitados a mano nunca cambian.
  fila = informe({ periodo: "2026-10-01", origen: "manual" });
  assert.equal((await patch({ analisis: "otro" })).status, 409);
  assert.equal((await actualizar()).status, 409);
});

test("flujo completo: Operación envía, Subgerencia devuelve, Operación corrige y Subgerencia aprueba", async () => {
  fila = informe({ cifras: completo });
  assert.equal((await patch({ accion: "enviar", visto: "v1", cifras: [cascada(900_000)] })).status, 200);
  assert.equal(fila.estado, "enviado");
  assert.ok(fila.enviado_at);
  assert.equal((fila.cifras as Fila[]).find((c) => c.proyecto === "cascada_real_e1")!.recaudo_pagado, 900_000); // guarda y envía a la vez

  quien = SUBGERENCIA;
  assert.equal((await patch({ accion: "devolver", nota: "  " })).status, 400);
  assert.equal((await patch({ accion: "devolver", nota: "Revisar Cascada" })).status, 200);
  assert.deepEqual([fila.estado, fila.observaciones], ["observado", "Revisar Cascada"]);
  assert.equal((await patch({ accion: "aprobar", visto: fila.updated_at })).status, 409); // Operación aún no lo reenvía

  quien = OPERACION;
  assert.equal((await patch({ accion: "enviar", visto: fila.updated_at })).status, 200);
  assert.equal(fila.observaciones, null);
  quien = SUPERADMIN;
  assert.equal((await patch({ accion: "aprobar", visto: fila.updated_at })).status, 200);
  assert.deepEqual([fila.estado, fila.revisado_por], ["aprobado", "Ana"]);
  assert.deepEqual((fila.historial as Fila[]).map((h) => h.accion), ["enviado", "devuelto", "enviado", "aprobado"]);
  assert.equal((await patch({ accion: "devolver", nota: "tarde" })).status, 409);
  quien = OPERACION;
});

test("cada acción es solo de quien le toca", async () => {
  const { POST } = await import("@/app/api/cartera/informes/generar/route");
  for (const u of [SUPERADMIN, SUBGERENCIA, SOLO_CARTERA]) {
    quien = u;
    fila = informe({ cifras: completo });
    assert.equal((await patch({ analisis: "x" })).status, 403);
    assert.equal((await patch({ accion: "enviar", visto: "v1" })).status, 403);
    assert.equal((await actualizar()).status, 403);
    assert.equal((await POST(pedir("/api/cartera/informes/generar", "POST", { periodo: "2026-11" }))).status, 403);
    assert.equal(fila.updated_at, "v1");
  }
  for (const u of [OPERACION, SOLO_CARTERA]) {
    quien = u;
    fila = informe({ estado: "enviado" });
    assert.equal((await patch({ accion: "aprobar", visto: "v1" })).status, 403);
    assert.equal((await patch({ accion: "devolver", nota: "x" })).status, 403);
    assert.equal(fila.updated_at, "v1");
  }
  quien = OPERACION;
  assert.equal((await patch({ accion: "borrar" })).status, 400);
});

test("no se aprueba un informe incompleto ni uno que cambió desde que se abrió", async () => {
  fila = informe({ cifras: completo.slice(0, 2) });
  const res = await patch({ accion: "enviar", visto: "v1" });
  assert.equal(res.status, 400);
  assert.deepEqual((await res.json() as Fila).faltan, ["Cifras de Cascada Real Etapa 1"]);
  fila = informe({ cifras: completo, updated_at: "v2" });
  assert.equal((await patch({ accion: "enviar", visto: "v1" })).status, 409);
  assert.equal((await patch({ accion: "enviar" })).status, 409);
  quien = SUBGERENCIA;
  fila = informe({ estado: "enviado", updated_at: "v2" });
  assert.equal((await patch({ accion: "aprobar", visto: "v1" })).status, 409);
  assert.equal(fila.updated_at, "v2");
  quien = OPERACION;
});

test("el contador cuenta solo lo que le toca a quien consulta", async () => {
  const { GET } = await import("@/app/api/cartera/informes/route");
  const contar = async (u: Fila, estado: string) => {
    quien = u; fila = informe({ estado });
    return (await GET(new NextRequest("https://app.test/api/cartera/informes?pendientes=1"))).json();
  };
  assert.deepEqual(await contar(OPERACION, "borrador"), { porRevisar: 0, porEnviar: 1 });
  assert.deepEqual(await contar(OPERACION, "enviado"), { porRevisar: 0, porEnviar: 0 });
  assert.deepEqual(await contar(SUBGERENCIA, "enviado"), { porRevisar: 1, porEnviar: 0 });
  assert.deepEqual(await contar(SUPERADMIN, "borrador"), { porRevisar: 0, porEnviar: 0 });
  assert.deepEqual(await contar(SOLO_CARTERA, "enviado"), { porRevisar: 0, porEnviar: 0 });
  quien = OPERACION;
});

test("guardar no pisa una actualización que ocurrió al mismo tiempo", async () => {
  fila = informe();
  trasLeer = () => { fila = { ...fila, analisis: "de otra persona", updated_at: "v2" }; };
  assert.equal((await patch({ analisis: "mío" })).status, 409);
  assert.equal(fila.analisis, "de otra persona");
  assert.equal((await patch({ analisis: "mío" })).status, 200);
  assert.equal(fila.analisis, "mío");
});
