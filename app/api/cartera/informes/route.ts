import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/server";
import { exigirModulo, esRespuestaAutorizacion, type UsuarioServidor } from "@/lib/auth/servidor";
import { preparaInformes, revisaInformes } from "@/lib/auth/modulos";
import { limpiarAdjunto } from "@/lib/aaa/prefacturas";
import {
  COLUMNAS_LISTA,
  MAX_DATAURL_INFORME,
  conservarSmarthome,
  enPreparacion,
  faltantesDelInforme,
  TEXTO_LIMITE_ADJUNTO,
  limpiarCifras,
  limpiarMoraDestacada,
  limpiarSeparaciones,
  limpiarTextoLargo,
  nombrePeriodo,
  type AccionInforme,
  type CifraProyecto,
  type EstadoInforme,
  type EventoHistorial,
  type OrigenInforme,
  type MoraDestacada,
  type SeparacionInforme,
} from "@/lib/cartera/informes";

// ════════════════════════════════════════════════════════════════════
// /api/cartera/informes — informes mensuales de gestión de cartera.
//   GET    [?id=<uuid>]  lista (sin adjunto) o un informe con su adjunto
//          ?pendientes=1  cuántos esperan algo de quien consulta (contador del menú)
//   PATCH  { id, accion: "guardar" | "enviar" | "aprobar" | "devolver", visto?, nota?, ...contenido }
//          contenido: cifras?, separaciones?, mora_destacada?, analisis?, recomendaciones?, adjunto?
//          «enviar» y «aprobar» exigen visto: el updated_at del informe que se tiene en pantalla
// Ver: módulo «cartera». Guardar y enviar: rol Operación. Aprobar y devolver: Subgerencia
// (permiso «cartera_revision») o super admin. Los informes se generan desde SmartHome (./generar);
// aquí solo se corrige Cascada Real, los textos y el adjunto, mientras Operación lo prepara
// (`enPreparacion`). Los de antes de nov 2026 son de solo lectura.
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
  if (req.nextUrl.searchParams.get("pendientes") === "1") {
    const { data, error: e } = await supa.from("cartera_informes").select("estado, origen").in("estado", ["borrador", "observado", "enviado"]);
    if (e) return error(e.message, 500);
    const filas = (data ?? []) as { estado: EstadoInforme; origen: OrigenInforme }[];
    return NextResponse.json({
      porRevisar: revisaInformes(u) ? filas.filter((f) => f.estado === "enviado").length : 0,
      porEnviar: preparaInformes(u) ? filas.filter(enPreparacion).length : 0,
    });
  }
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
  const accion = b.accion ?? "guardar";
  const prepara = accion === "guardar" || accion === "enviar";
  if (!prepara && accion !== "aprobar" && accion !== "devolver") return error("Acción inválida");
  if (prepara && !preparaInformes(u)) return error("Solo Operación prepara y envía los informes de cartera.", 403);
  if (!prepara && !revisaInformes(u)) return error("Tu usuario no tiene permiso para revisar informes de cartera.", 403);

  const supa = supabaseAdmin();
  const { data: actual, error: e0 } = await supa
    .from("cartera_informes")
    .select("id, periodo, estado, origen, updated_at, cifras, separaciones, mora_destacada, historial")
    .eq("id", b.id)
    .maybeSingle();
  if (e0) return error(e0.message, 500);
  if (!actual) return error("Informe no encontrado", 404);
  const estado = actual.estado as EstadoInforme;
  const origen = actual.origen as OrigenInforme;
  const historial = (Array.isArray(actual.historial) ? actual.historial : []) as EventoHistorial[];
  const ahora = new Date().toISOString();
  let patch: Record<string, unknown>;

  if (prepara) {
    if (!enPreparacion({ origen, estado })) {
      return error(estado === "enviado"
        ? `El informe de ${nombrePeriodo(actual.periodo as string)} está en revisión de Subgerencia: no se puede cambiar.`
        : `El informe de ${nombrePeriodo(actual.periodo as string)} está cerrado: ya no se puede cambiar.`, 409);
    }
    try {
      patch = contenido(b);
    } catch (e) {
      return error(e instanceof Error ? e.message : "Datos inválidos");
    }
    const guardado = {
      cifras: (actual.cifras ?? []) as CifraProyecto[],
      separaciones: (actual.separaciones ?? []) as SeparacionInforme[],
      mora_destacada: (actual.mora_destacada ?? []) as MoraDestacada[],
    };
    conservarSmarthome(patch, guardado);
    if (accion === "enviar") {
      const faltan = faltantesDelInforme({ ...guardado, ...(patch as Partial<typeof guardado>), origen });
      if (faltan.length) return NextResponse.json({ error: "Falta información para enviar el informe", faltan }, { status: 400 });
      patch.estado = "enviado";
      patch.enviado_at = ahora;
      patch.observaciones = null; // ya atendidas; quedan en el historial
    }
    patch.historial = [...historial, evento(u, accion === "enviar" ? "enviado" : "guardado")];
  } else {
    if (estado !== "enviado") return error("Solo se revisan los informes que Operación ya aprobó y envió.", 409);
    const nota = limpiarTextoLargo(b.nota);
    if (accion === "devolver" && !nota) return error("Escribe qué debe corregir Operación.");
    patch = accion === "aprobar"
      ? { estado: "aprobado", observaciones: null, historial: [...historial, evento(u, "aprobado")] }
      : { estado: "observado", observaciones: nota, historial: [...historial, evento(u, "devuelto", nota)] };
    patch.revisado_por = u.nombre;
    patch.revisado_at = ahora;
  }
  // Se aprueba lo que se tiene en pantalla, no una versión que la tarea diaria u otra persona cambió después.
  if ((accion === "enviar" || accion === "aprobar") && b.visto !== actual.updated_at) {
    return error("El informe cambió desde que lo abriste. Recarga la página y revisa las cifras antes de aprobarlo.", 409);
  }

  // Solo actualiza si nadie cambió el informe mientras tanto (otra persona o la actualización diaria).
  const { data, error: e } = await supa
    .from("cartera_informes")
    .update(patch)
    .eq("id", b.id)
    .eq("estado", estado)
    .eq("updated_at", actual.updated_at)
    .select(COLUMNAS_LISTA)
    .maybeSingle();
  if (e) return error(e.message, 500);
  if (!data) return error("Alguien cambió el informe al mismo tiempo. Vuelve a intentarlo; si sigue igual, recarga la página.", 409);
  return NextResponse.json({ ok: true, informe: data });
}
