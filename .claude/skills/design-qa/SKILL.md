---
name: design-qa
description: Revisa una pantalla de la plataforma (cartera, recaudo, marketing, AAA, transporte, usuarios…) antes de darla por terminada. Encuentra botones y enlaces que no hacen nada, textos sin terminar, estados que faltan (carga, vacío, error, enviando), poco contraste, foco invisible, controles muy pequeños y desbordes en móvil, medidos en el navegador real. Úsala después de crear o cambiar una página, un formulario o estilos, o cuando pidan «revisa la pantalla», «¿está lista?» o «¿se ve bien en celular?».
---

# Revisión de pantallas

Las pantallas se suelen revisar con datos, en un monitor grande y cuando todo sale bien. Esta revisión cubre lo demás.

**Revisa la construcción, no el gusto.** El azul institucional sobrio, la barra lateral oscura y los tokens de
`app/globals.css` son la identidad de Constructora Anaya Giraldo: no son un defecto ni se cambian aquí.

Complementa [interfaz web](../../instructions/web-ui.instructions.md), que dice cómo construir la interfaz.

## 1. Código

```bash
node .claude/skills/design-qa/scripts/revisar-codigo.mjs                 # todo app/
node .claude/skills/design-qa/scripts/revisar-codigo.mjs app/cartera     # solo lo que cambió
```

| Hallazgo | Gravedad | Qué hacer |
|---|---|---|
| `CONTROL_INERTE`, `ENLACE_MUERTO` | Bloquea | Conectar la acción o quitar el control |
| `TEXTO_PENDIENTE` | Bloquea | Escribir el texto definitivo |
| `FOCO_QUITADO` | Bloquea | Reemplazar el contorno, como `.input:focus` o `:focus-visible` en `globals.css` |
| `BOTON_SIN_ACCION` | Revisar | Confirmar que el `<form>` está en el componente que lo contiene |
| `DATO_DE_EJEMPLO`, `COLOR_FUERA_DEL_TEMA` | Aviso | Confirmar que es intencional; preferir `var(--…)` de `globals.css` |

Para permitir un caso, en la misma línea o en la anterior: `{/* design-qa: permitir BOTON_SIN_ACCION (el form está en
FormularioGestion) */}`. Sin motivo no se acepta.

## 2. Estados

Recorre cada parte de la pantalla y confirma, leyendo el código o viéndola, que existen sus estados. **Lo que no se comprobó, falta.**

| Parte | Estados (en negrita, los que bloquean) | Con qué se hace aquí |
|---|---|---|
| Lista o tabla | **carga**, **vacío**, **error**, con datos, textos largos | Estado `cargando` del hook y fila `className="muted"` («Cargando registros…»); `role="alert"` para el error |
| Formulario | **foco**, **error de validación**, **enviando**, guardado, **error del servidor** | `.campo-error` y `role="alert"`; `role="status"` para lo guardado; botón desactivado mientras `enviando`; `InputMonto` para pesos |
| Acción suelta | **foco**, desactivada, **en curso**, **falla**, confirmación | `ConfirmarEliminacion` para borrar (no `window.confirm`) |
| Página | **320 px**, escritorio, **sin el módulo** | paso 3; `useUsuario` en la UI y `exigirModulo` en la ruta API |

- **Vacío:** diga por qué y qué hacer. «Ningún registro coincide con el filtro» no es lo mismo que «Aún no hay registros».
- **Error:** qué pasó y qué hacer, con mensaje genérico (sin texto crudo de PostgREST ni de Smarthome). Lo que el usuario
  escribió se conserva.
- **Desactivado:** explique al lado por qué.
- **Sin permiso:** ocultar el botón es cosmético; confirme que la ruta API responde 403.
- **Textos largos:** pruebe con un cliente de cuatro palabras, $1.234.567.890 y una tabla con cientos de filas.

## 3. Navegador

Primero arranca la app **en modo demo**, que no usa datos de producción:

