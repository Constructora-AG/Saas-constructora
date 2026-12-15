// ════════════════════════════════════════════════════════════════════
// Middleware de autenticación de la plataforma (Supabase Auth, @supabase/ssr).
// Protege TODAS las rutas (páginas y /api) salvo /login, el callback de Auth
// y los assets estáticos (excluidos en `config.matcher`). Sin sesión:
//   · páginas → redirect a /login (con ?next= para volver tras entrar)
//   · /api    → 401 JSON (los sync con secret/cron de Vercel sí pasan;
//               cada ruta valida su CARTERA_SYNC_SECRET por su cuenta;
//               /api/mcp valida su propio MCP_TOKEN)
// Si Supabase NO está configurado (patrón supabaseConfigured de lib/demo),
// en desarrollo deja pasar todo (modo demo); en producción responde 503,
// porque las rutas siguen teniendo la service role y quedarían abiertas.
// ════════════════════════════════════════════════════════════════════

import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { syncAutorizado } from "@/lib/sync/auth";

function supabaseConfigured(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL &&
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY &&
      !process.env.NEXT_PUBLIC_SUPABASE_URL.includes("TU-PROYECTO"),
  );
}

export async function middleware(req: NextRequest) {
  if (!supabaseConfigured()) {
    if (process.env.NODE_ENV !== "production") return NextResponse.next(); // modo demo
    // Falla cerrada: una variable pública ausente o mal escrita en el despliegue
    // no puede convertir a cualquier visitante en el superadmin demo.
    console.error("Supabase sin configurar en producción: se rechazan las peticiones.");
    if (req.nextUrl.pathname.startsWith("/api/")) {
      return NextResponse.json({ error: "Servicio no disponible" }, { status: 503 });
    }
    return new NextResponse("La plataforma no está disponible en este momento. Contacta al administrador.", {
      status: 503,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  }

  // Supabase Auth consulta este template HTML sin una sesión de usuario.
  if (req.nextUrl.pathname === "/auth-emails/invite.html" || req.nextUrl.pathname === "/auth-emails/recovery.html") {
    return NextResponse.next();
  }

  // Supabase debe alcanzar esta ruta antes de que el código de invitación pueda establecer una sesión.
  if (req.nextUrl.pathname === "/auth/callback") return NextResponse.next();

  let res = NextResponse.next({ request: req });
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return req.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => req.cookies.set(name, value));
          res = NextResponse.next({ request: req });
          cookiesToSet.forEach(({ name, value, options }) => res.cookies.set(name, value, options));
        },
      },
    },
  );

  // IMPORTANTE (@supabase/ssr): getUser() valida y refresca la sesión.
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { pathname } = req.nextUrl;
  const esLogin = pathname === "/login" || pathname.startsWith("/login/");
  const esCallback = pathname === "/auth/callback";
  const esRecuperacion = pathname === "/api/usuarios/password-recovery";

  if (!user && !esLogin && !esCallback && !esRecuperacion) {
    if (pathname.startsWith("/api/")) {
      if (syncAutorizado(req)) return res;
      // Servidor MCP de solo lectura: valida su propio token (MCP_TOKEN) en la ruta.
      if (pathname === "/api/mcp") return res;
      return NextResponse.json({ error: "No autenticado" }, { status: 401 });
    }
    const url = req.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    if (pathname !== "/") url.searchParams.set("next", pathname);
    return NextResponse.redirect(url);
  }

  // Con sesión, /login redirige al inicio.
  if (user && esLogin) {
    const url = req.nextUrl.clone();
    url.pathname = "/";
    url.search = "";
    return NextResponse.redirect(url);
  }

  return res;
}

export const config = {
  // Todo menos assets estáticos de Next e imágenes/fuentes públicas.
  // OJO: los .html de /public (panel legado transporte-aaa.html) SÍ pasan
  // por aquí y quedan protegidos por la sesión.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|woff2?|ttf|txt|xml|css|map)$).*)"],
};
