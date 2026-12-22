import assert from "node:assert/strict";
import { mock, test } from "node:test";

import { NextRequest, NextResponse } from "next/server";

type Fila = Record<string, unknown>;
const ID = "11111111-1111-4111-8111-111111111111";

/** El informe guardado y lo que ocurre mientras la ruta lee SmartHome. */
let fila: Fila;
let mientrasLee: (() => void) | null = null;
/** Lo que ocurre justo después de leer el informe. */
let trasLeer: (() => void) | null = null;

/** Base simulada: una sola fila en cartera_informes; las tablas de SmartHome, vacías. */
function consulta(tabla: string) {
  const filtros: ((f: Fila) => boolean)[] = [];
  let patch: Fila | null = null;
  const resolver = () => {
    if (tabla !== "cartera_informes") {
      mientrasLee?.();
      mientrasLee = null;
      return [];
    }
    if (!filtros.every((f) => f(fila))) return [];
    if (patch) fila = { ...fila, ...patch, updated_at: `${String(fila.updated_at)}+` }; // como el trigger: cambia siempre
    const copia = structuredClone(fila);
    if (!patch) { trasLeer?.(); trasLeer = null; }
    return [copia];
  };
  const q = {
    select: () => q, order: () => q, limit: () => q, gt: () => q,
    range: () => q,
    eq: (k: string, v: unknown) => { filtros.push((f) => f[k] === v); return q; },
    in: (k: string, v: unknown[]) => { filtros.push((f) => v.includes(f[k])); return q; },
    update: (p: Fila) => { patch = p; return q; },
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

test("solo se aprueba la versión del informe que se está viendo", async () => {
  fila = informe({ estado: "enviado", updated_at: "v2" });
  for (const visto of ["v1", undefined]) {
    const res = await patch({ accion: "aprobar", visto });
    assert.equal(res.status, 409);
    assert.equal(fila.estado, "enviado");
  }
  assert.equal((await patch({ accion: "aprobar", visto: "v2" })).status, 200);
  assert.equal(fila.estado, "aprobado");
});

test("un informe manual no se puede mover a un mes que se genera desde SmartHome", async () => {
  fila = informe({ periodo: "2026-10-01", origen: "manual" });
  const res = await patch({ accion: "guardar", periodo: "2026-12" });
  assert.equal(res.status, 409);
  assert.equal(fila.periodo, "2026-10-01");
  assert.equal((await patch({ accion: "guardar", periodo: "2026-09" })).status, 200);
  assert.equal(fila.periodo, "2026-09-01");
});

test("guardar no pisa una actualización que ocurrió al mismo tiempo", async () => {
  fila = informe();
  trasLeer = () => { fila = { ...fila, analisis: "de otra persona", updated_at: "v2" }; };
  assert.equal((await patch({ accion: "guardar", analisis: "mío" })).status, 409);
  assert.equal(fila.analisis, "de otra persona");
  assert.equal((await patch({ accion: "guardar", analisis: "mío" })).status, 200);
  assert.equal(fila.analisis, "mío");
});
