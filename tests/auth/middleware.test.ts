import assert from "node:assert/strict";
import test from "node:test";

import { NextRequest } from "next/server";

// Supabase sin configurar: el middleware decide entre modo demo y fallar cerrado.
Reflect.deleteProperty(process.env, "NEXT_PUBLIC_SUPABASE_URL");
Reflect.deleteProperty(process.env, "NEXT_PUBLIC_SUPABASE_ANON_KEY");

const cargarMiddleware = async () => (await import("@/middleware")).middleware;

async function conEntorno<T>(entorno: string, fn: () => Promise<T>): Promise<T> {
  const original = process.env.NODE_ENV;
  Object.assign(process.env, { NODE_ENV: entorno });
  try {
    return await fn();
  } finally {
    if (original === undefined) Reflect.deleteProperty(process.env, "NODE_ENV");
    else Object.assign(process.env, { NODE_ENV: original });
  }
}

test("sin Supabase, en producción el middleware rechaza páginas y API con 503", async () => {
  const middleware = await cargarMiddleware();
  await conEntorno("production", async () => {
    const api = await middleware(new NextRequest("https://app.example.com/api/cartera/informes"));
    assert.equal(api.status, 503);
    assert.deepEqual(await api.json(), { error: "Servicio no disponible" });

    const pagina = await middleware(new NextRequest("https://app.example.com/cartera"));
    assert.equal(pagina.status, 503);
  });
});

test("sin Supabase, fuera de producción el middleware deja pasar (modo demo)", async () => {
  const middleware = await cargarMiddleware();
  await conEntorno("development", async () => {
    const res = await middleware(new NextRequest("https://app.example.com/cartera"));
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("x-middleware-next"), "1");
  });
});