```bash
node .claude/skills/design-qa/scripts/dev-demo.mjs          # en otra terminal; --puerto 3000 por defecto
node .claude/skills/design-qa/scripts/revisar-pantalla.mjs /cartera
node .claude/skills/design-qa/scripts/revisar-pantalla.mjs /login
```

`dev-demo.mjs` reemplaza, solo para ese proceso, las credenciales de `.env.local` por valores de relleno: el middleware deja
pasar sin sesión, las pantallas usan los datos inventados de `lib/demo.ts` y Smarthome y el asistente no reciben llamadas.
`.env.local` no se toca.

El script abre la página a 320 y 1280 px, la recorre con la tecla Tab y mide. Solo entra a `localhost`.

**Con datos reales**, solo si la pantalla no tiene modo demo o el error depende de los datos:

```bash
npm run dev
node --env-file=.env.pruebas .claude/skills/design-qa/scripts/revisar-pantalla.mjs /cartera --ingresar
```

- `.env.pruebas` lleva `PRUEBAS_CORREO` y `PRUEBAS_CONTRASENA` de un usuario de pruebas (lo ignora `.gitignore`).
- **Los datos que se ven son de producción.** El script bloquea todo lo que no sea lectura, enmascara los textos y no guarda
  archivos. No agregue capturas con datos de clientes al repositorio.
- **`--ingresar` sí escribe en producción:** Supabase Auth registra el último acceso del usuario de pruebas. Úselo solo si la
  persona autorizó probar con ese usuario.
- Los módulos del usuario de pruebas limitan lo que se puede ver.

| Bloquea | Criterio WCAG 2.2 |
|---|---|
| `CONTRASTE` | 1.4.3: 4,5:1, o 3:1 en texto grande |
| `FOCO_INVISIBLE`, `FOCO_TAPADO` | 2.4.7 y 2.4.11 (la barra superior fija no debe tapar el foco) |
| `DESPLAZAMIENTO_HORIZONTAL` a 320 px | 1.4.10. Una tabla ancha se desplaza dentro de su contenedor, no con la página |
| `SIN_NOMBRE` | 4.1.2 |
| `CONTROL_PEQUENO` | 2.5.8: 24×24 px, o separado de los demás |

Se revisan a mano `SIN_TECLADO`, `TEXTO_CORTADO`, `CONTRASTE_SIN_MEDIR` (la barra lateral usa degradado) y
`FOCO_SIN_COMPROBAR`: **sin comprobar no es aprobado**.

Una excepción va en `.claude/skills/design-qa/excepciones.json`, con `ruta`, `id` (el selector que muestra el script), `clave` y
`motivo`. Sin motivo no se acepta.

El script ve la pantalla como carga. Para medir un error, un vacío o un panel abierto, hay que llevarla a ese estado y revisarla
aparte, o decir que no se midió.

Necesita Chromium; si no está en el `PATH`, indique su ruta en la variable `CHROMIUM`.

## 4. Informe

1. Qué bloquea, con archivo o selector, y qué se corrigió.
2. Estados que faltan.
3. Excepciones aceptadas y su motivo.
4. Lo que no se comprobó: lector de pantalla, otros navegadores, estados que no se abrieron, pantallas sin modo demo.

Corrige solo lo de la pantalla en la que se trabaja; lo demás, menciónalo. La pantalla está lista cuando nada bloquea. Esto no
certifica la accesibilidad: faltan las pruebas con lector de pantalla y con personas.

---

_Adaptada de `design-qa`, del repositorio [alirezarezvani/claude-skills](https://github.com/alirezarezvani/claude-skills), commit
`40b19f3`. Licencia MIT, © Alireza Rezvani: ver `LICENSE`. Cambios: scripts en Node sin dependencias, textos en español, tokens
de `app/globals.css`, modo demo sin datos de producción, datos enmascarados y sin reglas de estilo visual._
