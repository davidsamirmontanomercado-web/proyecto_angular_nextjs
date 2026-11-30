# Informe — Módulo de Transmisiones en Vivo (Live Commerce)

Fecha de actualización: 2026-11-30
Ámbito: módulo de transmisiones en vivo (vendedor / comprador / administrador) sobre el proyecto existente (Angular + Next.js + Supabase + LiveKit + Vercel). **No se reconstruyó nada**: se auditó y se corrigió sobre la estructura existente, sin eliminar protecciones (RLS/auth), sin inventar tablas/columnas, sin reemplazar LiveKit y sin ocultar errores con `catch` que devuelvan éxito falso.

> **Cambios de esta ronda (prioridad COMPRADOR / espectador):** se mantienen y confirman las correcciones previas (camara flotante PiP, `PUT` de productos con `empresa_id`, `mapErrorBD`/`42703`, token proactivo, chat). En esta ronda se ataca directamente la experiencia del espectador:
> 1. **Reconexión automática inteligente (máquina de estados + retroceso exponencial con variación aleatoria, acotada).** Antes, cuando LiveKit agotaba su propia reconexión, quedaba un botón manual "Reconectar" que el comprador tenía que pulsar (quejas 4–7). Ahora la app rehace la conexión sola (sala nueva + token nuevo), sin bucles infinitos y sin duplicar la lógica de LiveKit (sólo actúa **después** de que LiveKit agote su recuperación).
> 2. **Calidad/fluidez de video y consumo de ancho de banda:** se fijan opciones de `Room` (`adaptiveStream`, `dynacast`, `audioCaptureDefaults`, `publishDefaults.degradationPreference: 'balanced'`) para adaptar la calidad a la red y al tamaño real del reproductor (quejas 8–9).
> 3. **Diagnóstico/monitoreo del espectador** (`[synapse-live]`): tiempos hasta conectar / primera pista / primer fotograma, número de reconexiones y motivo de desconexión — **sin tokens, secretos ni datos personales**.
>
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
| D | LiveKit/WebRTC (`ping timeout`, `signal disconnected`, `reconnect disconnected`, cambios de región) | P1 | **Reconexión automática inteligente implementada en código** (máquina de estados, retroceso exponencial con jitter, acotada; sin botón manual en el primer fallo, sin reconexión infinita ni conexiones duplicadas). La capa de red/ICE **no** se modificó | ❌ No — falta diagnosticar la red real |
| D2 | **Comprador:** "Reconectando…" eterno, reconexión manual, video/audio intermitente | P1 | **Implementado**: recuperación controlada + `adaptiveStream`/`dynacast`/`degradationPreference` + diagnóstico `[synapse-live]` | ❌ No — requiere dos usuarios reales |
| F | **Nueva función:** compartir pantalla manteniendo la cámara (recuadro flotante PiP) | P1 | **Implementado en código** (anfitrión + espectador) | ❌ No — requiere dos usuarios reales |
| G | **Diagnóstico/monitoreo del espectador** (tiempos, reconexiones, motivo desconexión) | P2 | **Implementado en código** (`[synapse-live]`, sin datos sensibles) | ❌ No — falta leer la consola en una sesión real |

Verificaciones automáticas ejecutadas esta ronda (§3): **`tsc` frontend → Exit 0**, **`ngc` frontend (valida plantillas) → Exit 0**, **`tsc` backend → sin errores nuevos** (sólo el preexistente `resend`). `ng build` bloqueado por la versión de Node (§6).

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

### 1.5 — LiveKit/WebRTC: reconexión y desconexiones (P4)

Errores reportados: `ping timeout triggered`, `websocket connection closed: ping timeout`, `signal disconnected`, `WebSocket connection is closed before the connection is established`, `room connection has timed out (signal)`, `reconnect disconnected`; además `could not establish pc connection` y selección de regiones (`oqueretaro1a`, `oashburn1b`, `ochicago1a`).

