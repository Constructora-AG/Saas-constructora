"use client";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { esModuloBase, type ContratoDinamico } from "@/lib/transporte/constants";
import { cargarContratos } from "@/lib/transporte/contratos";
import { IconHome, IconWallet, IconActivity, IconMessage, IconChart, IconMenu, IconBuilding, IconTruck, IconLogout, IconMegaphone, IconSettings, IconKey } from "./icons";
import { Burbuja } from "./asistente/Burbuja";
import { useUsuario, ROL_LABELS } from "@/lib/auth/useUsuario";
import { moduloDeRuta, puedeVer, rutaInicial } from "@/lib/auth/modulos";
import { EVENTO_INFORMES, pendientesDeUsuario, type PendientesInformes } from "@/lib/cartera/informes";

interface NavItem {
  href: string;
  label: string;
  icon: ReactNode;
  /** id del módulo en lib/auth/modulos.ts (controla visibilidad por rol). */
  modulo: string;
  /** Sub-módulos (se muestran anidados bajo el ítem). */
  children?: NavItem[];
  /** Botón «+» al lado del ítem (p. ej. crear un contrato nuevo en Proyecto Triple A). */
  accion?: { href: string; title: string; modulo: string };
}

/** Submódulo «Prefacturas» de un contrato (tercer nivel del menú). */
function subPrefacturas(base: string, modulo: string): NavItem {
  return { href: `${base}/prefacturas`, label: "Prefacturas", icon: null, modulo };
}

const NAV: { section: string; items: NavItem[] }[] = [
  {
    section: "Operación",
    items: [
      { href: "/", label: "Resumen", icon: <IconHome />, modulo: "resumen" },
      { href: "/cartera", label: "Cartera", icon: <IconWallet />, modulo: "cartera" },
      { href: "/cobranza", label: "Bitácora", icon: <IconMessage />, modulo: "bitacora" },
      { href: "/recaudo", label: "Recaudo", icon: <IconChart />, modulo: "recaudo" },
      { href: "/supervision", label: "Vendedores", icon: <IconActivity />, modulo: "vendedores" },
    ],
  },
  {
    section: "Comercial",
    items: [
      { href: "/marketing", label: "Marketing y leads", icon: <IconMegaphone />, modulo: "marketing" },
    ],
  },
  {
    section: "Finanzas",
    items: [
      {
        href: "/aaa", label: "Proyecto Triple A", icon: <IconBuilding />, modulo: "aaa",
        accion: { href: "/aaa/contratos", title: "Crear un contrato nuevo", modulo: "contratos" },
        children: [
          { href: "/aaa/consolidado", label: "Consolidado", icon: null, modulo: "aaa" },
          // Cada contrato tiene su propio módulo de prefacturas anidado.
          { href: "/aaa/contrato-alquiler", label: "Contrato de Alquiler", icon: <IconBuilding />, modulo: "alquiler", children: [subPrefacturas("/aaa/contrato-alquiler", "alquiler")] },
          { href: "/aaa/otro-si-emergencia", label: "Otro Sí / Emergencia", icon: <IconBuilding />, modulo: "emergencia", children: [subPrefacturas("/aaa/otro-si-emergencia", "emergencia")] },
          { href: "/aaa/transporte", label: "Transporte AAA", icon: <IconTruck />, modulo: "transporte", children: [subPrefacturas("/aaa/transporte", "transporte")] },
          { href: "/aaa/contrato-recoleccion", label: "Contrato de Recolección", icon: <IconTruck />, modulo: "recoleccion", children: [subPrefacturas("/aaa/contrato-recoleccion", "recoleccion")] },
        ],
      },
    ],
  },
  {
    section: "Administración",
    items: [
      { href: "/asistente", label: "Asistente IA", icon: <IconMessage />, modulo: "asistente" },
      { href: "/configuracion-ia", label: "Configuración IA", icon: <IconSettings />, modulo: "configuracion_ia" },
      { href: "/usuarios", label: "Usuarios y roles", icon: <IconActivity />, modulo: "usuarios" },
      { href: "/conector-mcp", label: "Conector Claude", icon: <IconKey />, modulo: "conector_mcp" },
    ],
  },
];

