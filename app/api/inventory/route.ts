import { NextRequest, NextResponse } from "next/server";
import { exigirCualquieraDeModulos, esRespuestaAutorizacion } from "@/lib/auth/servidor";
import { rest } from "@/lib/smarthome/client";

// GET /api/inventory?projectCode=3e7aa5be   -> unidades de un proyecto
// GET /api/inventory                         -> lista de proyectos
// Módulo «marketing» o «vendedores».

// projectCode va dentro de la ruta de Smarthome: con «/» o «..» llegaría a otros
// endpoints usando la ApiKey del servidor.
const CODIGO_PROYECTO = /^[A-Za-z0-9]{1,32}$/;

export async function GET(req: NextRequest) {
  const u = await exigirCualquieraDeModulos(["marketing", "vendedores"]);
  if (esRespuestaAutorizacion(u)) return u;

  const projectCode = req.nextUrl.searchParams.get("projectCode");
  if (projectCode !== null && !CODIGO_PROYECTO.test(projectCode)) {
    return NextResponse.json({ error: "projectCode inválido" }, { status: 400 });
  }
  try {
    const data = projectCode
      ? await rest.getUnits(projectCode)
      : await rest.getProjects();
    return NextResponse.json(data);
  } catch (err) {
    console.error("GET /api/inventory", err);
    return NextResponse.json({ error: "Error al consultar el inventario en Smarthome" }, { status: 502 });
  }
}