**Evaluación (confirmado):**
- El token y los `grants` son correctos: `canPublish: rol === 'anfitrion'`, `canSubscribe: true`, `canPublishData: false` (ver [server.ts](file:///c:/Users/darli/clone/proyecto_angular_nextjs/nextjs/src/lib/livekit/server.ts)). El TTL del token es 15 min; el cliente entra con un token recién emitido por el backend, así que un `ping timeout` **no** proviene de un token caducado.
- `ping timeout` / `websocket connection closed` / `signal disconnected` son del **canal de señalización** (WebSocket) y corresponden a red: cortes momentáneos, suspensión de la pestaña, VPN/firewall o cambios de interfaz. `could not establish pc connection` es **ICE/WebRTC** (UDP bloqueado, NAT estricto).
- Los cambios de región (`oqu…`, `oas…`, `och…`) son la **selección automática de borde de LiveKit Cloud**: implican que `LIVEKIT_URL` apunta al endpoint de proyecto, no a una región fija. **No se cambió ninguna región** (indicación expresa del encargo).

**Cambios aplicados en el cliente (reconexión automática inteligente, sin automatismos peligrosos):**
- Un **único** `Room` y un **único** juego de listeners por conexión: `sincronizarLiveKit()` sale si ya hay `room` o si `conectandoLiveKit` está activo; la recuperación también se guarda con `if (this.room || this.conectandoLiveKit) return` → **nunca hay dos conexiones simultáneas** para el mismo participante.
- **Máquina de estados** del reproductor (`livekitEstado`): `inactivo → conectando → conectado`, con dos estados de fallo intermedio bien diferenciados:
  - `reconectando`: **LiveKit está recuperando por su cuenta** (evento `Reconnecting`). No se crea sala nueva; se deja actuar al SDK.
  - `recuperando`: **LiveKit agotó su reintento** (evento `Disconnected`, o fallo transitorio de conexión): la **app** rehace la conexión (sala nueva + token nuevo) de forma controlada.
  - `error`: sólo tras **agotar** los intentos acotados o ante un **fallo permanente** — aquí sí aparece el botón manual.
- **No se duplica la reconexión que ya da LiveKit:** la app **sólo** interviene cuando llega `Disconnected` (el SDK ya dejó de reintentar), cuando un intento de recuperación falla por causa transitoria, o cuando **falla la propia conexión inicial** por causa transitoria (red/ICE/timeout). Mientras el SDK reintenta (`Reconnecting`) no se hace nada.
- **La conexión inicial también se recupera sola:** si el primer `room.connect` falla por una causa transitoria (no `401/403/404/409/503`), el espectador ve "Recuperando la conexión…" y se entra al mismo retroceso acotado, en vez de quedar directamente en un error con botón manual. Si el fallo es permanente, se informa de inmediato con el mensaje concreto.
- **Sin bucles infinitos:** la recuperación está acotada a `RECONEXION_MAX_INTENTOS = 5`, con **retroceso exponencial** (`1000ms · 2^intento`, techo `15000ms`) más **±30 % de variación aleatoria** (jitter) para evitar reconexiones sincronizadas. Al agotarse, se detiene y se ofrece el botón manual.
- **Fallos permanentes**: `401/403/404/409` (sesión, permisos, transmisión cerrada o ya no en vivo) y `503` (el servidor no tiene credenciales de LiveKit: reintentar no lo arregla) **no** se reintentan: van directo a `error` (no se convierte un error real en "reintentando").
- **Reconciliación de pistas como fuente de verdad:** al conectar, al reconectar (`Reconnected`) y ante cualquier alta/baja de pista/participante se **relee el estado real** de la sala (`reconciliarPistasRemotas`), en vez de reenganchar a ciegas desde un evento puntual. Así el `<video>` del espectador refleja lo que el anfitrión publica aunque un evento se pierda o llegue fuera de orden (queja 3 y 8).
- Al reconectar, la cámara y el micrófono del anfitrión **no se detienen**.
- `alDesconectar` ignora la desconexión provocada por la propia app o posterior al cierre (`this.room !== room || finalizada()`): no se muestra "se perdió la conexión" al finalizar la transmisión ni al salir.
- **Calidad/fluidez (quejas 8–9):** el `Room` se crea con `adaptiveStream: true` (ajusta la resolución suscrita al tamaño real del `<video>` y **pausa** el flujo si el reproductor no está visible), `dynacast: true` (pausa capas que nadie consume → menos CPU/ancho), `audioCaptureDefaults` con cancelación de eco/supresión de ruido/ganancia automática, y `publishDefaults.degradationPreference: 'balanced'` (prioriza fluidez y calidad según la conexión en vez de forzar siempre resolución máxima).
- **Navegadores que bloquean el autoplay:** si el audio no puede reproducirse, se muestra "🔊 Activar sonido" (no se oculta el problema).

**Diagnóstico del espectador (queja 9 — "a veces funciona y otras falla"):** se registran hitos `[synapse-live]` en consola con `performance.now()`, **una vez por sesión** y **sin tokens/secretos/datos personales**:
- `conectado a la sala` → `{ rol, desdeIngresoMs }`
- `primera pista de video recibida` → `{ desdeIngresoMs }`
- `primer fotograma reproducido` (evento `playing` del `<video>`) → `{ desdeIngresoMs }`
- `desconexión detectada; iniciando recuperación` → `{ motivo }` (el `DisconnectReason` del SDK)
- `recuperación agotada` → `{ intentos }`

Con esto se puede medir en una sesión real **cuánto tarda** en conectarse, **cuántas veces** reconecta y **por qué** se cayó — exactamente lo pedido para el monitoreo.

**Pendiente:** diagnóstico en la red real de las dos máquinas (ver §7, PRUEBA 8 y PRUEBA 11). No se puede confirmar desde el código que la causa sea red; los logs de consola son compatibles con ICE/UDP bloqueado o cortes de red del equipo.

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

Diagnóstico en el `GET`: sigue registrándose `console.error('Error consultando productos de la transmisión:', error)` (código/mensaje de PostgREST). **No** se registran tokens ni claves: el objeto de error de PostgREST no contiene credenciales. Con este log se puede leer el código exacto del 500 en Vercel.

### 1.7 — Nueva funcionalidad: compartir pantalla **manteniendo** la cámara (recuadro flotante PiP) (P1)

**Estado previo (por inspección):** el componente **ya publicaba** una pista de pantalla con LiveKit (`setScreenShareEnabled`) sin tocar la cámara, es decir, la publicación simultánea cámara + pantalla ya existía en la lógica. Lo que **faltaba** era la **presentación**: al compartir, la cámara se **ocultaba** (`[class.oculto]="!camaraActiva() || pantallaCompartida()"`), incumpliendo el requisito "la cámara del vendedor debe aparecer superpuesta en una esquina".

**Lo implementado (capa de presentación, sin tocar la publicación):**

*Anfitrión (vista propia):*
- Contenedor `.camara-box.host-cam` que, por defecto, ocupa todo el escenario.
- Al compartir pantalla (`pantallaCompartida()`), ese mismo contenedor pasa a modo **PiP** (`.pip`): recuadro pequeño abajo-derecha, bordes redondeados y sombra, **superpuesto** sobre `#videoPantallaLocal` (la captura de pantalla, `z-index:2`).
- El `<video>` de la cámara **no se desmonta ni se detiene**: sigue publicado y visible en el recuadro. Si la cámara está apagada, el recuadro muestra un **avatar**.
- Dentro del recuadro: **nombre del vendedor** y etiqueta **"🖥️ Compartiendo pantalla"**.

*Espectador (vista del comprador):*
- `#videoPantallaRemota` es el **contenido principal** (`object-fit:contain`, `z-index:2`).
- La cámara del anfitrión (`#videoRemoto`) se envuelve en `.camara-box.remote-cam`, que pasa a **PiP** cuando `pantallaRemotaActiva()`, con el mismo estilo (recuadro, sombra, nombre, indicador).
- Si el anfitrión apaga la cámara mientras comparte, el recuadro muestra el **avatar** (`camaraRemotaApagada()`); si termina la pantalla, el contenedor **vuelve solo** a la vista normal de cámara (el `computed` `pantallaRemotaActiva()` deja de ser `true`).
- Si se pierde una pista, **no desaparece** todo el reproductor: los `computed` (`videoRemotoActivo`, `pantallaRemotaActiva`, `camaraRemotaApagada`) se recalculan desde las pistas realmente suscritas (`reconciliarPistasRemotas`), y el resto del escenario (chat, productos, reacciones) permanece.

*Ciclo de vida y limpieza:*
- **Fin desde Synapse:** `togglePantalla()` → `setScreenShareEnabled(false)`.
- **Fin desde el botón nativo del navegador:** LiveKit retira la publicación y dispara `TrackUnpublished`/`LocalTrackUnpublished` → `actualizarEstadoLocal()` relee `getTrackPublication(Track.Source.ScreenShare)` y deja `pistaPantallaLocal` en `null`.
- **La cámara NO se detiene** al terminar la pantalla: en `actualizarEstadoLocal` sólo se actualiza `pistaPantallaLocal`; `pistaVideoLocal`/`camaraActiva` se mantienen.
- **Desconexión / salida / `ngOnDestroy`:** `desconectarLiveKit()` resetea ambas pistas, retira listeners y desconecta la sala; `limpiarPistasRemotas()` hace `detach()` de las pistas remotas para no dejar `<video>` huérfanos.
- **Permisos:** el token del anfitrión concede `canPublish`; el del espectador **no** (`canPublish:false`). No se toca la sala ni se crea una segunda sala; mismo participante y misma sala.

**Flujo de la publicación simultánea (paso a paso):**

1. El anfitrión entra a la sala (`connect`) y publica su cámara: `localParticipant.setCameraEnabled(true)` → pista `Source.Camera` (`pistaVideoLocal`), visible a pantalla completa.
2. Micrófono: `setMicrophoneEnabled(true)` → pista de audio, independiente.
3. El anfitrión pulsa **Compartir pantalla**: `navigator.mediaDevices.getDisplayMedia` (vía `setScreenShareEnabled(true)`) → LiveKit publica una **segunda** pista con `Source.ScreenShare` (`pistaPantallaLocal`). **No se llama a `setCameraEnabled(false)`**: la cámara sigue publicada.
4. En el cliente del anfitrión, `pantallaCompartida()` pasa a `true` → `.camara-box.host-cam` recibe `.pip` y la captura ocupa el escenario. La cámara queda en el recuadro.
5. En el espectador, `TrackSubscribed` de la pista de pantalla → `reconciliarPistasRemotas()` la clasifica por `publicacion.source === Track.Source.ScreenShare` → `pistaPantallaRemota` (escenario). La cámara (cualquier otra pista de video) queda en `pistasRemotas` → `.remote-cam.pip` (recuadro).
6. **Fin de pantalla** (Synapse o botón nativo): la publicación desaparece → `pantallaCompartida()`/`pantallaRemotaActiva()` vuelven a `false` → el contenedor de la cámara recupera el modo pantalla completa. **La cámara nunca se detuvo**, así que no hay que volver a pedir permiso ni hay corte de video.

> Reglas respetadas: **no** se reemplaza la pista de cámara por la de pantalla, **no** se publican dos cámaras, **no** se crea una segunda sala, **no** se concede `canPublish` al comprador.

### 1.8 — Optimización de la conexión del comprador (quejas 1–2 y 6)

**Auditoría del backend (camino crítico) — sin cambios necesarios:**
- `GET /api/transmisiones/[id]` ya usa `Promise.all` para las consultas de espectadores y reacciones: **no hay consultas en serie evitables** ni duplicadas.
- `POST /api/transmisiones/[id]/token` hace **una** lectura de la transmisión (con el cliente ligado al token del usuario, RLS), decide el rol en el servidor y firma el token: **no** hay consultas redundantes ni llamadas al `service_role`.
- `GET/DELETE /api/transmisiones/[id]/presencia` (latido cada 20 s) es idempotente (UPDATE y sólo si no había fila, INSERT), maneja la carrera `23505` y calcula "actuales" con TTL: **no** duplica ni hace polling agresivo.
- Los servicios Angular (`transmisiones.service.ts`, etc.) hacen **una** petición por operación: no se encontraron solicitudes HTTP duplicadas.

**Auditoría del frontend (camino al video) — ajustes aplicados:**
- **Sin renovaciones de token tardías:** antes de pedir el token de LiveKit se renueva el `access_token` si hiciera falta (`ensureFreshToken`), de modo que la primera petición no viaja con un `Bearer` vencido (que causaría `401` y reconexión manual). Igual en la tanda de consultas "por usuario".
- **Sin conexiones duplicadas:** el guard `if (this.room || this.conectandoLiveKit) return` (también en la recuperación) garantiza **una sola** sala por pestaña.
- **Sin reconexiones simultáneas:** `reconectando` (SDK) y `recuperando` (app) son **mutuamente excluyentes**; mientras el SDK reintenta, la app no hace nada; si el SDK agota, la app rehace la conexión **una** vez por intento, con retroceso.
- **Sondeo no agresivo:** el refresco de estado es cada `8 s` (`POLL_MS`), con guardas que impiden peticiones solapadas (`estadoConsultando`); el latido de presencia es cada `20 s`. No se introdujo ningún sondeo nuevo de alta frecuencia.
- **Primer fotograma lo antes posible:** al conectar se llama a `reconciliarPistasRemotas(room)` **de inmediato** (no se espera a un `TrackSubscribed`), de modo que si el anfitrión ya emite, el video se engancha al instante (evita el "Esperando a que el anfitrión publique su video" cuando sí está publicando — queja 3).

### 1.9 — Experiencia visual del comprador (avisos claros y sin callejones sin salida)

Se revisó el texto que ve el comprador para que corresponda al estado real y no induzca a error:
- `conectando` → "Conectando con la transmisión…".
- `reconectando` / `recuperando` → "Recuperando la conexión…" (+ chip "🔄 Recuperando la conexión…"). **Ya no** se queda indefinidamente en "Reconectando…".
- `conectado` sin video remoto → "Esperando a que el anfitrión publique su video…".
- `error` → mensaje concreto + botón "Reintentar conexión" **sólo** cuando de verdad se agotaron los intentos o el fallo es permanente.
- Mientras se recupera, el **resto del escenario** (chat, productos, reacciones, contador de espectadores) permanece visible: un fallo de video no tira toda la página.
- El recuadro de cámara flotante (PiP) y el chip de pantalla compartida siguen funcionando igual (§1.7).

---

## 2. Correcciones realizadas y archivos modificados

Archivos modificados (acumulado del módulo). Las rondas anteriores quedaron en commits previos; **todo lo de esta ronda (reconexión automática, opciones de calidad y diagnóstico) está sin commitear**:

| Archivo | Cambio | Detalle |
|---|---|---|
| [Angular/frontend/src/app/pages/live/live.ts](file:///c:/Users/darli/clone/proyecto_angular_nextjs/Angular/frontend/src/app/pages/live/live.ts#L1145-L1249) | **Reconexión automática inteligente + calidad de video** | Nuevo estado `recuperando` en `EstadoLiveKit`. `conectarLiveKit(esRecuperacion)` crea el `Room` con `adaptiveStream`, `dynacast`, `audioCaptureDefaults` y `publishDefaults.degradationPreference: 'balanced'`. En el `catch`, un fallo **transitorio** (conexión inicial **o** recuperación) entra al retroceso acotado (`recuperando`); uno **permanente** (`esFalloPermanente`) pasa a `error`. `alDesconectar` ya no muestra error ni botón: llama a `iniciarRecuperacion`. |
| [Angular/frontend/src/app/pages/live/live.ts](file:///c:/Users/darli/clone/proyecto_angular_nextjs/Angular/frontend/src/app/pages/live/live.ts#L1598-L1713) | Nuevos métodos de recuperación y diagnóstico | `iniciarRecuperacion` (desmonta la sala muerta, valida `finalizada`/`haySesion`/`enVivo`, pasa a `recuperando`), `programarIntentoRecuperacion` (retroceso exponencial + jitter ±30 %, techo 15 s, máx. 5 intentos), `ejecutarRecuperacion`, `cancelarRecuperacion`, `esFalloPermanente` (`401/403/404/409/503`), `resetDiag`, `registrarDiag` (prefijo `[synapse-live]`) y el getter `recuperandoConexion`. `desconectarLiveKit` y `reintentarLiveKit` cancelan la recuperación y reinician el contador. |
| [Angular/frontend/src/app/pages/live/live.ts](file:///c:/Users/darli/clone/proyecto_angular_nextjs/Angular/frontend/src/app/pages/live/live.ts#L228-L236) | Diagnóstico del espectador | Objeto `diag` (`ingresoMs`, `conectadoMs`, `primeraPistaMs`, `primerFotogramaMs`, `reconexiones`, `motivoDesconexion`) + listener `'playing'` (once) en el `<video>` remoto para medir el primer fotograma. **Sin tokens, secretos ni datos personales.** |
| [Angular/frontend/src/app/pages/live/live.html](file:///c:/Users/darli/clone/proyecto_angular_nextjs/Angular/frontend/src/app/pages/live/live.html#L132-L137) | Avisos del espectador | Chip "🔄 Recuperando la conexión…" cuando `recuperandoConexion`; el botón "Reintentar conexión" queda **sólo** para `livekitEstado() === 'error'` (intentos agotados o fallo permanente). |
| [Angular/frontend/src/app/pages/live/live.html](file:///c:/Users/darli/clone/proyecto_angular_nextjs/Angular/frontend/src/app/pages/live/live.html#L343-L362) | Estado en el panel del anfitrión | Nuevo `@case ('recuperando')` → "Recuperando la conexión con la emisión…", distinguido de `@case ('reconectando')`. |
| [Angular/frontend/src/app/pages/live/live.ts](file:///c:/Users/darli/clone/proyecto_angular_nextjs/Angular/frontend/src/app/pages/live/live.ts#L262-L380) | Reset de estado + renovación proactiva de token | (1) `cargarTodo()` también hace `chatCargando.set(false)`. (2) `cargarDatosDeSesion(id)` hace `await auth.ensureFreshToken()` antes de `cargarMensajes`/`cargarEstadoLike`/`cargarEstadoSeguimiento`; si no hay token válido ni refresh utilizable, muestra el aviso de sesión sin encadenar `401`. (3) `conectarLiveKit()` renueva el token antes de pedir el token de LiveKit. |
| [nextjs/supabase/migrations/20261116120000_transmision_productos.sql](file:///c:/Users/darli/clone/proyecto_angular_nextjs/nextjs/supabase/migrations/20261116120000_transmision_productos.sql#L142-L164) | Vista pública de productos promocionados | Bloque 4 reescrito: `imagen`/`categoria`/`tag` se **derivan** del esquema real (`imagenes ->> 0`, `categorias.nombre`, `to_jsonb(etiquetas) ->> 0`). Se documenta la causa en comentarios. **Migración todavía no aplicada en Supabase** (§5). |
| [nextjs/src/app/api/transmisiones/[id]/productos/route.ts](file:///c:/Users/darli/clone/proyecto_angular_nextjs/nextjs/src/app/api/transmisiones/[id]/productos/route.ts#L153-L186) | `PUT`: validación de propiedad de productos | Se sustituye `.eq('vendedor_id', auth.usuario.id)` sobre la **tabla base** `productos` (columna inexistente → `42703` → 500) por la resolución del perfil empresarial (`perfiles_empresariales.usuario_id → id`) y `.eq('empresa_id', empresa.id)`. Si no hay perfil → `409`. **500 al guardar corregido en código**, sin verificar en producción. |
| [nextjs/src/lib/api/http.ts](file:///c:/Users/darli/clone/proyecto_angular_nextjs/nextjs/src/lib/api/http.ts#L227-L232) | `mapErrorBD`: nuevo caso `42703` | `42703 (undefined_column)` se mapea explícitamente a `500` con mensaje diagnóstico (`"La consulta referencia una columna inexistente en la base de datos."`) en lugar de caer en `default`. No cambia el comportamiento de los códigos ya contemplados. |
| [Angular/frontend/src/app/pages/live/live.html](file:///c:/Users/darli/clone/proyecto_angular_nextjs/Angular/frontend/src/app/pages/live/live.html#L41-L118) | **Cámara flotante (PiP) al compartir pantalla** | Se envuelve la cámara del anfitrión (`#videoLocal`) en `.camara-box.host-cam` y la cámara remota (`#videoRemoto`) en `.camara-box.remote-cam`; ambos contenedores reciben `[class.pip]` cuando hay pantalla compartida. Se añaden avatar de reserva (`mostrarAvatarLocal`/`mostrarAvatarRemoto`), nombre del vendedor (`nombreAnfitrion`) e indicador "Compartiendo pantalla". Se añade el chip global `.screen-chip`. |
| [Angular/frontend/src/app/pages/live/live.css](file:///c:/Users/darli/clone/proyecto_angular_nextjs/Angular/frontend/src/app/pages/live/live.css#L355-L415) | Estilos del recuadro flotante y del indicador | Nuevas reglas `.camara-box`, `.camara-box.oculto`, `.camara-box.pip` (esquina inferior derecha, `border-radius:14px`, sombra, `z-index:7` por encima de la pantalla y del chat), `.pip-overlay/.pip-name/.pip-tag`, `.pip-avatar` y `.screen-chip`. Ajustes responsive en móvil (`<720px`): el recuadro pasa arriba-derecha para no tapar el chat ni los controles. |
| [Angular/frontend/src/app/pages/live/live.ts](file:///c:/Users/darli/clone/proyecto_angular_nextjs/Angular/frontend/src/app/pages/live/live.ts#L225-L228) | Estado de la cámara superpuesta y de la pantalla | `mostrarAvatarLocal` / `mostrarAvatarRemoto` (avatar cuando no hay cámara), `camaraRemotaApagada` (mute remoto), y `actualizarEstadoLocal()` que relee la publicación de pantalla (`getTrackPublication(Track.Source.ScreenShare)`) para reflejar el fin de captura **sin** detener la cámara. |

Archivos relevantes que se auditaron y **no** requirieron cambios (contratos consistentes):
`nextjs/src/app/api/transmisiones/[id]/token/route.ts`, `nextjs/src/app/api/mensajes-chat/route.ts`, `nextjs/src/app/api/reacciones/route.ts`, `nextjs/src/app/api/transmisiones/[id]/seguimiento/route.ts`, `nextjs/src/lib/livekit/server.ts`, `Angular/.../services/transmisiones.service.ts`, `Angular/.../services/mensajes-chat.service.ts`, `Angular/.../services/auth.service.ts`, `Angular/.../interceptors/auth.interceptor.ts`.

**No se modificó ninguna otra funcionalidad.**

---

## 3. Pruebas ejecutadas y resultados

Ejecutadas **esta ronda** (entorno local Windows, Node v22.21.0):

| Prueba | Comando | Resultado |
|---|---|---|
| Tipos del frontend Angular | `npx tsc -p tsconfig.app.json --noEmit` (en `Angular/frontend`) | ✅ **Exit 0** — sin errores. Confirma que `live.ts` compila con los cambios de reconexión, opciones de `Room` y diagnóstico. |
| **Compilación de plantillas Angular** (incluye `live.html`) | `npx ngc -p tsconfig.app.json --rootDir src --outDir <tmp>` (en `Angular/frontend`) | ✅ **Exit 0** — el compilador de plantillas valida los enlaces nuevos (`recuperandoConexion`, `@case ('recuperando')`, `[class.pip]`, `mostrarAvatarLocal()`, `nombreAnfitrion`, `screen-chip`, …). Se ejecuta `ngc` directamente porque evita el chequeo de versión de Node del CLI. |
| Suite unitaria Angular | `npx vitest run` | ⚠️ **No ejecutable aquí**: los 21 archivos de test fallan con `describe is not defined`. Es un problema de configuración del runner al invocar `vitest` directamente (los globals sólo los inyecta el builder de Angular). **No es un fallo del código cambiado.** |
| Build de producción Angular | `npm run build` (en `Angular/frontend`) | ⛔ **Bloqueado por el entorno**: el CLI exige Node `^22.22.3 \|\| ^24.15.0 \|\| >=26.0.0` y el equipo tiene `v22.21.0`. **No es un fallo de código** (tsc pasa). Ver §6. |
| Verificación de tipos del backend Next.js | `npx tsc --noEmit -p tsconfig.json` (en `nextjs`) | ✅ **Sin errores en los archivos cambiados** (`route.ts`, `http.ts`). El único error reportado es preexistente y ajeno: `src/lib/resend.ts(1,24): Cannot find module 'resend'` (dependencia no instalada). |
| Build de producción Next.js | `npm run build` (en `nextjs`) | ⏸️ **No ejecutado esta ronda** — bloqueado por la misma dependencia `resend` no instalada; no es un fallo de los archivos cambiados. |
| Pruebas funcionales con anfitrión + espectador | manual (2 navegadores) | ⏸️ **No ejecutadas** — requieren LiveKit y Supabase reales. Guía en §7. |

### Comprobación de los archivos modificados
- **`live.ts`**: compila sin errores (`tsc` Exit 0); `cargarDatosDeSesion` es `await`-eada de forma no bloqueante (`void`, consistente con el resto del componente); los `return` dentro de `try` en `conectarLiveKit` pasan por el `finally` existente (que libera `conectandoLiveKit`). ✔
- **`live.ts` (reconexión automática)**: revisado el flujo completo por inspección — (a) `iniciarRecuperacion` desmonta **siempre** la sala muerta antes de crear otra (nunca dos salas vivas); (b) `programarIntentoRecuperacion` acota a 5 intentos y aplica techo de 15 s (sin bucle infinito); (c) `ejecutarRecuperacion` guarda el `id` y no reintenta si cambió la transmisión, y sólo reprograma si el estado sigue en `recuperando`; (d) un cierre deliberado (`desconectarLiveKit`) cancela la recuperación y reinicia el contador; (e) los fallos permanentes (`401/403/404/409/503`) no se reintentan; (f) un fallo transitorio **en la conexión inicial** también entra al mismo retroceso acotado. ✔ (La **eficacia real** depende de la red y sólo se confirma en §7, PRUEBA 11.)
- **`live.html` (estados)**: `ngc` valida que `recuperandoConexion` (getter, sin paréntesis) y `@case ('recuperando')` existen y tipan bien. ✔
- **`20261116120000_transmision_productos.sql`**: sintaxis revisada; `categorias`/`productos`/`transmisiones` existen con las columnas y tipos usados; `left join` a `categorias` evita perder filas si `categoria_id` fuese nulo; estructura `create or replace view` + `grant/revoke` coherente. ✔ (Se valida también al aplicarla, §5.)
- **`productos/route.ts` (PUT)**: el `tsc` del backend no reporta errores en este archivo; `perfiles_empresariales` es la misma fuente que usa `/api/productos/route.ts`; el filtro final sigue acotando a productos del propio `empresa_id`, de modo que un producto ajeno sigue siendo rechazado con `403`. ✔ (Comportamiento a confirmar en producción.)
- **`http.ts`**: el nuevo `case '42703'` es aditivo; no altera los códigos ya mapeados ni la rama `default`. ✔
- **`live.html` + `live.css` + `live.ts` (PiP)**: `ngc` compila la plantilla (**Exit 0**), lo que valida que todos los enlaces nuevos existen y tienen el tipo correcto. El `<video>` de la cámara **no se desmonta** al pasar a PiP (sólo cambian clases), por lo que no se reinicia la reproducción ni parpadea. `pantallaCompartida()`/`pantallaRemotaActiva()` derivan de la pista real, así que al terminar la pantalla el recuadro vuelve a pantalla completa solo. ⚠️ El comportamiento visual (superposición real, tamaño, sombra) sólo puede confirmarse con dos usuarios reales (§7).

---

## 4. Problemas pendientes de verificar

Marcados explícitamente como **no resueltos** hasta la prueba real:

1. **`500` de productos (P3):** el path de **lectura** no tiene bug (0 filas → `200` + `[]`); la vista se corrigió en el archivo de migración pero **no está aplicada** (§5). El **`PUT`/guardado** sí tenía un bug real (`vendedor_id` sobre la tabla base), **corregido en código** pero **no verificado** en producción. Falta además confirmar en logs el código exacto del 500 de lectura si persistiera.
2. **`401` (P1):** corregido en código, pero **no verificado** con una sesión real caducada.
3. **Chat "Cargando…" (P5):** corregido en código, pero **no verificado** end-to-end (envío/recepción en tiempo real).
4. **`404` / dos UUID (P2):** sin bug de código; **falta confirmar en runtime** cuál es el id correcto.
5. **LiveKit/WebRTC (P4):** **reconexión automática inteligente implementada en código** (máquina de estados `reconectando`/`recuperando`, retroceso exponencial con jitter, acotada a 5 intentos; sin reconexión infinita ni conexiones duplicadas; la app no duplica lo que ya hace LiveKit). **Falta diagnosticar** la red de las dos máquinas (ICE/UDP) y confirmar que los `ping timeout` desaparecen en una red estable.
6. **Comprador — reconexión y avisos (D2, quejas 1–9):** implementado en código (recuperación automática + opciones de calidad + diagnóstico `[synapse-live]`); **no verificado** con dos usuarios reales. En particular, la **eficacia** de la recuperación depende de la red real; ver §7 PRUEBA 11.
7. **Compartir pantalla + cámara flotante (F, P1):** **implementado en código** (anfitrión y espectador), compilado con `ngc`; **no verificado** con dos usuarios reales (superposición, tamaño, sombra, fin desde el botón nativo, retorno automático a la cámara).
8. **Diagnóstico/monitoreo (G):** implementado en código (`[synapse-live]`); falta **leer** los hitos en una sesión real para confirmar tiempos reales de conexión y los motivos de desconexión.
9. **`CRON_SECRET`** definido en Vercel (activa el cron de limpieza de huérfanas).
10. **`mapErrorBD`**: el mapeo de `42703` **ya se añadió** (ver §2). Queda pendiente el mapeo de otras desincronizaciones de esquema (`PGRST205`, caché de PostgREST), que hoy seguirían cayendo en `default` (500 genérico).
11. **`ng build` / `ng test`** requieren Node ≥ 22.22.3 (§6). El `tsc` del backend Next.js está bloqueado sólo por la dependencia `resend` no instalada.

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

**PRUEBA 8 — LiveKit/reconexión (P4):** con ambos conectados, corta la red del comprador unos segundos → la UI debe mostrar "🔄 Recuperando la conexión…" y, al volver la red, volver a "conectado" **sin recargar y sin pulsar ningún botón**. Comprueba que **no** se crean dos conexiones (pestaña de red: un solo WebSocket hacia LiveKit por pestaña) y que la cámara del anfitrión no se reinicia. Si aparece `ping timeout` / `could not establish pc connection`, revisa firewall/VPN (UDP 50000-60000) y prueba en otra red.

**PRUEBA 9 — Errores:** quita `LIVEKIT_API_SECRET` → `/token` responde `503` con `variablesFaltantes:["LIVEKIT_API_SECRET"]`; deniega permiso de cámara/micrófono → mensaje claro; cierra el navegador del vendedor sin finalizar → el cron (≤ 5 min) marca `finalizada`.

**PRUEBA 10 — Compartir pantalla con cámara flotante (F, P1).**

*Anfitrión:*
1. Inicia sesión como vendedor → crea/abre un en vivo → **Iniciar transmisión** y concede cámara y micrófono.
2. Confirma que su cámara se ve a pantalla completa.
3. Pulsa **🖥️ Compartir pantalla** → elige pantalla/ventana/pestaña.
4. Debe ver: la **pantalla** ocupando el escenario y su **cámara** en un recuadro abajo-derecha (con su nombre y "🖥️ Compartiendo pantalla"). La cámara **no** debe apagarse.
5. Pulsa **⏹️ Dejar de compartir** → el recuadro vuelve a pantalla completa y la cámara sigue funcionando.
6. Vuelve a compartir y detén la captura desde el **botón nativo del navegador** ("Detener" de la barra de compartir) → mismo efecto: la cámara continúa.

*Espectador (otra cuenta / ventana de incógnito):*
1. Entra a la misma transmisión → debe ver la **cámara** del vendedor.
2. Cuando el vendedor comparte pantalla, el espectador debe ver la **pantalla como contenido principal** y la **cámara superpuesta** en una esquina, con el nombre del vendedor.
3. Al terminar la pantalla, debe volver solo a la vista de cámara.
4. Si el anfitrión apaga su cámara mientras comparte, debe verse un **avatar** en el recuadro (no un fotograma congelado) y la pantalla debe seguir.
5. El **audio** debe seguir funcionando durante todo el proceso.

*Limpieza:*
- Al **salir** el anfitrión o el comprador, y al destruir el componente, no deben quedar `<video>` reproduciendo ni pistas activas; la consola no debe mostrar errores nuevos.

**PRUEBA 11 — Reconexión automática inteligente y diagnóstico (D2/G, quejas 4–9).**

*Objetivo:* comprobar que el comprador **ya no depende de un botón manual** y que la consola permite medir la experiencia.

1. Con el comprador viendo el live, abre la consola del navegador y filtra por `synapse-live`. Al entrar deberías ver, en orden: `conectado a la sala`, `primera pista de video recibida` y `primer fotograma reproducido`, cada uno con `desdeIngresoMs` (tiempo real hasta ver video).
2. **Corte breve:** desconecta la red del comprador ~5 s y reconéctala. La UI debe pasar por "🔄 Recuperando la conexión…" y volver sola a "conectado", con el video reanudado y **sin** pulsar nada. En consola debe aparecer, como mucho, `desconexión detectada; iniciando recuperación`.
3. **Corte prolongado:** deja al comprador sin red ~60 s (más de los 5 intentos). Debe aparecer el mensaje de error con el botón "Reintentar conexión" (**no** un "Reconectando…" eterno) y, en consola, `recuperación agotada { intentos: 5 }`. Al volver la red, pulsa "Reintentar conexión" y debe conectar.
4. **Sin tormenta de reconexiones:** durante el corte, vigila la pestaña de red → **un solo** WebSocket hacia LiveKit por intento, **sin** peticiones repetidas en bucle a `/token` ni dos salas simultáneas.
5. **Cierre limpio:** finaliza el live desde el vendedor → el comprador **no** debe entrar en "recuperando" (el `finalizada()` corta la recuperación); debe verse el cierre normal.
6. **Calidad (quejas 8–9):** comprueba en `chrome://webrtc-internals` (o equivalente) que el comprador recibe video fluido, sin `freezeCount`/`frameDrops` anómalos; si la red es lenta, LiveKit debe **degradar** la capa en lugar de cortar (efecto de `adaptiveStream`+`degradationPreference`).

**Qué NO se pudo probar aquí:** pasos que requieren dos sesiones/navegadores reales con LiveKit y Supabase de producción (todo el bloque anterior). Ver §4.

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

- **Corregido / implementado en código (sin verificar en producción):**
  - **Reconexión automática inteligente (prioridad COMPRADOR) — NUEVO:** cuando LiveKit agota su propia recuperación, la app rehace la conexión **sola** (sala nueva + token nuevo), con máquina de estados (`reconectando` = SDK / `recuperando` = app / `error` = agotado o permanente), **retroceso exponencial con ±30 % de jitter** y un máximo de 5 intentos. También se recupera **sola** si falla la **conexión inicial** por causa transitoria. **Sin** bucles infinitos, **sin** duplicar lo que ya hace LiveKit y **sin** dos conexiones a la vez. El botón manual "Reintentar conexión" queda sólo para el caso en que de verdad se agotan los intentos o el fallo es permanente (se acabó el "Reconectar" manual constante — queja 7).
  - **Calidad/fluidez de video (quejas 8–9):** `Room` con `adaptiveStream`, `dynacast`, `audioCaptureDefaults` y `degradationPreference: 'balanced'` → la calidad se adapta a la red y al tamaño del reproductor; el anfitrión ahorra CPU/ancho.
  - **Diagnóstico del espectador — NUEVO:** hitos `[synapse-live]` en consola (tiempo hasta conectar / primera pista / primer fotograma, nº de reconexiones y motivo de desconexión), **sin** tokens, secretos ni datos personales.
  - **Reconciliación de pistas como fuente de verdad:** el `<video>` del espectador refleja lo que el anfitrión publica aunque un evento se pierda (evita el falso "Esperando a que el anfitrión publique su video" — queja 3).
  - **Compartir pantalla con cámara flotante (PiP) — NUEVA FUNCIÓN:** el anfitrión publica **cámara + pantalla + audio a la vez** (misma sala, mismo participante) y su cámara se muestra en un **recuadro flotante** sobre la pantalla compartida; el espectador ve la pantalla como contenido principal y la cámara superpuesta, con retorno automático a la cámara al terminar. La cámara **nunca se apaga** al compartir. Avatar de reserva si se apaga la cámara.
  - `500` de productos → **dos frentes**: (a) vista `transmision_productos_publico` alineada al esquema real (migración pendiente de aplicar); (b) **`PUT` de guardado** ya no filtra por `vendedor_id` sobre la tabla base, sino por `empresa_id` del perfil empresarial — esto es lo que impedía poblar `transmision_productos`. Una transmisión **sin** productos responde `200` + `[]`.
  - `mapErrorBD` → nuevo mapeo explícito de `42703` (undefined_column).
  - `401` → renovación proactiva del token antes de las consultas "por usuario" y antes de pedir el token de LiveKit.
  - Chat "Cargando…" → reset de la bandera `chatCargando` al recargar la transmisión.
- **Backend auditado sin cambios necesarios (camino crítico del comprador):** `GET /api/transmisiones/[id]` (ya usa `Promise.all`), `POST /api/transmisiones/[id]/token` (una sola lectura, rol decidido en servidor), `presencia` (idempotente, sin polling agresivo) y los servicios Angular (una petición por operación).
- **Sin cambios / a verificar:** `404` y dos UUID (P2, sin bug de código encontrado).
- **Validado realmente esta ronda:** `tsc` del frontend Angular (**Exit 0**); `ngc` de Angular que compila las plantillas incluida `live.html` (**Exit 0**); `tsc` del backend Next.js sin errores nuevos (único error, preexistente: dependencia `resend` no instalada). `ng build`/`ng test` bloqueados por la versión de Node; la suite `vitest` no es ejecutable en este entorno por configuración del runner.
- **Pendiente de tu lado:** aplicar la migración en Supabase, configurar LiveKit/`CRON_SECRET` e instalar `resend`, actualizar Node a ≥ 22.22.3 y ejecutar las pruebas funcionales de §7 (en especial la **PRUEBA 10** y la **PRUEBA 11** con dos usuarios reales).
- **No verificado:** todo lo que requiere dos sesiones/navegadores reales. No se afirma que la reconexión automática, la cámara flotante ni la pantalla funcionen con dos usuarios, porque **no se ha podido probar** en este entorno: sólo se confirma que el código **compila** (`tsc`/`ngc` Exit 0) y que la lógica está acotada por inspección.

No se ha hecho `commit` ni `push`.
