"use client";
// ════════════════════════════════════════════════════════════════════
// Informe mensual de cartera dentro de la página /cartera.
// Hay un solo informe por mes. Se genera desde SmartHome el primer día del mes
// siguiente (u Operación lo pide aquí), Operación completa Cascada Real, lo aprueba y
// lo envía; Subgerencia lo aprueba o lo devuelve, y lo descarga en PDF. Una franja
// muestra el último; el informe, su edición y el historial se abren en el panel lateral.
// ════════════════════════════════════════════════════════════════════
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ConfirmarEliminacion } from "@/app/components/ConfirmarEliminacion";
import {
  EVENTO_INFORMES,
  MESES,
  SIN_BUSQUEDA,
  TEXTO_LIMITE_ADJUNTO,
  buscarInformes,
  calcularResumen,
  enPreparacion,
  informeAnterior,
  nombrePeriodo,
  type AdjuntoInforme,
  type BusquedaInformes,
  type InformeResumen,
} from "@/lib/cartera/informes";
import { IconAlert, IconChart, IconDownload } from "../../icons";
import { COP, Cumplimiento, EstadoBadge, abrirAdjunto, fmtFechaHora, pct } from "./comun";
import { InformeForm, type ClienteCartera, type GuardarInforme } from "./InformeForm";
import { InformeDetalle, type AccionFlujo } from "./InformeDetalle";
import { CuadroAnual } from "./CuadroAnual";
import { EstadoComparacion, fechaCorta } from "./ReferenciaSmarthome";
import type { InformeParaPdf } from "@/lib/cartera/informePdf";
import { hoyColombia, rangoCorte, ultimoPeriodoCerrado } from "@/lib/cartera/informeSmarthome";

export type { ClienteCartera };

type Panel = { modo: "historial" } | { modo: "cuadro" } | { modo: "editar"; id: string } | { modo: "ver"; id: string } | null;

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) } });
  const body = (await res.json().catch(() => ({}))) as T & { error?: string; faltan?: string[] };
  if (!res.ok) {
    // Vercel corta los cuerpos de más de 4,5 MB antes de llegar a la API (respuesta sin JSON).
    if (res.status === 413) throw new Error(`El informe no se guardó: el adjunto es demasiado grande. Quítalo o súbelo comprimido (${TEXTO_LIMITE_ADJUNTO}) y vuelve a guardar.`);
    const extra = body.faltan?.length ? `: ${body.faltan.join("; ")}` : "";
    throw new Error((body.error ?? `Error ${res.status}`) + extra);
  }
  return body;
}

/** Mes que corresponde informar: el último ya terminado (YYYY-MM-01). */
function periodoAInformar(): string {
  return ultimoPeriodoCerrado(hoyColombia());
}

