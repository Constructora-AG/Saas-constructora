import assert from "node:assert/strict";
import { mock, test } from "node:test";

import { NextRequest, NextResponse } from "next/server";

const codigosConsultados: string[] = [];

mock.module("@/lib/auth/servidor", {
  namedExports: {
    exigirCualquieraDeModulos: async () => ({ id: "u-1", email: "ana@example.com", nombre: "Ana", rol: "comercial", modulos: [] }),
    esRespuestaAutorizacion: (value: unknown): value is NextResponse => value instanceof NextResponse,
  },
});

mock.module("@/lib/smarthome/client", {
  namedExports: {
    rest: {
      getProjects: async () => [{ code: "3e7aa5be" }],
      getUnits: async (code: string) => {
        codigosConsultados.push(code);
        if (code === "caido") throw new Error("Smarthome 500 en https://api.example.com/api/v1/getUnits/123/caido");
        return [{ moduleId: "101" }];
      },
    },
  },
});

const cargarGet = async () => (await import("@/app/api/inventory/route")).GET;

test("GET /api/inventory rechaza un projectCode que saldría de la ruta de Smarthome", async () => {
  const GET = await cargarGet();
  for (const code of ["../../v1/getCompany/1", "3e7aa5be/extra", "%2e%2e"]) {
    const res = await GET(new NextRequest(`https://app.test/api/inventory?projectCode=${encodeURIComponent(code)}`));
    assert.equal(res.status, 400, code);
  }
  assert.deepEqual(codigosConsultados, []);

  const ok = await GET(new NextRequest("https://app.test/api/inventory?projectCode=3e7aa5be"));
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), [{ moduleId: "101" }]);
});

test("GET /api/inventory no devuelve la URL ni el cuerpo de Smarthome en los errores", async () => {
  const GET = await cargarGet();
  const res = await GET(new NextRequest("https://app.test/api/inventory?projectCode=caido"));
  assert.equal(res.status, 502);
  assert.deepEqual(await res.json(), { error: "Error al consultar el inventario en Smarthome" });
});
