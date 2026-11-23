# Informe — Módulo de Transmisiones en Vivo (Live Commerce)

Fecha de actualización: 2026-11-23
Ámbito: módulo de transmisiones en vivo (vendedor / comprador / administrador) sobre el proyecto existente (Angular + Next.js + Supabase + LiveKit + Vercel). **No se reconstruyó nada**: se auditó y se corrigió sobre la estructura existente, sin eliminar protecciones (RLS/auth), sin inventar tablas/columnas y sin ocultar errores con `catch` que devuelvan éxito falso.

> **Aviso de estado:** en este documento, "corregido" significa **cambio aplicado en código**, no "verificado en producción". Los puntos marcados como *pendiente de verificación* **no** deben darse por resueltos hasta probarlos con LiveKit y Supabase reales (ver §7).

---

## 0. Estado actual (semáforo)

| # | Problema reportado | Prioridad | Acción | Verificado en runtime |
|---|---|---|---|---|
| C | `500` en `GET /api/transmisiones/[id]/productos` (lectura) | P3 | **Path de lectura sin bug**: con 0 filas devuelve `200` + `[]`. La vista se corrigió en la migración (**pendiente de aplicar**) | ❌ No — falta aplicar la migración, confirmar el log del 500 y probar |
| C2 | `500` al **guardar** productos (`PUT`) → `transmision_productos` vacía | P3 | **Corregido en código** (validación por `empresa_id` + `42703` en `mapErrorBD`) | ❌ No — falta probar en producción |
| B | `401` en `/token`, `/seguimiento`, `/api/mensajes-chat`, `/api/reacciones` | P1 | **Corregido en código** (renovación proactiva de token) | ❌ No |
| E | Chat atascado en "Cargando chat…" | P5 | **Corregido en código** (reset de estado) | ❌ No |
| A | `404` en detalle + dos UUID distintos | P2 | **Sin bug de código encontrado** — a verificar en runtime | ❌ No |
| D | LiveKit/WebRTC (`could not establish pc connection`, cambios de región) | P4 | **No modificado** (red/ICE) — a diagnosticar | ❌ No |

Única verificación automática ejecutada esta ronda: **`tsc` del frontend → Exit 0** (§3).

---

## 1. Causas raíz identificadas

### 1.1 — `500` en `GET /api/transmisiones/[id]/productos` (P3) — lectura

**Confirmado por inspección de código.** El endpoint ejecuta:

```ts
db.schema('public').from('transmision_productos_publico')
  .select('producto_id,orden,nombre,descripcion,precio,imagen,categoria,tag')
  .eq('transmision_id', id).order('orden').order('producto_id');
```