/** Botón del encabezado: descarga el informe abierto en PDF. */
function DescargarPdf({ informe, anterior }: { informe: InformeResumen; anterior: InformeResumen | null }) {
  const [generando, setGenerando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function descargar() {
    setGenerando(true);
    setError(null);
    try {
      // La lista no trae el detalle (pagos del mes): se pide el informe completo, con sus cifras al día.
      const [{ informe: completo }, { descargarInformePdf }] = await Promise.all([
        api<{ informe: InformeParaPdf }>(`/api/cartera/informes?id=${informe.id}`),
        import("@/lib/cartera/informePdf"),
      ]);
      await descargarInformePdf(completo, anterior);
    } catch (e) {
      console.error("PDF del informe de cartera:", e);
      setError("No se pudo generar el PDF. Revisa la conexión e inténtalo de nuevo.");
    } finally {
      setGenerando(false);
    }
  }

  return (
    <>
      <button type="button" className="btn btn-ghost btn-sm drawer-accion" onClick={() => void descargar()} disabled={generando}>
        <IconDownload width={15} height={15} /> {generando ? "Generando…" : "Descargar PDF"}
      </button>
      {error && <div role="alert" className="drawer-aviso">{error}</div>}
    </>
  );
}

export function InformeMensual({ clientes, puedePreparar, puedeRevisar }: { clientes: ClienteCartera[]; puedePreparar: boolean; puedeRevisar: boolean }) {
  const [informes, setInformes] = useState<InformeResumen[]>([]);
  const [cargando, setCargando] = useState(true);
  const [errorCarga, setErrorCarga] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [panel, setPanel] = useState<Panel>(null);
  // Aquí y no en el historial: así se conserva al abrir un informe y volver a la lista.
  const [busqueda, setBusqueda] = useState<BusquedaInformes>(SIN_BUSQUEDA);
  const [sucio, setSucio] = useState(false);
  // Al confirmar «descartar cambios», a dónde ir (null = cerrar el panel).
  const [descartarHacia, setDescartarHacia] = useState<Panel | undefined>(undefined);
  const confirmarDescartar = descartarHacia !== undefined;
  const [generando, setGenerando] = useState(false);
  // Aparte del error de carga: si se mezclaran, un fallo al generar escondería el botón para reintentar.
  const [errorGen, setErrorGen] = useState<string | null>(null);
  // Resultado de «Actualizar ahora con SmartHome», para mostrarlo tras volver a montar el detalle.
  const [avisoSh, setAvisoSh] = useState<{ id: string; texto: string } | null>(null);
  // Pie fijo del panel: las vistas dibujan ahí sus acciones (siempre al borde inferior, sin tapar contenido).
  const [pie, setPie] = useState<HTMLDivElement | null>(null);

  const cargar = useCallback(async () => {
    setCargando(true);
    setErrorCarga(null);
    try {
      const r = await api<{ informes: InformeResumen[] }>("/api/cartera/informes");
      setInformes(r.informes);
    } catch (e) {
      setErrorCarga(e instanceof Error ? e.message : "No se pudieron cargar los informes");
    } finally {
      setCargando(false);
    }
  }, []);
  useEffect(() => { void cargar(); }, [cargar]);

  const actual = panel && (panel.modo === "ver" || panel.modo === "editar") ? informes.find((i) => i.id === panel.id) ?? null : null;
  const editando = panel?.modo === "editar";
  // Para lo que termina después de una espera: si en ese momento hay cambios sin guardar.
  const sinGuardar = useRef(false);
  useEffect(() => { sinGuardar.current = editando && sucio; }, [editando, sucio]);

  /** Cambia de panel; si hay cambios sin guardar, pide confirmación primero. */
  const ir = useCallback((destino: Panel) => {
    if (editando && sucio) { setDescartarHacia(destino); return; }
    setSucio(false);
    setPanel(destino);
  }, [editando, sucio]);
  const cerrar = useCallback(() => ir(null), [ir]);

  // Esc cierra el panel (si hay cambios sin guardar, pide confirmación).
  useEffect(() => {
    if (!panel || confirmarDescartar) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") cerrar(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [panel, cerrar, confirmarDescartar]);

  const reemplazar = (inf: InformeResumen) => {
    setInformes((arr) => [inf, ...arr.filter((x) => x.id !== inf.id)].sort((a, b) => b.periodo.localeCompare(a.periodo)));
    window.dispatchEvent(new Event(EVENTO_INFORMES)); // contador del menú
  };

  // ── Acciones ──
  async function guardar(datos: GuardarInforme, enviar: boolean): Promise<string | null> {
    if (panel?.modo !== "editar" || !actual) return null;
    try {
      const inf = (await api<{ informe: InformeResumen }>("/api/cartera/informes", { method: "PATCH", body: JSON.stringify({ id: actual.id, accion: enviar ? "enviar" : "guardar", visto: actual.updated_at, ...datos }) })).informe;
      reemplazar(inf);
      setSucio(false);
      setPanel({ modo: "ver", id: inf.id });
      setMsg(`Informe de ${nombrePeriodo(inf.periodo)} ${enviar ? "aprobado y enviado a Subgerencia" : "guardado"}.`);
      return null;
    } catch (e) {
      return e instanceof Error ? e.message : "No se pudo guardar";
    }
  }

  /** Pasa el informe abierto al siguiente estado (enviar, aprobar o devolver). */
  async function moverFlujo(inf: InformeResumen, accion: AccionFlujo, nota: string): Promise<string | null> {
    try {
      const r = await api<{ informe: InformeResumen }>("/api/cartera/informes", { method: "PATCH", body: JSON.stringify({ id: inf.id, accion, nota, visto: inf.updated_at }) });
      reemplazar(r.informe);
      const hecho = { enviar: "aprobado y enviado a Subgerencia", aprobar: "aprobado", devolver: "devuelto a Operación" }[accion];
      setMsg(`Informe de ${nombrePeriodo(inf.periodo)} ${hecho}.`);
      return null;
    } catch (e) {
      return e instanceof Error ? e.message : "No se pudo guardar";
    }
  }

  /** Genera desde SmartHome el informe del período cerrado y abre el formulario para completar Cascada Real. */
  async function generarDesdeSmarthome(p: string) {
    setGenerando(true);
    setMsg(null);
    setErrorGen(null);
    try {
      const r = await api<{ informe: InformeResumen }>("/api/cartera/informes/generar", { method: "POST", body: JSON.stringify({ periodo: p.slice(0, 7) }) });
      reemplazar(r.informe);
      // Si mientras tanto se empezó a editar otro informe, no se cierra: se perdería lo escrito.
      if (!sinGuardar.current) setPanel({ modo: "editar", id: r.informe.id });
      setMsg(`Informe de ${nombrePeriodo(p)} generado desde SmartHome. Completa Cascada Real y apruébalo.`);
    } catch (e) {
      setErrorGen(e instanceof Error ? e.message : "No se pudo generar el informe");
    } finally {
      setGenerando(false);
    }
  }

  async function verAdjunto(id: string) {
    // La pestaña se abre en el clic para que el navegador no la bloquee.
    const ventana = window.open("", "_blank");
    try {
      const r = await api<{ informe: InformeResumen & { adjunto: AdjuntoInforme | null } }>(`/api/cartera/informes?id=${encodeURIComponent(id)}`);
      if (!r.informe.adjunto) throw new Error("El informe no tiene adjunto");
      abrirAdjunto(r.informe.adjunto, ventana);
    } catch (e) {
      ventana?.close();
      setMsg(null);
      setErrorCarga(e instanceof Error ? e.message : "No se pudo abrir el adjunto");
    }
  }

  // ── Franja del mes ──
  const periodo = periodoAInformar();
  // La tarjeta muestra el último informe registrado (la lista viene del más reciente al más antiguo).
  const ultimo = informes[0] ?? null;
  const subUltimo = ultimo ? calcularResumen(ultimo.cifras, ultimo.separaciones, ultimo.origen).subtotal : null;
  const abrir = (i: InformeResumen) => ir({ modo: "ver", id: i.id });
  const corte = rangoCorte(periodo);
  // ¿Falta el informe del mes cerrado? (se avisa; normalmente lo genera la tarea diaria).
  const faltaDelMes = !cargando && !errorCarga && !informes.some((i) => i.periodo === periodo);
  // Resultado frente a Smarthome (solo con el permiso) del último informe, si se digitó a mano: los generados ya son de SmartHome.
  const visiblesSh = puedeRevisar && ultimo?.origen === "manual" ? [ultimo] : [];
  const claveSh = [...new Set(visiblesSh.map((i) => `${i.periodo}|${i.updated_at}`))].sort().join(",");
  const [sh, setSh] = useState<{ clave: string; difs: Map<string, number | null>; error: string | null } | null>(null);
  useEffect(() => {
    if (!claveSh) return;
    let vivo = true;
    const anios = [...new Set(claveSh.split(",").map((k) => k.slice(0, 4)))];
    Promise.all(anios.map(async (a) => {
      const res = await fetch(`/api/cartera/informes/referencia?anio=${a}`);
      const body = (await res.json().catch(() => ({}))) as { meses?: { periodo: string; diferencia: number | null }[]; error?: string };
      if (!res.ok) throw new Error(body.error ?? `Error ${res.status}`);
      return body.meses ?? [];
    }))
      .then((r) => { if (vivo) setSh({ clave: claveSh, difs: new Map(r.flat().map((m) => [m.periodo, m.diferencia])), error: null }); })
      .catch((e: unknown) => { if (vivo) setSh({ clave: claveSh, difs: new Map(), error: e instanceof Error ? e.message : "No se pudo consultar Smarthome" }); });
    return () => { vivo = false; };
  }, [claveSh]);
  /** Etiqueta «coincide / diferencia con Smarthome» de un informe (nada si no aplica o aún carga). */
  const resultadoSh = (i: InformeResumen) => {
    if (!puedeRevisar || !sh || sh.clave !== claveSh) return null;
    if (sh.error) return <span className="muted" style={{ fontSize: 12 }} title={sh.error}>Smarthome no disponible</span>;
    const d = sh.difs.get(i.periodo);
    return d === undefined || d === null ? null : <EstadoComparacion diferencia={d} />;
  };

  let detalle: ReactNode = null;
  let accion: { texto: string; onClick: () => void } | null = null;
  if (cargando && informes.length === 0) {
    detalle = <span className="muted">Cargando informes…</span>;
  } else if (errorCarga && informes.length === 0) {
    detalle = <span style={{ color: "var(--high)" }}>{errorCarga}</span>;
    accion = { texto: "Reintentar", onClick: () => void cargar() };
  } else if (!ultimo) {
    detalle = <>Aún no hay informes. El de {nombrePeriodo(periodo)} se genera desde SmartHome; {puedePreparar ? "usa «Generar desde SmartHome» si aún no aparece." : "Operación puede pedirlo si aún no aparece."}</>;
  } else {
    detalle = <>Recaudo {COP.format(subUltimo!.real)} · mora {COP.format(subUltimo!.mora)} · cartera total {COP.format(subUltimo!.carteraTotal)}</>;
    // A Operación se le abre directo donde debe completar Cascada Real y aprobarlo.
    accion = puedePreparar && enPreparacion(ultimo)
      ? { texto: "Completar informe", onClick: () => ir({ modo: "editar", id: ultimo.id }) }
      : { texto: puedeRevisar && ultimo.estado === "enviado" ? "Revisar informe" : "Ver informe", onClick: () => abrir(ultimo) };
  }

  const tituloPanel =
    panel?.modo === "historial" ? "Informes mensuales de cartera"
      : panel?.modo === "cuadro" ? "Cuadro anual de recaudo y mora"
        : panel?.modo === "editar" && actual ? `Completar informe · ${nombrePeriodo(actual.periodo)}`
          : actual ? `Informe de cartera · ${nombrePeriodo(actual.periodo)}` : "";

  return (
    <>
      <section id="informe-mensual" aria-labelledby="informe-mensual-titulo" style={{ marginBottom: 16, display: "grid", gap: 10 }}>
        {/* Acciones generales: cuadro anual, informes anteriores y generar el del mes si falta. */}
        <div style={{ display: "flex", gap: 10, alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" }}>
          <h2 id="informe-mensual-titulo" className="section-title" style={{ margin: 0 }}>Informe mensual de cartera</h2>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => ir({ modo: "cuadro" })} disabled={cargando && informes.length === 0}>
              Cuadro anual
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => ir({ modo: "historial" })} disabled={cargando && informes.length === 0}>
              Historial de informes ({informes.length})
            </button>
            {faltaDelMes && puedePreparar && (
              <button type="button" className="btn btn-primary btn-sm" onClick={() => void generarDesdeSmarthome(periodo)} disabled={generando}
                aria-label={`Generar desde SmartHome el informe de ${nombrePeriodo(periodo)}`}>
                {generando ? "Generando…" : "Generar desde SmartHome"}
              </button>
            )}
          </div>
        </div>

        {/* Tarjeta con el último informe registrado. */}
        <div style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: "var(--radius)", boxShadow: "var(--shadow-xs)", padding: "14px 18px", display: "grid", gap: 10 }}>
        <div style={{ display: "flex", gap: 14, alignItems: "center", flexWrap: "wrap" }}>
          <span className="kpi-ico s-brand" aria-hidden="true"><IconChart /></span>
          <div style={{ flex: "1 1 260px", minWidth: 0 }}>
            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <h3 style={{ margin: 0, fontSize: 14.5, fontWeight: 700, color: "var(--text)" }}>
                {ultimo ? `Último informe · ${nombrePeriodo(ultimo.periodo)}` : "Último informe"}
              </h3>
              {ultimo && <EstadoBadge informe={ultimo} />}
              {ultimo?.origen === "smarthome" && <span className="muted" style={{ fontSize: 12 }}>Generado desde SmartHome</span>}
              {subUltimo && subUltimo.cumplimiento !== null && <Cumplimiento valor={subUltimo.cumplimiento} />}
              {ultimo && resultadoSh(ultimo)}
            </div>
            <div style={{ fontSize: 12.5, color: "var(--text-2)", marginTop: 3 }}>{detalle}</div>
          </div>
          {accion && (
            <button type="button" className="btn btn-sm btn-ghost" onClick={accion.onClick}
              aria-label={ultimo ? `${accion.texto} de ${nombrePeriodo(ultimo.periodo)}` : accion.texto}>
              {accion.texto}
            </button>
          )}
        </div>
        {faltaDelMes && ultimo && (
          <div style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 12.5, color: "var(--text-2)" }}>
            <IconAlert width={15} height={15} style={{ color: "var(--warn)", flex: "none" }} aria-hidden="true" />
            <span>El informe de <b>{nombrePeriodo(periodo)}</b> (del {fechaCorta(corte.desde)} al {fechaCorta(corte.hasta)}) se genera solo el primer día del mes siguiente, cuando SmartHome termina de sincronizarse. {puedePreparar ? "Si aún no aparece, usa «Generar desde SmartHome»." : "Si aún no aparece, Operación puede generarlo."}</span>
          </div>
        )}
        <div aria-live="polite">
          {msg && <div style={{ fontSize: 12.5, color: "var(--ok)", fontWeight: 600 }}><span aria-hidden="true">✓ </span>{msg}</div>}
          {errorCarga && informes.length > 0 && <div role="alert" style={{ fontSize: 12.5, color: "var(--high)" }}>{errorCarga}</div>}
          {errorGen && <div role="alert" style={{ fontSize: 12.5, color: "var(--high)" }}>No se generó el informe: {errorGen}</div>}
        </div>
        </div>
      </section>

      {panel && (panel.modo === "historial" || panel.modo === "cuadro" || actual) && (
        <>
          <div className="drawer-overlay" onClick={cerrar} />
          <aside className="drawer" role="dialog" aria-modal="true" aria-labelledby="informe-drawer-titulo"
            // Vistas de consulta con tablas anchas: panel amplio para leerlas sin desplazar a los lados.
            // El formulario conserva el ancho estándar (se llena mejor en una columna angosta).
            style={panel.modo === "cuadro" ? { width: "min(1320px, 98vw)" }
              : panel.modo === "historial" || panel.modo === "ver" ? { width: "min(1320px, 98vw)" }
              : undefined}>
            <div className="drawer-head">
              <div style={{ flex: 1, minWidth: 0 }}>
                <h2 id="informe-drawer-titulo" className="drawer-title">{tituloPanel}</h2>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: panel.modo === "historial" || panel.modo === "cuadro" ? 0 : 6 }}>
                  {panel.modo !== "historial" && panel.modo !== "cuadro" && informes.length > 0 && (
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => ir({ modo: "historial" })}>← Todos los informes</button>
                  )}
                  {panel.modo === "editar" && actual && (
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => ir({ modo: "ver", id: actual.id })}>Ver informe completo</button>
                  )}
                </div>
              </div>
              {/* Solo Subgerencia, y cuando Operación ya lo aprobó: antes las cifras aún cambian. */}
              {panel.modo === "ver" && actual && puedeRevisar && !enPreparacion(actual) && <DescargarPdf key={actual.id} informe={actual} anterior={informeAnterior(informes, actual.periodo)} />}
              <button type="button" className="drawer-close" onClick={cerrar} aria-label="Cerrar panel" title="Cerrar (Esc)">×</button>
            </div>
            <div className="drawer-body">
              {panel.modo === "cuadro" ? (
                <CuadroAnual informes={informes} onAbrir={abrir} puedeComparar={puedeRevisar} />
              ) : panel.modo === "historial" ? (
                <Historial informes={informes} onAbrir={abrir} busqueda={busqueda} onBuscar={setBusqueda} />
              ) : panel.modo === "ver" && actual ? (
                <InformeDetalle
                  key={actual.id + actual.updated_at}
                  informe={actual}
                  anterior={informeAnterior(informes, actual.periodo)}
                  puedePreparar={puedePreparar}
                  puedeRevisar={puedeRevisar}
                  onFlujo={(accion, nota) => moverFlujo(actual, accion, nota)}
                  onEditar={() => ir({ modo: "editar", id: actual.id })}
                  onAbrirAdjunto={() => void verAdjunto(actual.id)}
                  onActualizado={(inf, texto) => { setAvisoSh({ id: inf.id, texto }); reemplazar(inf); }}
                  avisoSmarthome={avisoSh?.id === actual.id ? avisoSh.texto : null}
                  pie={pie}
                />
              ) : actual && (
                <InformeForm
                  key={actual.id}
                  informe={actual}
                  clientes={clientes}
                  historial={informes}
                  onGuardar={guardar}
                  onCancelar={cerrar}
                  onAbrirAdjunto={() => { void verAdjunto(actual.id); }}
                  onCambio={() => setSucio(true)}
                  pie={pie}
                />
              )}
            </div>
            <div ref={setPie} className="drawer-foot" />
          </aside>
        </>
      )}

      <ConfirmarEliminacion
        abierto={confirmarDescartar}
        titulo="¿Descartar los cambios sin guardar?"
        descripcion="Lo que escribiste desde el último guardado se perderá. Si quieres conservarlo, cancela y usa «Guardar cambios»."
        irreversible={false}
        textoConfirmar="Sí, descartar"
        textoOcupado="Descartando…"
        onCancelar={() => setDescartarHacia(undefined)}
        onConfirmar={() => {
          setSucio(false);
          setPanel(descartarHacia ?? null);
          setDescartarHacia(undefined);
        }}
      />
    </>
  );
}

