import assert from "node:assert/strict";
import test from "node:test";

import { tablasPermitidas, validarAlcanceSql } from "@/lib/asistente/alcance";
import { ESQUEMA_AAA, REGLAS_CALCULO } from "@/lib/asistente/contexto";

const gerencia = tablasPermitidas({ rol: "superadmin" });

test("el filtro del asistente rechaza las formas de llegar a esquemas internos y tablas protegidas", () => {
  const ataques = [
    `select email, encrypted_password from "auth".users`,
    "select * from auth . users",
    "select * from auth/**/.users",
    "select * from auth--x\n.users",
    `select * from U&"\\0061pp_config"`,
    "select * from vault.decrypted_secrets",
    "select * from cartera_informes",
    `select * from "usuarios"`,
    "select query_to_xml('sel' || 'ect * from au' || 'th.users', true, true, '')",
    "select * from ts_stat('select 1')",
    "select current_setting('app.settings.jwt_secret')",
    "select * from net.http_get('https://ejemplo.com')",
  ];
  for (const sql of ataques) assert.notEqual(validarAlcanceSql(sql, gerencia), null, sql);
});

test("revisar sin comentarios no permite esconder la tabla detrás de un literal con --", () => {
  assert.notEqual(validarAlcanceSql(`select '--', * from "auth".users`, gerencia), null);
});

test("las consultas de ejemplo del prompt pasan el filtro con alias, comillas y comentarios", () => {
  const ejemplos = [REGLAS_CALCULO, ESQUEMA_AAA]
    .flatMap((t) => t.split("\n"))
    .filter((l) => /^\s*(with|select)\s/.test(l));
  assert.ok(ejemplos.some((q) => q.includes(`"orderNo"`) && q.includes("--")), "debe incluir la consulta de transporte_kv");
  for (const q of ejemplos) assert.equal(validarAlcanceSql(q, gerencia), null, q);
  assert.equal(validarAlcanceSql(`select c.project_name as "Proyecto", sum(c.saldo) from cartera c group by 1`, gerencia), null);
});