const TITLES: Record<string, string> = {
  "/": "Resumen general",
  "/cartera": "Cartera y cobranza",
  "/cobranza": "Bitácora de cobranza",
  "/recaudo": "Recaudo por proyecto",
  "/supervision": "Vendedores",
  "/marketing": "Marketing y gestión de leads",
  "/aaa/transporte": "Proyecto Triple A — Control Transporte AAA (Contrato IS No. 04-2026)",
  "/aaa/consolidado": "Proyecto Triple A — Consolidado",
  "/aaa/alquiler": "Proyecto Triple A — Contrato Alquiler (Old)",
  "/aaa/contrato-alquiler": "Proyecto Triple A — Contrato de Alquiler (Contrato N° 2026-003)",
  "/aaa/emergencia": "Proyecto Triple A — Otro Sí / Emergencia (Old)",
  "/aaa/otro-si-emergencia": "Proyecto Triple A — Otro Sí / Emergencia (Contrato N° 2026-060)",
  "/aaa/prefacturas": "Proyecto Triple A — Prefacturas",
  "/aaa/contrato-alquiler/prefacturas": "Proyecto Triple A — Contrato de Alquiler · Prefacturas",
  "/aaa/otro-si-emergencia/prefacturas": "Proyecto Triple A — Otro Sí / Emergencia · Prefacturas",
  "/aaa/transporte/prefacturas": "Proyecto Triple A — Transporte AAA · Prefacturas",
  "/aaa/contrato-recoleccion": "Proyecto Triple A — Contrato de Recolección (Contrato N° CW2239410)",
  "/aaa/contrato-recoleccion/prefacturas": "Proyecto Triple A — Contrato de Recolección · Prefacturas",
  "/aaa/contratos": "Proyecto Triple A — Contratos",
  "/aaa": "Proyecto Triple A",
  "/usuarios": "Usuarios y roles de la plataforma",
  "/asistente": "Asistente IA",
  "/configuracion-ia": "Configuración del Asistente IA",
  "/conector-mcp": "Conector Claude (MCP)",
};

