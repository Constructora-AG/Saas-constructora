---
name: red-green-proof
description: Demuestra que un error existe y que quedó corregido. Comprueba la causa, escribe una prueba que FALLA con el código actual, aplica el arreglo, la ve pasar y luego deshace el arreglo para confirmar que vuelve a fallar. Úsala al corregir cualquier error, investigar un incidente, revisar si una prueba de regresión sirve de algo, o cuando pidan «agrega pruebas que detecten el error», «demuestra el error» o «¿esa prueba sirve?». Sin argumentos toma el error de la conversación.
---

# Rojo, verde, rojo

Un error no está corregido porque las pruebas pasen. Está corregido cuando una prueba **falla sin el arreglo y pasa con él**, y
viste las dos cosas.

Complementa [Next.js](../../instructions/nextjs.instructions.md) (la lógica va en `lib/`, las pruebas en `tests/<modulo>/` con
`node --test`) y [seguridad](../../instructions/security.instructions.md).

## Elegir el error

- **Con argumento**, ese es el error.
- **Sin argumento**, tómalo de la conversación, en este orden: un error identificado sin corregir; un arreglo aplicado sin
  prueba que haya fallado; una prueba que nadie vio fallar; algo que quedó como «pendiente».
- Dilo en una línea y empieza. Pregunta solo si hay dos igual de importantes.
- Si son varios, uno a la vez: cada uno necesita su propio rojo.

## El ciclo

No te saltes el paso 1 ni el 4.

### 1. Comprueba la causa

Antes de escribir la prueba, di qué tienes:

- **Comprobado:** leí el valor, ejecuté el código o vi el registro.
- **Deducido:** encaja con lo que se ve, pero no lo confirmé.
- **Desconocido:** falta información. Di cuál la resolvería.

En este proyecto:

- **¿Será deliberado?** Revisa `CARTERA.md`, `MARKETING.md`, `SMARTHOME_API.md`, `GUIA_IMPLEMENTACION.md` (sus secciones de
  pendientes), `docs/` y `git log -S '<línea exacta>'`. Muchas rarezas son reglas de negocio de cartera o recaudo, o
  replican lo que devuelve Smarthome (por ejemplo, proyectos sin `projectCode`). Si es una regla de negocio, pregunta antes de
  cambiarla.
- **`.env.local` apunta a producción** (Supabase y Smarthome). Para comprobar, solo lecturas, con conteos en lugar de datos
  personales de clientes. Nunca llames a una ruta de sincronización ni a un endpoint de Smarthome que escriba.
- **Busca la definición vigente** de la tabla, función o política SQL entre todos los archivos de `supabase/`: varios archivos
  redefinen lo mismo (`schema.sql`, `roles.sql`, `usuarios.sql`…), y la que manda es la última que se aplicó.

### 2. Escribe la prueba y mírala fallar

```bash
npm test -- tests/<modulo>/mi-regla.test.ts
```

- Debe fallar con el código **tal como está**, por el motivo esperado. Un error de importación o de tipos no cuenta.
- Guarda la línea del fallo: es la evidencia.
- Comprueba lo que le importa al usuario (qué saldo, cuántos días de mora, qué estado de prefactura, qué código HTTP y mensaje),
  no que se llamó a una función.

Patrones que ya existen:

| Caso | Ejemplo |
|---|---|
| Cálculo puro de `lib/` | `tests/cartera/informes.test.ts` |
| Lógica de un componente, exportada como función | `tests/components/input-monto.test.ts` |
| Route Handler con `mock.module` (autorización, Smarthome) | `tests/routes/leads-route.test.ts` |
| Permisos y variables de entorno | `tests/auth/servidor.test.ts`, `tests/auth/middleware.test.ts` |

### 3. Corrige

El menor cambio que haga pasar la prueba. Corre el **mismo** comando, sin tocar lo que la prueba exige.

### 4. Deshaz el arreglo y confirma el rojo

Hazlo en una copia, para no arriesgar los cambios sin guardar. No uses `git stash` ni `git restore` aquí: pueden llevarse
trabajo ajeno.

```bash
copia=$(mktemp -d)
cp -r app lib tests middleware.ts package.json tsconfig.json "$copia"/
ln -s "$PWD/node_modules" "$copia/node_modules"
# Deshaz SOLO el arreglo dentro de "$copia" y corre allí la misma prueba:
(cd "$copia" && npm test -- tests/<modulo>/mi-regla.test.ts)   # aquí DEBE fallar
rm -rf "$copia"
```

La copia no lleva `.env.local`, así que no puede tocar Supabase ni Smarthome. Si la prueba importa algo de otra carpeta
(`scripts/`, `public/`), cópiala también.

**Si sigue en verde, la prueba no sirve.** Reescríbela y repite. Suele pasar por dos motivos:

- **Recorre un camino vecino.** Todas las pruebas usaban el mismo periodo `YYYY-MM` y no detectaban el error en el cambio de
  año; o todos los datos cabían en una página y no se probaba la paginación de PostgREST (1000 filas).
- **El fallo simulado no es el real.** Un registro inexistente devuelve `{ data: null }`; un fallo de Supabase devuelve
  `{ error }`, y un fallo de red de Smarthome lanza una excepción.

Si el arreglo tiene varias partes, deshazlas una por una: cada una debe hacer fallar alguna prueba.

### 5. Corre todo

```bash
npx tsc --noEmit && npm test
```

Si el arreglo cambió rutas, configuración o la frontera Server/Client, corre también `npm run build`.

Si se rompe otra prueba, es un hallazgo: quizá guarda una decisión. No la cambies sin entenderla.

## Si no se puede lograr un rojo directo

| Opción | Cuándo | Condición |
|---|---|---|
| **Extraer y probar** | La regla está mezclada con Supabase, Smarthome o la pantalla | La preferida: función pura en `lib/<modulo>/` |
| **Prueba estructural** | No se puede ejecutar, pero la regla se ve en el código o el HTML | Decirlo en el encabezado |
| **Base desechable** | Funciones, políticas RLS y permisos SQL | Postgres en un contenedor con `--network none` y datos inventados (el proyecto ya tiene `pg`). Nunca producción |
| **Caracterización** | Se documenta lo que hace hoy, sin corregirlo | No llamarla prueba de regresión |

Lo que depende del navegador (foco, reinicio de formularios, sesión de Supabase) se comprueba en el navegador, y se dice que no
quedó automatizado.

## Informe

1. El error y su causa: comprobada, deducida o desconocida.
2. El fallo antes del arreglo, con la línea real.
3. El verde, y el rojo al deshacerlo.
4. El resultado de la suite completa y lo que no se pudo comprobar.

Si es un fallo de seguridad sin publicar, el detalle va en la conversación, no en commits ni documentos.

---

_Adaptada de `red-green-proof`, creada por RooAGI, del repositorio
[alirezarezvani/claude-skills](https://github.com/alirezarezvani/claude-skills), commit `40b19f3`. Licencia MIT: ver `LICENSE`.
Cambios: comandos de `npm` y `node --test`, rutas y ejemplos de Constructora Anaya Giraldo._
