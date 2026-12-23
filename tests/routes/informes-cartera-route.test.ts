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
    exigirModulo: async () => ({ id: "u-1", email: "ana@example.com", nombre: "Ana", rol: "superadmin", modulos: ["cartera", "cartera_revision"] }),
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

// Con fecha fija: qué informe sigue abierto depende del día.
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

test("el informe se genera completo, con la cuota de Cascada Real, y no espera revisión", async () => {
  const { GET } = await import("@/app/api/cartera/informes/generar/route");
  process.env.CRON_SECRET = "secreto-de-prueba";
  const cron = () => GET(new NextRequest("https://app.test/api/cartera/informes/generar", { headers: { authorization: "Bearer secreto-de-prueba" } }));
  mock.timers.setTime(Date.parse("2027-01-01T11:30:00Z"));
  sincronizado = "2027-01-01T09:05:00Z";
  nuevo = null;
  fila = informe({ estado: "enviado", cifras: [cascada(450_000)] }); // noviembre
  const res = await cron();
  assert.equal(res.status, 200);
  assert.equal((await res.json() as Fila).generacion, "generado");
  const dic = nuevo as unknown as { periodo: string; cifras: Fila[]; estado?: string };
  assert.equal(dic.periodo, "2026-12-01");
  assert.deepEqual(dic.cifras.map((c) => c.proyecto), ["aqua", "lotes_manantial", "cascada_real_e1"]);
  assert.deepEqual(dic.cifras[2], { ...cascada(450_000), cartera_total: 6_550_000 });
  assert.equal(fila.updated_at, "v1"); // noviembre quedó cerrado: la tarea ya no lo toca
  mock.timers.setTime(Date.parse("2026-12-23T15:00:00Z"));
});

test("un informe cerrado no se edita ni se actualiza, y las acciones de revisión ya no existen", async () => {
  const { POST } = await import("@/app/api/cartera/informes/generar/route");
  const actualizar = () => POST(pedir("/api/cartera/informes/generar", "POST", { id: ID, accion: "actualizar" }));
  for (const cerrado of [informe({ periodo: "2026-10-01", origen: "manual", estado: "aprobado" }), informe({ estado: "aprobado" })]) {
    fila = cerrado;
    assert.equal((await patch({ analisis: "otro" })).status, 409);
    assert.equal((await actualizar()).status, 409);
    assert.equal(fila.updated_at, "v1");
  }
  // Uno que estaba «por revisar» se edita sin esperar a nadie.
  fila = informe({ estado: "enviado" });
  for (const accion of ["enviar", "aprobar", "devolver", "reabrir"]) assert.equal((await patch({ accion })).status, 409);
  assert.equal(fila.updated_at, "v1");
  assert.equal((await patch({ cifras: [cascada(1_200_000)] })).status, 200);
  assert.equal((fila.cifras as Fila[])[0].recaudo_pagado, 1_200_000);
});

test("guardar no pisa una actualización que ocurrió al mismo tiempo", async () => {
  fila = informe();
  trasLeer = () => { fila = { ...fila, analisis: "de otra persona", updated_at: "v2" }; };
  assert.equal((await patch({ analisis: "mío" })).status, 409);
  assert.equal(fila.analisis, "de otra persona");
  assert.equal((await patch({ analisis: "mío" })).status, 200);
  assert.equal(fila.analisis, "mío");
});
