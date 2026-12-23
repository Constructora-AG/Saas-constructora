import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/server";
import { exigirModulo, esRespuestaAutorizacion, type UsuarioServidor } from "@/lib/auth/servidor";
import { limpiarAdjunto } from "@/lib/aaa/prefacturas";
import {
  COLUMNAS_LISTA,
  MAX_DATAURL_INFORME,
  conservarSmarthome,
  TEXTO_LIMITE_ADJUNTO,
  limpiarCifras,
  limpiarMoraDestacada,
  limpiarSeparaciones,
  limpiarTextoLargo,
  nombrePeriodo,
  type AccionInforme,
  type CifraProyecto,
  type EventoHistorial,
  type InformeResumen,
  type MoraDestacada,
  type SeparacionInforme,
} from "@/lib/cartera/informes";
import { informeCerrado } from "@/lib/cartera/informeSmarthome";

// ════════════════════════════════════════════════════════════════════
// /api/cartera/informes — informes mensuales de gestión de cartera.
//   GET    [?id=<uuid>]  lista (sin adjunto) o un informe con su adjunto
//   PATCH  { id, cifras?, separaciones?, mora_destacada?, analisis?, recomendaciones?, adjunto? }
//          corrige un informe abierto; el contenido que se omite no se toca
// Módulo «cartera». Los informes no se crean ni se borran aquí: se generan desde SmartHome
// (./generar) y no pasan por revisión. Se puede corregir Cascada Real, el análisis, las
// recomendaciones y el adjunto mientras el informe siga abierto (`informeCerrado`); las
// cifras de SmartHome nunca se editan a mano. Los de antes de nov 2026 son de solo lectura.
// ════════════════════════════════════════════════════════════════════

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function evento(u: UsuarioServidor, accion: AccionInforme, nota: string | null = null): EventoHistorial {
  return { accion, por: u.nombre, por_id: UUID.test(u.id) ? u.id : null, at: new Date().toISOString(), nota };
}

function error(msg: string, status = 400) {
  return NextResponse.json({ error: msg }, { status });
}

/** Lee y valida los campos de contenido presentes en el body. */
function contenido(b: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  if (b.cifras !== undefined) out.cifras = limpiarCifras(b.cifras);
  if (b.separaciones !== undefined) out.separaciones = limpiarSeparaciones(b.separaciones);
  if (b.mora_destacada !== undefined) out.mora_destacada = limpiarMoraDestacada(b.mora_destacada);
  if (b.analisis !== undefined) out.analisis = limpiarTextoLargo(b.analisis);
  if (b.recomendaciones !== undefined) out.recomendaciones = limpiarTextoLargo(b.recomendaciones);
  const adjunto = limpiarAdjunto(b.adjunto);
  // Límite propio del informe (más bajo que el de prefacturas): ver MAX_ADJUNTO_INFORME_BYTES.
  if (adjunto && adjunto.dataUrl.length > MAX_DATAURL_INFORME) throw new Error(`El adjunto es demasiado grande (${TEXTO_LIMITE_ADJUNTO}).`);
  if (adjunto !== undefined) out.adjunto = adjunto;
  return out;
}

async function leerBody(req: NextRequest): Promise<Record<string, unknown> | null> {
  try {
    const b: unknown = await req.json();
    return b && typeof b === "object" && !Array.isArray(b) ? (b as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export async function GET(req: NextRequest) {
  const u = await exigirModulo("cartera");
  if (esRespuestaAutorizacion(u)) return u;
  const supa = supabaseAdmin();
  const id = req.nextUrl.searchParams.get("id");
  if (id !== null) {
    if (!UUID.test(id)) return error("Id inválido");
    const { data, error: e } = await supa.from("cartera_informes").select(`${COLUMNAS_LISTA}, adjunto, detalle`).eq("id", id).maybeSingle();
    if (e) return error(e.message, 500);
    if (!data) return error("Informe no encontrado", 404);
    return NextResponse.json({ informe: data });
  }
  const { data, error: e } = await supa.from("cartera_informes").select(COLUMNAS_LISTA).order("periodo", { ascending: false });
  if (e) return error(e.message, 500);
  return NextResponse.json({ informes: data ?? [] });
}

export async function PATCH(req: NextRequest) {
  const u = await exigirModulo("cartera");
  if (esRespuestaAutorizacion(u)) return u;
  const b = await leerBody(req);
  if (!b) return error("JSON inválido");
  if (typeof b.id !== "string" || !UUID.test(b.id)) return error("Id inválido");
  // Una pestaña abierta desde antes puede pedir acciones de la revisión, que ya no existe.
  if (b.accion !== undefined && b.accion !== "guardar") return error("Los informes ya no pasan por revisión. Recarga la página.", 409);

  const supa = supabaseAdmin();
  const { data: actual, error: e0 } = await supa
    .from("cartera_informes")
    .select("id, periodo, estado, origen, updated_at, cifras, separaciones, mora_destacada, historial")
    .eq("id", b.id)
    .maybeSingle();
  if (e0) return error(e0.message, 500);
  if (!actual) return error("Informe no encontrado", 404);
  if (informeCerrado(actual as Pick<InformeResumen, "origen" | "estado" | "periodo">)) {
    return error(`El informe de ${nombrePeriodo(actual.periodo as string)} está cerrado: ya no se puede cambiar.`, 409);
  }
  const historial = (Array.isArray(actual.historial) ? actual.historial : []) as EventoHistorial[];
  let patch: Record<string, unknown>;
  try {
    patch = contenido(b);
  } catch (e) {
    return error(e instanceof Error ? e.message : "Datos inválidos");
  }
  conservarSmarthome(patch, {
    cifras: (actual.cifras ?? []) as CifraProyecto[],
    separaciones: (actual.separaciones ?? []) as SeparacionInforme[],
    mora_destacada: (actual.mora_destacada ?? []) as MoraDestacada[],
  });
  patch.historial = [...historial, evento(u, "guardado")];

  // Solo actualiza si nadie cambió el informe mientras tanto (otra persona o la actualización diaria).
  const { data, error: e } = await supa
    .from("cartera_informes")
    .update(patch)
    .eq("id", b.id)
    .eq("updated_at", actual.updated_at)
    .select(COLUMNAS_LISTA)
    .maybeSingle();
  if (e) return error(e.message, 500);
  if (!data) return error("Alguien cambió el informe al mismo tiempo. Vuelve a intentarlo; si sigue igual, recarga la página.", 409);
  return NextResponse.json({ ok: true, informe: data });
}