Con **0 filas y sin error** el handler devuelve `200` con `{ data: [] }` ([L79 del route.ts](file:///c:/Users/darli/clone/proyecto_angular_nextjs/nextjs/src/app/api/transmisiones/[id]/productos/route.ts#L79)). Es decir, **una transmisión sin productos ya se maneja correctamente**: no hay bug de código en el path de lectura.

**Hallazgo confirmado en Supabase (por el usuario):** la vista `transmision_productos_publico` existe; su definición usa columnas actuales; `SELECT * … LIMIT 1` responde sin error (0 filas); `SELECT COUNT(*) FROM transmision_productos` = 0; hay 11 transmisiones `finalizada` y 1 `en_vivo`; **no hay asociaciones** transmisión↔producto.

**Consecuencia:** con la vista válida, el `GET` **no debería** dar 500. La causa original —vista referenciando columnas **inexistentes** en `productos` (`p.imagen`/`p.categoria`/`p.tag`) → `42703 (undefined_column)` → `mapErrorBD` sin ese código → `default` → **500**— ya se corrigió en el archivo de migración ([bloque 4](file:///c:/Users/darli/clone/proyecto_angular_nextjs/nextjs/supabase/migrations/20261116120000_transmision_productos.sql#L142-L164)). Esquema real de `public.productos`: `id, empresa_id, nombre, descripcion, categoria_id, subcategoria, precio, moneda, imagenes (jsonb), condicion, stock, garantia, entrega, etiquetas (text[]), estado_publicacion, fecha_publicacion, fecha_actualizacion`.

**Falta por confirmar (no se da por resuelto):** como la migración **aún no está aplicada** (§5), si el 500 persistiera, la causa más probable al día de hoy sería una **caché de esquema de PostgREST desactualizada** (PostgREST devuelve `PGRST205` —"Could not find the table … in the schema cache"—, que **no** es `42P01` y por tanto cae en `default` → 500; se resuelve recargando la caché o redeploy), o bien una vista desplegada con columnas de salida distintas de las 8 que espera el `SELECT`. Para cerrarlo hace falta el **código exacto del error en los logs de Vercel** (`Error consultando productos de la transmisión: { code, message }`) y una llamada real al endpoint.

> El `SELECT` de la API ya coincide con las columnas resultantes de la vista, por lo que el path de lectura **no requirió cambios**.

### 1.2 — `401` en endpoints autenticados (P1)

Endpoints afectados: `POST /api/transmisiones/[id]/token`, `GET/POST/DELETE /api/transmisiones/[id]/seguimiento`, `GET/POST /api/mensajes-chat`, `GET/POST/DELETE /api/reacciones`. Todos usan `requireUser(request)` (exige `Authorization: Bearer <access_token>`; sin token o token inválido → `401`).

El componente [live.ts](file:///c:/Users/darli/clone/proyecto_angular_nextjs/Angular/frontend/src/app/pages/live/live.ts) lanzaba la tanda de consultas "por usuario" **sin comprobar la vigencia del token**. Como `AuthService.sesionUtilizable` da por válida una sesión con **access_token caducado + refresh_token presente**, la primera tanda salía con un `Bearer` vencido → `401` → se dependía por completo del reintento del interceptor (que genera precisamente esos `401` visibles en consola/red antes de reintentar).

**Solución (aplicada):** renovar el token **antes** de lanzar la tanda (y antes de pedir el token de LiveKit), usando el mecanismo `ensureFreshToken()` que ya se usaba en `dashboard.ts` y `admin-usuarios.ts`. El interceptor sigue cubriendo cualquier `401` puntual.

### 1.3 — Chat atascado en "Cargando chat…" (P5)

En [live.html](file:///c:/Users/darli/clone/proyecto_angular_nextjs/Angular/frontend/src/app/pages/live/live.html) el texto "Cargando chat…" sólo aparece si `chatCargando()` es `true` y `mensajes()` está vacío. `cargarTodo()` reiniciaba `mensajes` y `chatError` pero **no** `chatCargando`. Como `cargarMensajes()` tiene la guarda `if (this.chatCargando()) return;` y el sondeo exige `!chatCargando()`, una bandera que quedara en `true` (p. ej. al cambiar de transmisión con una petición en vuelo) **bloqueaba el chat de forma permanente**.

**Solución (aplicada):** resetear `chatCargando` al iniciar cada carga.

### 1.4 — `404` en detalle + dos UUID distintos (P2) — sin bug de código encontrado

- No existe en el repositorio ningún literal con esos UUID (`91bac603…` / `9684cd3a…`): son **datos de runtime** (dos transmisiones distintas).
- No se encontró error de propagación de id: `crear-live` navega a `/live/{data.id}` y `cargarTodo(id)` usa ese mismo id de forma consistente en `getById`, `cargarAnfitrion`, `cargarRecomendados`, `cargarProductos`, `cargarMensajes`, `cargarEstadoLike` y `cargarEstadoSeguimiento`.
- El `404` de detalle es **por diseño** de RLS: la lectura pública sólo expone transmisiones `en_vivo` (el propietario ve las suyas en cualquier estado). Un enlace a un live ya finalizado produce `404` legítimo y la UI muestra "Esta transmisión no está en vivo".

**Pendiente:** confirmar en runtime cuál es el id correcto de cada caso (ver §7, PRUEBA 7). No se aplicó ningún cambio especulativo.

### 1.5 — LiveKit/WebRTC (P4) — no modificado

Errores reportados: `Initial connection failed with ConnectionError: could not establish pc connection`, `could not createOffer with closed peer connection`, `WebSocket connection is closed`, `room connection has timed out (signal)` y selección de regiones (`oqueretaro1a`, `oashburn1b`, `ochicago1a`).

Evaluación: token y grants son correctos (`canPublish` según rol, `canSubscribe: true`); el cambio de regiones es la selección automática de borde de LiveKit Cloud (implica que `LIVEKIT_URL` apunta al endpoint de proyecto, no a una región fija). `could not establish pc connection` corresponde a ICE/red (UDP bloqueado por firewall corporativo, VPN, etc.), no a un bug de código. **No se cambió ninguna región** (indicación expresa del encargo).

**Pendiente:** diagnóstico en la red real de las dos máquinas (ver §7, PRUEBA 8).

### 1.6 — `PUT /api/transmisiones/[id]/productos` → 500 y tabla `transmision_productos` vacía (P3) — **problema adicional**, separado del 500 del GET

La escritura de productos promocionados (el anfitrión pulsa *Guardar productos*) contiene un bug real, **confirmado por inspección de código**, distinto del 500 de lectura:

```ts
.from('productos').select('id').eq('vendedor_id', auth.usuario.id).in('id', ids)
```

`vendedor_id` **no existe** en la tabla base `public.productos`: sólo existe en la vista `productos_tienda`, donde se **deriva** de `perfiles_empresariales.usuario_id` (ver [20261109120000_productos_vendedor_publicacion.sql L105](file:///c:/Users/darli/clone/proyecto_angular_nextjs/nextjs/supabase/migrations/20261109120000_productos_vendedor_publicacion.sql#L105)). La tabla base usa `empresa_id`. PostgREST responde `42703 (undefined_column)` y `mapErrorBD` no lo contemplaba → `default` → **500 en el PUT** siempre que se guarda una selección **no vacía** (la verificación está tras `if (ids.length > 0)`).

**Por qué la tabla está vacía:** este `PUT` es el **único** camino de escritura de `transmision_productos` (verificado: no hay otro `insert` en el repositorio). Si el guardado no vacío siempre falla con 500, **nunca se insertan filas** → `COUNT(*) = 0`, coherente con el hallazgo del usuario. Guardar una selección *vacía* sí devuelve 200 (omite la verificación y no inserta), pero no crea asociaciones.

**Coherencia de contratos (tarea 4 y 5):**
- **Frontend → PUT:** `guardarProductosTransmision(id, string[])` envía `PUT ${apiUrl}/${id}/productos` con body `{ productos: string[] }` — coincide con el endpoint. `transmision_id` va en la URL y los `producto_id` en el body.
- **Origen de los ids:** el propio catálogo del anfitrión se carga con `getProductos({ vendedorId: usuarioId })`, que consulta la **vista `productos_tienda`** (donde `vendedor_id` sí existe) → los ids son `productos.id` reales (UUID). El frontend **envía bien** ambos identificadores.
- **Lectura:** `ProductoPromocionado` (TS) = `SELECT_PRODUCTOS` (API) = columnas de salida de la vista → **sin desajuste**. El único desajuste es el del PUT (`vendedor_id` sobre la tabla base).

**Corrección aplicada (mínima):**
1. En el PUT: resolver el perfil empresarial del usuario (`perfiles_empresariales.usuario_id → id`) y validar los productos con `.eq('empresa_id', empresa.id)`, replicando el patrón ya usado en [`/api/productos/route.ts`](file:///c:/Users/darli/clone/proyecto_angular_nextjs/nextjs/src/app/api/productos/route.ts) (`getEmpresaVendedora`). Si la cuenta no tiene perfil empresarial → `409`.
2. `mapErrorBD` ahora mapea `42703` explícitamente (`500` con mensaje diagnóstico) en lugar de caer en el genérico, para detectar futuras desincronizaciones de esquema.

---

## 2. Correcciones realizadas y archivos modificados

Archivos modificados **en esta ronda**:

| Archivo | Cambio | Detalle |
|---|---|---|
| [Angular/frontend/src/app/pages/live/live.ts](file:///c:/Users/darli/clone/proyecto_angular_nextjs/Angular/frontend/src/app/pages/live/live.ts#L262-L380) | Reset de estado + renovación proactiva de token | (1) `cargarTodo()` ahora también hace `chatCargando.set(false)` (línea [274](file:///c:/Users/darli/clone/proyecto_angular_nextjs/Angular/frontend/src/app/pages/live/live.ts#L274)). (2) Nuevo método `cargarDatosDeSesion(id)` (líneas [354-380](file:///c:/Users/darli/clone/proyecto_angular_nextjs/Angular/frontend/src/app/pages/live/live.ts#L354-L380)) que hace `await auth.ensureFreshToken()` antes de `cargarMensajes`/`cargarEstadoLike`/`cargarEstadoSeguimiento`; si no hay token válido ni refresh utilizable, muestra el aviso de sesión sin encadenar `401`. (3) `conectarLiveKit()` renueva el token antes de pedir el token de LiveKit ([1071-1079](file:///c:/Users/darli/clone/proyecto_angular_nextjs/Angular/frontend/src/app/pages/live/live.ts#L1071-L1079)). |
| [nextjs/supabase/migrations/20261116120000_transmision_productos.sql](file:///c:/Users/darli/clone/proyecto_angular_nextjs/nextjs/supabase/migrations/20261116120000_transmision_productos.sql#L142-L164) | Vista pública de productos promocionados | Bloque 4 reescrito: `imagen`/`categoria`/`tag` se **derivan** del esquema real (`imagenes ->> 0`, `categorias.nombre`, `to_jsonb(etiquetas) ->> 0`). Se documenta la causa en comentarios. **Migración todavía no aplicada en Supabase** (§5). |
| [nextjs/src/app/api/transmisiones/[id]/productos/route.ts](file:///c:/Users/darli/clone/proyecto_angular_nextjs/nextjs/src/app/api/transmisiones/[id]/productos/route.ts#L153-L186) | `PUT`: validación de propiedad de productos | Se sustituye `.eq('vendedor_id', auth.usuario.id)` sobre la **tabla base** `productos` (columna inexistente → `42703` → 500) por la resolución del perfil empresarial (`perfiles_empresariales.usuario_id → id`) y `.eq('empresa_id', empresa.id)`. Si no hay perfil → `409`. **500 al guardar corregido en código**, sin verificar en producción. |
| [nextjs/src/lib/api/http.ts](file:///c:/Users/darli/clone/proyecto_angular_nextjs/nextjs/src/lib/api/http.ts#L227-L232) | `mapErrorBD`: nuevo caso `42703` | `42703 (undefined_column)` se mapea explícitamente a `500` con mensaje diagnóstico (`"La consulta referencia una columna inexistente en la base de datos."`) en lugar de caer en `default`. No cambia el comportamiento de los códigos ya contemplados. |

Archivos relevantes que se auditaron y **no** requirieron cambios (contratos consistentes):
`nextjs/src/app/api/transmisiones/[id]/token/route.ts`, `nextjs/src/app/api/mensajes-chat/route.ts`, `nextjs/src/app/api/reacciones/route.ts`, `nextjs/src/app/api/transmisiones/[id]/seguimiento/route.ts`, `nextjs/src/lib/livekit/server.ts`, `Angular/.../services/transmisiones.service.ts`, `Angular/.../services/mensajes-chat.service.ts`, `Angular/.../services/auth.service.ts`, `Angular/.../interceptors/auth.interceptor.ts`.

**No se modificó ninguna otra funcionalidad.**

---

## 3. Pruebas ejecutadas y resultados

Ejecutadas **esta ronda** (entorno local Windows, Node v22.21.0):

| Prueba | Comando | Resultado |
|---|---|---|
| Tipos del frontend Angular | `npx tsc -p tsconfig.app.json --noEmit` (en `Angular/frontend`) | ✅ **Exit 0** — sin errores. Confirma que `live.ts` compila con los cambios. |
| Suite unitaria Angular | `npx vitest run` | ⚠️ **No ejecutable aquí**: los 21 archivos de test fallan con `describe is not defined`. Es un problema de configuración del runner al invocar `vitest` directamente (los globals sólo los inyecta el builder de Angular). **No es un fallo del código cambiado.** |
| Build de producción Angular | `npm run build` (en `Angular/frontend`) | ⛔ **Bloqueado por el entorno**: el CLI exige Node `^22.22.3 \|\| ^24.15.0 \|\| >=26.0.0` y el equipo tiene `v22.21.0`. **No es un fallo de código** (tsc pasa). Ver §6. |
| Verificación de tipos del backend Next.js | `npx tsc --noEmit -p tsconfig.json` (en `nextjs`) | ✅ **Sin errores en los archivos cambiados** (`route.ts`, `http.ts`). El único error reportado es preexistente y ajeno: `src/lib/resend.ts(1,24): Cannot find module 'resend'` (dependencia no instalada). |
| Build de producción Next.js | `npm run build` (en `nextjs`) | ⏸️ **No ejecutado esta ronda** — bloqueado por la misma dependencia `resend` no instalada; no es un fallo de los archivos cambiados. |
| Pruebas funcionales con anfitrión + espectador | manual (2 navegadores) | ⏸️ **No ejecutadas** — requieren LiveKit y Supabase reales. Guía en §7. |

### Comprobación de los archivos modificados
- **`live.ts`**: compila sin errores (`tsc` Exit 0); `cargarDatosDeSesion` es `await`-eada de forma no bloqueante (`void`, consistente con el resto del componente); los `return` dentro de `try` en `conectarLiveKit` pasan por el `finally` existente (que libera `conectandoLiveKit`). ✔
- **`20261116120000_transmision_productos.sql`**: sintaxis revisada; `categorias`/`productos`/`transmisiones` existen con las columnas y tipos usados; `left join` a `categorias` evita perder filas si `categoria_id` fuese nulo; estructura `create or replace view` + `grant/revoke` coherente. ✔ (Se valida también al aplicarla, §5.)
- **`productos/route.ts` (PUT)**: el `tsc` del backend no reporta errores en este archivo; `perfiles_empresariales` es la misma fuente que usa `/api/productos/route.ts`; el filtro final sigue acotando a productos del propio `empresa_id`, de modo que un producto ajeno sigue siendo rechazado con `403`. ✔ (Comportamiento a confirmar en producción.)
- **`http.ts`**: el nuevo `case '42703'` es aditivo; no altera los códigos ya mapeados ni la rama `default`. ✔

---

## 4. Problemas pendientes de verificar

Marcados explícitamente como **no resueltos** hasta la prueba real:

1. **`500` de productos (P3):** el path de **lectura** no tiene bug (0 filas → `200` + `[]`); la vista se corrigió en el archivo de migración pero **no está aplicada** (§5). El **`PUT`/guardado** sí tenía un bug real (`vendedor_id` sobre la tabla base), **corregido en código** pero **no verificado** en producción. Falta además confirmar en logs el código exacto del 500 de lectura si persistiera.
2. **`401` (P1):** corregido en código, pero **no verificado** con una sesión real caducada.
3. **Chat "Cargando…" (P5):** corregido en código, pero **no verificado** end-to-end (envío/recepción en tiempo real).
4. **`404` / dos UUID (P2):** sin bug de código; **falta confirmar en runtime** cuál es el id correcto.
5. **LiveKit/WebRTC (P4):** sin cambios; **falta diagnosticar** la red de las dos máquinas.
6. **`CRON_SECRET`** definido en Vercel (activa el cron de limpieza de huérfanas).
7. **`mapErrorBD`**: el mapeo de `42703` **ya se añadió** (ver §2). Queda pendiente el mapeo de otras desincronizaciones de esquema (`PGRST205`, caché de PostgREST), que hoy seguirían cayendo en `default` (500 genérico).
8. **`ng build` / `ng test`** requieren Node ≥ 22.22.3 (§6). El `tsc` del backend Next.js está bloqueado sólo por la dependencia `resend` no instalada.

---

## 5. Migración SQL pendiente de aplicar en Supabase

**Archivo:** [`nextjs/supabase/migrations/20261116120000_transmision_productos.sql`](file:///c:/Users/darli/clone/proyecto_angular_nextjs/nextjs/supabase/migrations/20261116120000_transmision_productos.sql)

Contenido y garantías:
- Tabla de relación N:N `public.transmision_productos` (`transmision_id uuid` → `transmisiones.id`, `producto_id uuid` → `productos.id`, `orden`, `created_at`; PK compuesta). **No elimina ni duplica** nada.
- RLS habilitada; políticas propias: lectura (transmisión `en_vivo` o anfitrión), inserción y borrado sólo para el anfitrión.
- `GRANT` **por columna** a `authenticated` (no `GRANT ALL`); `revoke all … from anon`.
- Vista `public.transmision_productos_publico` (`security_invoker = false`) con el detalle derivado (bloque 4).
- Incluye consultas de verificación de sólo lectura en el bloque 5.

**Cómo aplicarla (manual, no automática):**
- **Opción A — Panel de Supabase → SQL Editor:** pegar el contenido completo del archivo y *Run*.
- **Opción B — Supabase CLI (proyecto enlazado):**
  ```powershell
  cd nextjs
  supabase db push
  ```

**Verificación tras aplicar** (en SQL Editor):
```sql
-- La vista responde sin error y devuelve las columnas esperadas
select producto_id, orden, nombre, descripcion, precio, imagen, categoria, tag
from public.transmision_productos_publico limit 5;

-- Políticas creadas
select policyname, cmd from pg_policies
where schemaname = 'public' and tablename = 'transmision_productos' order by cmd;
```

---

## 6. Requisitos de Node.js para ejecutar correctamente los builds

Requisitos reales leídos de `node_modules`:

| Herramienta | `engines.node` | Estado local |
|---|---|---|
| Angular CLI (`@angular/cli`) | `^22.22.3 \|\| ^24.15.0 \|\| >=26.0.0` | ❌ `v22.21.0` → **bloquea `ng build` / `ng test`** |
| Next.js 16 | `>=20.9.0` | ✅ compatible |

**Acción:** actualizar Node a `22.22.3` o superior (recomendado **24 LTS**). Ejemplos:
- `nvm-windows`: `nvm install 24.15.0` y `nvm use 24.15.0`
- `fnm`: `fnm install 24.15.0` y `fnm use 24.15.0`
- Instalador oficial: https://nodejs.org

Tras actualizar, comprobar con `node -v` (debe ser ≥ 22.22.3).

---

## 7. Procedimiento para probar con dos usuarios independientes (anfitrión + espectador)

**Preparación (una sola vez):**
1. Aplica la migración SQL (§5).
2. Configura en el backend las variables `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` (y `SUPABASE_*`, `CRON_SECRET`). En Vercel: *Settings → Environment Variables* (Production y Preview, **sin** prefijo `NEXT_PUBLIC_`) y luego *Redeploy*. En local: `.env.local`.
3. Actualiza Node a ≥ 22.22.3 (§6).
4. Levanta backend y frontend:
   ```powershell
   # Terminal 1 — backend
   cd nextjs ; npm run dev
   # Terminal 2 — frontend
   cd Angular/frontend ; npm start
   ```
5. Usa **dos navegadores distintos** o una ventana normal + una de incógnito, con **dos cuentas diferentes**.

**PRUEBA 1 — Inicio (anfitrión/vendedor):** inicia sesión como vendedor → crea un en vivo → en la sala pulsa *Iniciar transmisión* y concede cámara/micrófono → debe conectar a LiveKit (badge *EN VIVO* y vista previa). El estado pasa a `en_vivo`.

**PRUEBA 2 — Acceso (espectador/comprador):** en el segundo navegador inicia sesión como comprador → lista de en vivos → entra a la transmisión activa → debe **ver y oír** al vendedor.

**PRUEBA 3 — Productos promocionados (P3):** con el vendedor, abre el selector, marca productos y guarda → en la pestaña de red el `PUT /api/transmisiones/[id]/productos` debe responder **200** (antes 500 por `vendedor_id` sobre la tabla base) y `transmision_productos` debe dejar de estar vacía. Luego el comprador debe ver la tarjeta del producto (nombre, precio, imagen, categoría) y `GET /api/transmisiones/[id]/productos` debe responder **200** (no 500). Verifica también que una transmisión **sin** productos devuelve **200** con `data: []`.

**PRUEBA 4 — Chat en tiempo real (P5):** ambos escriben → cada uno ve los mensajes del otro sin recargar. Verifica que **no** se queda en "Cargando chat…" y que los mensajes históricos se cargan al entrar.

**PRUEBA 5 — Autenticación (P1):** estando logueado, provoca que el `access_token` caduque (o bórralo del `localStorage` dejando `lm_refresh`) y recarga la página del live → las peticiones deben salir **sin `401`** (renovación proactiva) y el chat/me gusta/seguimiento deben funcionar. Comprueba en la pestaña de red que `/token`, `/seguimiento`, `/api/mensajes-chat` y `/api/reacciones` responden 200.

**PRUEBA 6 — Permisos:** como comprador, intenta publicar (mic/cámara/pantalla): la UI no lo ofrece y, aunque se manipule la petición al endpoint de token, el backend emite `canPublish:false`.

**PRUEBA 7 — Consistencia de id / cierre (P2):** copia la URL del live en curso, finalízalo desde el vendedor y recarga esa URL en el navegador del comprador → debe mostrarse "Esta transmisión no está en vivo" (404 de detalle por diseño de RLS) **sin** que aparezcan dos ids distintos en las llamadas. Si aparecen dos ids, anota la URL exacta y el id que devuelve `getAll` para localizar el origen.

**PRUEBA 8 — LiveKit/reconexión (P4):** corta la red del comprador unos segundos → el cliente debe reconectarse; si aparece `could not establish pc connection`, revisa firewall/VPN (UDP 50000-60000) y prueba en otra red.

**PRUEBA 9 — Errores:** quita `LIVEKIT_API_SECRET` → `/token` responde `503` con `variablesFaltantes:["LIVEKIT_API_SECRET"]`; deniega permiso de cámara/micrófono → mensaje claro; cierra el navegador del vendedor sin finalizar → el cron (≤ 5 min) marca `finalizada`.

---

## 8. Comandos para continuar

```powershell
# 0) REQUISITO: Node >= 22.22.3 (recomendado 24 LTS)
node -v

# 1) Frontend: verificación de tipos (rápida, ya en verde)
cd Angular/frontend
npx tsc -p tsconfig.app.json --noEmit

# 2) Frontend: build de producción (requiere Node >= 22.22.3)
npm run build

# 3) Frontend: servidor de desarrollo
npm start

# 4) Backend: servidor de desarrollo
cd ..\..\nextjs
npm run dev

# 5) Backend: build de producción
npm run build

# 6) Migración SQL: aplicar (requiere CLI enlazada) o usar el SQL Editor de Supabase
cd supabase
supabase db push
```

**Variables de entorno obligatorias del backend:** `SUPABASE_URL`, `SUPABASE_ANON_KEY` (o `SUPABASE_PUBLISHABLE_KEY`), `SUPABASE_SERVICE_ROLE_KEY`, `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `NEXT_PUBLIC_ANGULAR_URL`, `CRON_SECRET`. (`LIVEKIT_API_SECRET` y `SUPABASE_SERVICE_ROLE_KEY` son secretos: sólo servidor, nunca `NEXT_PUBLIC_`.) Plantilla en [.env.example](file:///c:/Users/darli/clone/proyecto_angular_nextjs/nextjs/.env.example).

Generar `CRON_SECRET`:
```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

---

## 9. Resumen

- **Corregido en código (sin verificar en producción):**
  - `500` de productos → **dos frentes**: (a) vista `transmision_productos_publico` alineada al esquema real (migración pendiente de aplicar); (b) **`PUT` de guardado** ya no filtra por `vendedor_id` sobre la tabla base, sino por `empresa_id` del perfil empresarial — esto es lo que impedía poblar `transmision_productos`.
  - `mapErrorBD` → nuevo mapeo explícito de `42703` (undefined_column).
  - `401` → renovación proactiva del token antes de las consultas "por usuario".
  - Chat "Cargando…" → reset de la bandera `chatCargando` al recargar la transmisión.
- **Sin cambios / a verificar:** `404` y dos UUID (P2, sin bug de código encontrado) y LiveKit/WebRTC (P4, red/ICE).
- **Validado realmente esta ronda:** `tsc` del frontend Angular (**Exit 0**) y `tsc` del backend Next.js (sin errores en los archivos cambiados; único error, preexistente: dependencia `resend` no instalada). La suite `vitest` no es ejecutable en este entorno por configuración del runner.
- **Pendiente de tu lado:** aplicar la migración en Supabase, configurar LiveKit/`CRON_SECRET` e instalar `resend`, actualizar Node a ≥ 22.22.3 y ejecutar las pruebas funcionales de §7.

No se ha hecho `commit` ni `push`.