/** Lista de todos los informes (uno por mes) con búsqueda por mes y año, dentro del panel lateral. */
export function Historial({ informes, onAbrir, busqueda, onBuscar }: {
  informes: InformeResumen[];
  onAbrir: (i: InformeResumen) => void;
  busqueda: BusquedaInformes;
  onBuscar: (b: BusquedaInformes) => void;
}) {
  const anios = [...new Set(informes.map((i) => i.periodo.slice(0, 4)))].sort().reverse();
  const visibles = buscarInformes(informes, busqueda);
  const buscando = busqueda.mes !== "" || busqueda.anio !== "";
  const buscado = [busqueda.mes && MESES[Number(busqueda.mes) - 1].toLowerCase(), busqueda.anio].filter(Boolean).join(" de ");
  return (
    <div style={{ display: "grid", gap: 12 }}>
      <span className="muted" style={{ fontSize: 12.5 }}>Un informe por mes, del más reciente al más antiguo. Los subtotales e indicadores se calculan con las cifras de cada informe.</span>
      {informes.length > 0 && (
        <div role="search" aria-label="Buscar informe por mes y año" style={{ display: "flex", gap: 12, alignItems: "flex-end", flexWrap: "wrap" }}>
          <label className="field">Mes
            <select className="input" value={busqueda.mes} onChange={(e) => onBuscar({ ...busqueda, mes: e.target.value })}>
              <option value="">Todos</option>
              {MESES.map((m, k) => <option key={m} value={String(k + 1).padStart(2, "0")}>{m}</option>)}
            </select>
          </label>
          <label className="field">Año
            <select className="input" value={busqueda.anio} onChange={(e) => onBuscar({ ...busqueda, anio: e.target.value })}>
              <option value="">Todos</option>
              {anios.map((a) => <option key={a} value={a}>{a}</option>)}
            </select>
          </label>
          {buscando && <button type="button" className="btn btn-ghost" onClick={() => onBuscar(SIN_BUSQUEDA)}>Ver todos</button>}
          <span role="status" style={{ fontSize: 12.5, color: "var(--text-2)", paddingBottom: 9 }}>
            {buscando && `${visibles.length} de ${informes.length} informes`}
          </span>
        </div>
      )}
      {/* Fuera de la tabla: en pantallas angostas la tabla se desplaza y cortaría el mensaje. */}
      {informes.length > 0 && visibles.length === 0 ? (
        <p style={{ margin: 0, fontSize: 13.5, color: "var(--text-2)" }}>No hay informe de {buscado}. Elige otro mes o usa «Ver todos».</p>
      ) : (
      <div className="table-wrap table-scroll">
        <table className="clean" aria-label="Informes mensuales de cartera">
          <thead>
            <tr>
              <th scope="col">Mes</th>
              <th scope="col">Estado</th>
              <th scope="col" style={{ textAlign: "right" }}>Recaudo real</th>
              <th scope="col">Cumplimiento</th>
              <th scope="col" style={{ textAlign: "right" }}>Mora</th>
              <th scope="col" style={{ textAlign: "right" }}>Ind. cartera</th>
              <th scope="col"><span style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)" }}>Acciones</span></th>
            </tr>
          </thead>
          <tbody>
            {informes.length === 0 && <tr><td colSpan={7} className="muted" style={{ padding: 18 }}>Aún no hay informes registrados.</td></tr>}
            {visibles.map((i) => {
              const s = calcularResumen(i.cifras, i.separaciones, i.origen).subtotal;
              return (
                <tr key={i.id}>
                  <td><b>{nombrePeriodo(i.periodo)}</b><span className="cc-dias">{i.creado_por ?? "—"}</span></td>
                  <td><EstadoBadge informe={i} /></td>
                  <td className="num" style={{ textAlign: "right" }}>{COP.format(s.real)}</td>
                  <td><Cumplimiento valor={s.cumplimiento} /></td>
                  <td className="num" style={{ textAlign: "right" }}>{COP.format(s.mora)}</td>
                  <td className="num" style={{ textAlign: "right" }}>{pct(s.indicadorCartera, "—")}</td>
                  <td>
                    <button type="button" className="btn btn-sm btn-ghost"
                      aria-label={`Ver informe de ${nombrePeriodo(i.periodo)}`} onClick={() => onAbrir(i)}>
                      Ver
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      )}
    </div>
  );
}