export function AppShell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const { usuario, cargando, cerrarSesion } = useUsuario();
  const esPantallaAuth = path === "/login" || path === "/auth/establecer-contrasena" || path === "/auth/restablecer-contrasena";
  // Contratos creados desde la app: cada uno aparece en el menú de Proyecto Triple A.
  const [contratosApp, setContratosApp] = useState<ContratoDinamico[]>([]);
  useEffect(() => {
    if (esPantallaAuth) return;
    const cargar = () => { cargarContratos().then(setContratosApp).catch(() => undefined); };
    cargar();
    window.addEventListener("ag:contratos-cambiaron", cargar);
    return () => window.removeEventListener("ag:contratos-cambiaron", cargar);
  }, [esPantallaAuth, path]);

  // Informes mensuales de cartera pendientes (contador junto a «Cartera»):
  // Subgerencia ve los que esperan revisión; Operación, los que debe aprobar y enviar.
  const [pendCartera, setPendCartera] = useState<{ n: number; texto: string }>({ n: 0, texto: "" });
  const veCartera = puedeVer(usuario, "cartera");
  useEffect(() => {
    if (esPantallaAuth || !veCartera) { setPendCartera({ n: 0, texto: "" }); return; }
    let vivo = true;
    const cargar = () => {
      fetch("/api/cartera/informes?pendientes=1")
        .then((r) => (r.ok ? (r.json() as Promise<PendientesInformes>) : null))
        .then((p) => { if (vivo && p) setPendCartera(pendientesDeUsuario(p)); })
        // El contador es un aviso secundario: si falla, la página de Cartera muestra el detalle.
        .catch(() => undefined);
    };
    cargar();
    const alVolver = () => { if (document.visibilityState === "visible") cargar(); };
    window.addEventListener(EVENTO_INFORMES, cargar);
    document.addEventListener("visibilitychange", alVolver);
    return () => {
      vivo = false;
      window.removeEventListener(EVENTO_INFORMES, cargar);
      document.removeEventListener("visibilitychange", alVolver);
    };
  }, [esPantallaAuth, veCartera, path]);

  // Las pantallas de autenticación se pintan a pantalla completa, sin barra lateral ni topbar.
  if (esPantallaAuth) return <>{children}</>;

  const iniciales = usuario
    ? usuario.nombre
        .split(/\s+/)
        .map((w) => w[0])
        .slice(0, 2)
        .join("")
        .toUpperCase()
    : "AG";

  // "/aaa" es exacto para que no quede activo junto con "/aaa/transporte".
  const activeHref = (href: string) => (href === "/" ? path === href : path === href || path.startsWith(href + "/"));
  const currentTitle =
    Object.entries(TITLES).sort(([a], [b]) => b.length - a.length).find(([h]) => (h === "/" ? path === "/" : path.startsWith(h)))?.[1] ?? "Constructora Anaya Giraldo";

  return (
    <div className="app-shell">
      {open && <div className="sidebar-overlay" onClick={() => setOpen(false)} />}

      <aside className={`sidebar${open ? " open" : ""}`}>
        <div className="sidebar-brand">
          <span className="sidebar-logo">AG</span>
          <span className="sidebar-brand-text">
            <b>Anaya Giraldo</b>
            <small>Constructora</small>
          </span>
        </div>

        <nav className="sidebar-nav">
          {NAV.map((group) => ({
            ...group,
            items: group.items.map((i) => (i.href === "/aaa" && i.children
              ? { ...i, children: [...i.children, ...contratosApp.filter((c) => !esModuloBase(c.id)).map((c) => ({ href: `/aaa/contratos/${c.id}`, label: c.nombre, icon: null, modulo: "contratos", children: [subPrefacturas(`/aaa/contratos/${c.id}`, "contratos")] }))] }
              : i)),
          })).map((group) => ({
            ...group,
            items: group.items
              .map((i) => (i.children ? { ...i, children: i.children.filter((c) => puedeVer(usuario, c.modulo)) } : i))
              .filter((i) => (i.children ? i.children.length > 0 : puedeVer(usuario, i.modulo))),
          }))
            .filter((group) => group.items.length > 0)
            .map((group) => (
            <div key={group.section} className="nav-group">
              <div className="nav-group-title">{group.section}</div>
              {group.items.map((item) => (
                <div key={item.href}>
                  <div className="nav-item-row">
                    <a
                      href={item.children ? item.children[0].href : item.href}
                      onClick={() => setOpen(false)}
                      className={`nav-item${(item.children ? path.startsWith(item.href) && !(item.accion && activeHref(item.accion.href)) : activeHref(item.href)) ? " active" : ""}`}
                    >
                      <span className="nav-item-icon">{item.icon}</span>
                      {item.label}
                      {item.modulo === "cartera" && pendCartera.n > 0 && (
                        <>
                          <span className="nav-badge" aria-hidden="true" title={pendCartera.texto}>{pendCartera.n}</span>
                          <span className="sr-text">: {pendCartera.texto}</span>
                        </>
                      )}
                    </a>
                    {item.accion && puedeVer(usuario, item.accion.modulo) && (
                      <a
                        href={item.accion.href}
                        onClick={() => setOpen(false)}
                        className={`nav-item-add${path === item.accion.href ? " active" : ""}`}
                        title={item.accion.title}
                        aria-label={item.accion.title}
                      >
                        +
                      </a>
                    )}
                  </div>
                  {item.children && (
                    <div className="nav-sub">
                      {item.children.map((c) => (
                        <div key={c.href}>
                          <a
                            href={c.href}
                            onClick={() => setOpen(false)}
                            className={`nav-item nav-sub-item${activeHref(c.href) && !c.children?.some((g) => activeHref(g.href)) ? " active" : ""}`}
                          >
                            {c.label}
                          </a>
                          {c.children && (
                            <div className="nav-sub nav-sub-2">
                              {c.children.map((g) => (
                                <a
                                  key={g.href}
                                  href={g.href}
                                  onClick={() => setOpen(false)}
                                  className={`nav-item nav-sub-item${activeHref(g.href) ? " active" : ""}`}
                                >
                                  {g.label}
                                </a>
                              ))}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          ))}
        </nav>

        <div className="sidebar-foot">
          <span className="sidebar-foot-session">
            <span className="avatar">{iniciales}</span>
            <span className="sidebar-foot-text">
              <b>{usuario ? usuario.nombre : cargando ? "Cargando…" : "Sin sesión"}</b>
              <small>{usuario ? ROL_LABELS[usuario.rol] : "Panel operativo"}</small>
            </span>
          </span>
          {usuario && (
            <button className="sidebar-logout" title="Cerrar sesión" aria-label="Cerrar sesión" onClick={() => void cerrarSesion()}>
              <IconLogout />
            </button>
          )}
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          <button className="topbar-burger" aria-label={pendCartera.n > 0 ? `Menú (${pendCartera.texto})` : "Menú"} onClick={() => setOpen((v) => !v)}>
            <IconMenu />
            {pendCartera.n > 0 && <span className="topbar-burger-dot" aria-hidden="true" />}
          </button>
          <span className="topbar-title">{currentTitle}</span>
          <span className="topbar-spacer" />
          <span className="topbar-env"><span className="dot" style={{ background: "currentColor" }} /> Datos en vivo</span>
        </header>

        <div className="container">
          {(() => {
            const mod = moduloDeRuta(path);
            if (!usuario || !mod || puedeVer(usuario, mod.id)) return children;
            return (
              <div className="table-wrap" style={{ padding: 24 }}>
                <b>Acceso restringido.</b>{" "}
                <span className="muted">Tu rol ({ROL_LABELS[usuario.rol]}) no incluye el módulo «{mod.label}». Pide acceso al Super admin.</span>
                <div style={{ marginTop: 12 }}><a className="btn btn-ghost btn-sm" href={rutaInicial(usuario)}>Ir a mi inicio</a></div>
              </div>
            );
          })()}
        </div>
        {usuario && <Burbuja />}
      </div>
    </div>
  );
}
