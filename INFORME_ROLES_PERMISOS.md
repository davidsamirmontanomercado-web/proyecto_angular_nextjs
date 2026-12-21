# Informe — Auditoría y Corrección del Sistema de Roles y Permisos · Live Market

Fecha: 2026-12-21
Ámbito: autenticación (Supabase Auth), consulta de rol y autorización de permisos. Frontend Angular + Backend Next.js (App Router) + Supabase PostgreSQL + Vercel.

> **Alcance y límites.** Este informe documenta cambios **aplicados en código** y verificados por compilación de tipos (`tsc`). **No** incluye verificación en runtime contra Supabase/LiveKit reales (no se dispone de credenciales en este entorno). Los puntos marcados *pendiente de verificación en runtime* no deben darse por resueltos hasta ejecutarlos con datos reales.

---

## 1. Cómo se consultaba ORIGINALMENTE el rol

El rol se resolvía con **varias fuentes en conflicto**, sin una única autoridad:

| Fuente usada | Dónde | Problema |
|---|---|---|
| `public.usuarios.rol` | Algunos endpoints (`perfil GET`) | Correcta, pero no era la única |
| `auth.users.user_metadata.rol` | `auth.service.ts` (login), `/api/auth/me`, `/api/auth/login`, `/api/auth/callback`, `/api/perfil`, `/api/perfil/solicitar-vendedor`, `google-auth/login/page.tsx` | **Editable por el propio titular** → no es autoridad de seguridad |
| `auth.users.app_metadata.rol` | `requireRole` (lo priorizaba) y `/api/admin/usuarios` | Espejo del servidor, usado como si fuera la verdad |
| `public.usuarios.tipo_cuenta` | Frontend/admin y escrituras | Duplicaba el rol; podía desincronizarse de `rol` |
| `localStorage.lm_user.rol` | Angular (`currentUser()`) | Podía quedar obsoleto tras cambio de rol/cuenta |

Consecuencia: la UI (Angular) y la autorización (Next.js) partían de fuentes distintas, de ahí las inconsistencias reportadas (permisos indebidos, opciones visibles incorrectas, aceptación/rechazo erróneo en backend).

## 2. Tabla y columna que contienen el rol REAL

- **Tabla:** `public.usuarios`
- **Columna:** `rol` (tipo `text`)
- **Valores válidos observados:** `'comprador'`, `'vendedor'`, `'administrador'` (se tolera el legado `'admin'` normalizándolo a `'administrador'`).
- **Columna duplicada (secundaria):** `tipo_cuenta` — se mantiene por compatibilidad visual, pero **ya no es autoridad**. Ahora se muestra normalizada a partir de `rol`.
- **Identificador que vincula con Auth:** `usuarios.id` (uuid) **ES** el `auth.users.id`. **No existe** columna `auth_user_id` ni similar (confirmado en [20261015130000_transmisiones_flujo_propietario.sql](file:///c:/Users/darli/clone/proyecto_angular_nextjs/nextjs/supabase/migrations/20261015130000_transmisiones_flujo_propietario.sql#L35)).
- **NULL / valores desconocidos:** se resuelven de forma segura a `'comprador'` (mínimo privilegio).

> No se asumieron nombres de columna: la estructura se verificó en el código y las migraciones del repo (que además usan `u.rol = 'vendedor'` en RLS).

## 3. Relación `usuarios` ↔ `auth.users`

- Se obtiene el UUID autenticado validando el **Bearer token** con GoTrue (`clienteAuth.auth.getUser(token)`, en [`requireUser`](file:///c:/Users/darli/clone/proyecto_angular_nextjs/nextjs/src/lib/api/http.ts#L114-L145)).
- Ese UUID (`auth.users.id`) se usa **directamente como `usuarios.id`** para leer el rol. No hay tabla intermedia ni columna de enlace adicional.

## 4. Dónde estaban las inconsistencias

1. [`requireRole`](file:///c:/Users/darli/clone/proyecto_angular_nextjs/nextjs/src/lib/api/http.ts) priorizaba `app_metadata.rol` antes que `usuarios.rol`.
2. `/api/auth/me` devolvía `user_metadata.rol`.
3. `/api/auth/login` y `/api/auth/callback` propagaban `user_metadata.rol`.
4. `/api/perfil` (GET) y `/api/perfil` (PATCH) combinaban `usuarios.rol` con metadata.
5. `/api/perfil/solicitar-vendedor` leía la metadata.
6. `/api/admin/usuarios` (GET) cruzaba `usuarios.rol` con `app_metadata` como "verdad definitiva"; (PATCH) escribía el rol en `user_metadata`.
7. `/api/admin/solicitudes` (PATCH) escribía `user_metadata.rol`.
8. `/api/auth/register` guardaba `rol` en `user_metadata`.
9. Angular `auth.service.login()` construía el rol desde `user_metadata`; los guards `adminGuard`/`roleGuard` usaban sólo el rol local (podía quedar obsoleto).
10. `google-auth/login/page.tsx` (Next) construía el rol desde `user_metadata`.
11. No existía **re-sincronización** del rol al recargar la app ni al entrar por Google.

## 5. Archivos modificados

**Backend (Next.js)**
- [rol.ts](file:///c:/Users/darli/clone/proyecto_angular_nextjs/nextjs/src/lib/api/rol.ts) — **NUEVO**: helper centralizado `leerRolDeUsuario` + `normalizarRol` + `ROLES_VALIDOS`.
- [http.ts](file:///c:/Users/darli/clone/proyecto_angular_nextjs/nextjs/src/lib/api/http.ts) — `requireRole` reescrito: sólo `usuarios.rol`; 403 si no hay fila.
- [auth/me/route.ts](file:///c:/Users/darli/clone/proyecto_angular_nextjs/nextjs/src/app/api/auth/me/route.ts) — usa `leerRolDeUsuario`.
- [auth/login/route.ts](file:///c:/Users/darli/clone/proyecto_angular_nextjs/nextjs/src/app/api/auth/login/route.ts) — devuelve `rol` real de la tabla.
- [auth/callback/route.ts](file:///c:/Users/darli/clone/proyecto_angular_nextjs/nextjs/src/app/api/auth/callback/route.ts) — provisiona fila faltante + lee rol real.
- [auth/register/route.ts](file:///c:/Users/darli/clone/proyecto_angular_nextjs/nextjs/src/app/api/auth/register/route.ts) — deja de escribir `rol` en `user_metadata`.
- [perfil/route.ts](file:///c:/Users/darli/clone/proyecto_angular_nextjs/nextjs/src/app/api/perfil/route.ts) — GET y PATCH usan `leerRolDeUsuario`.
- [perfil/solicitar-vendedor/route.ts](file:///c:/Users/darli/clone/proyecto_angular_nextjs/nextjs/src/app/api/perfil/solicitar-vendedor/route.ts) — rol desde la tabla.
- [admin/usuarios/route.ts](file:///c:/Users/darli/clone/proyecto_angular_nextjs/nextjs/src/app/api/admin/usuarios/route.ts) — GET sólo `usuarios.rol`; PATCH deja de escribir `user_metadata.rol`.
- [admin/solicitudes/route.ts](file:///c:/Users/darli/clone/proyecto_angular_nextjs/nextjs/src/app/api/admin/solicitudes/route.ts) — sólo `app_metadata` (espejo) + `usuarios`.
- [google-auth/login/page.tsx](file:///c:/Users/darli/clone/proyecto_angular_nextjs/nextjs/src/app/google-auth/login/page.tsx) — rol desde `usuarios`, no desde metadata.
- [20261221_backfill_usuarios_rol.sql](file:///c:/Users/darli/clone/proyecto_angular_nextjs/nextjs/supabase/diagnostics/20261221_backfill_usuarios_rol.sql) — **NUEVO**: script revisable (diagnóstico + backfill idempotente, no destructivo).

**Frontend (Angular)**
- [auth.service.ts](file:///c:/Users/darli/clone/proyecto_angular_nextjs/Angular/frontend/src/app/services/auth.service.ts) — `login()`/`registerRemote()` usan el rol del servidor; nuevos `aplicarRol()` y `sincronizarRol()`; `adminGuard` y `roleGuard` ahora verifican contra el backend.
- [app.ts](file:///c:/Users/darli/clone/proyecto_angular_nextjs/Angular/frontend/src/app/app.ts) — al arrancar con sesión, `sincronizarRol()`.
- [google-auth.ts](file:///c:/Users/darli/clone/proyecto_angular_nextjs/Angular/frontend/src/app/pages/google-auth/google-auth.ts) — `await sincronizarRol()` antes de navegar.
- [admin-usuarios.ts](file:///c:/Users/darli/clone/proyecto_angular_nextjs/Angular/frontend/src/app/pages/admin-usuarios/admin-usuarios.ts) — `rolEfectivo` = `normalizarRol(u.rol)`.

## 6. Consultas y funciones de autorización implementadas

**Fuente única** — [rol.ts](file:///c:/Users/darli/clone/proyecto_angular_nextjs/nextjs/src/lib/api/rol.ts):

```sql
select rol from public.usuarios where id = $1 limit 1   -- .maybeSingle()
```

```ts
export async function leerRolDeUsuario(db: SupabaseClient, usuarioId: string): Promise<LecturaRol>
```
Devuelve `{ ok, rol, existeRegistro }` o `{ ok:false, mensaje }`. Reglas:
- Fila inexistente → `existeRegistro:false`, rol `'comprador'`.
- `rol` NULL/desconocido → `'comprador'`.
- Error de BD → `ok:false`.

**Autorización central** — [`requireRole(auth, rolesPermitidos)`](file:///c:/Users/darli/clone/proyecto_angular_nextjs/nextjs/src/lib/api/http.ts#L159-L188):
1. `requireUser` (Bearer válido → UUID).
2. `leerRolDeUsuario(auth.db, uuid)` (con el token del usuario, RLS activo).
3. Sin fila → **403**.
4. Rol no permitido → **403**.
5. Error de lectura → **503**.

*Nunca* se usa `user_metadata`, `app_metadata`, cuerpo, query, header ni localStorage para autorizar.

## 7. Cambios necesarios en RLS

**No se requieren cambios destructivos.** Revisión de las políticas versionadas:

- **`productos`** ([20261109120000](file:///c:/Users/darli/clone/proyecto_angular_nextjs/nextjs/supabase/migrations/20261109120000_productos_vendedor_publicacion.sql), [20261202120000](file:///c:/Users/darli/clone/proyecto_angular_nextjs/nextjs/supabase/migrations/20261202120000_bloqueo_tiendas_vendedores.sql)): usan `auth.uid()` y `perfiles_empresariales.usuario_id = auth.uid()` + `usuarios.rol='vendedor'` y `tienda_bloqueada=false`. Correcto; impide que un vendedor toque productos ajenos.
- **`pedidos` / `pedido_items`** ([20261103120000](file:///c:/Users/darli/clone/proyecto_angular_nextjs/nextjs/supabase/migrations/20261103120000_pedidos.sql)): `comprador_id = auth.uid() or vendedor_id = auth.uid()`. Correcto.
- **`transmisiones`** ([20261015130000](file:///c:/Users/darli/clone/proyecto_angular_nextjs/nextjs/supabase/migrations/20261015130000_transmisiones_flujo_propietario.sql), [20261202120000](file:///c:/Users/darli/clone/proyecto_angular_nextjs/nextjs/supabase/migrations/20261202120000_bloqueo_tiendas_vendedores.sql)): `anfitrion_id = auth.uid()` + `usuarios.rol='vendedor'`. Correcto.

RLS **no fue desactivado**. La lectura de `public.usuarios.rol` se hace con el token del propio usuario (se apoya en la política de "ver tu propia fila"), lo que mantiene el mínimo privilegio.

> `public.usuarios` (RLS base) **no está versionado en el repo** (se gestiona en Supabase). No se modificó. Si en algún proyecto esa política no permitiese leer la propia fila, `leerRolDeUsuario` devolvería `existeRegistro:false` y las operaciones protegidas responderían 403 (nunca permisos indebidos).

Para inspeccionar RLS/políticas reales existe ya el diagnóstico de sólo lectura [20261015_diagnostico_integracion.sql](file:///c:/Users/darli/clone/proyecto_angular_nextjs/nextjs/supabase/diagnostics/20261015_diagnostico_integracion.sql). El nuevo [backfill](file:///c:/Users/darli/clone/proyecto_angular_nextjs/nextjs/supabase/diagnostics/20261221_backfill_usuarios_rol.sql) incluye además la inspección del esquema de `usuarios` y el alta idempotente de perfiles faltantes. **Efectos del backfill:** sólo `INSERT ... ON CONFLICT (id) DO NOTHING` con rol `'comprador'`; no hay `UPDATE`/`DELETE`/`ALTER`/`DROP`/`GRANT`.

## 8. Cómo se valida AHORA el rol en el backend

1. `requireUser` valida el Bearer contra GoTrue y obtiene el UUID real.
2. `requireRole` lee `public.usuarios.rol` por ese UUID (token del usuario, RLS).
3. Sin fila → 403; rol no permitido → 403; fallo de lectura → 503.
4. Propiedad del recurso: se resuelve siempre del lado servidor (`empresa_id` del propio vendedor, `vendedor_id`/`comprador_id` = `auth.uid()`), nunca del cuerpo de la petición.
5. `app_metadata.rol` se mantiene **sólo como espejo** que escribe el servidor; no se usa como autoridad.

Rutas que consumen `requireRole` (se benefician automáticamente): productos (crear/editar/borrar), pedidos (admin), `transmisiones/[id]/token` (anfitrión), `admin/usuarios`, `admin/pedidos-pagos`, `admin/solicitudes`.

## 9. Cómo se actualiza el rol en Angular

- El rol se guarda en memoria (signals) + `localStorage.lm_user.rol` **sólo para presentación**.
- `AuthService.normalizarRol()` sanea cualquier valor.
- `AuthService.sincronizarRol()` hace `GET /api/auth/me`, normaliza `data.rol` y actualiza la sesión (`aplicarRol`).
- Se invoca en: arranque de la app ([app.ts](file:///c:/Users/darli/clone/proyecto_angular_nextjs/Angular/frontend/src/app/app.ts#L17-L23)), tras el bridge de Google ([google-auth.ts](file:///c:/Users/darli/clone/proyecto_angular_nextjs/Angular/frontend/src/app/pages/google-auth/google-auth.ts#L147-L155)), y en los guards `adminGuard` y `roleGuard` antes de permitir navegación.
- Los guards usan el **rol confirmado por el servidor**; si el backend no responde, caen al rol local como respaldo (la autorización definitiva siempre la impone el servidor).
- `clearSession()` limpia usuario, tokens y `lm_user` al cerrar sesión → no quedan permisos visuales obsoletos.

## 10. Resultados de las pruebas

**Compilación / tipos (ejecutado):**
- `tsc --noEmit` (Next.js) → **Exit 0** (sin errores).
- `tsc --noEmit -p tsconfig.app.json` (Angular) → **Exit 0** (sin errores).
- `next build` → compilación **OK** y `Finished TypeScript` **OK**. Falla únicamente en "Collecting page data" por `RESEND_API_KEY` ausente en el entorno local (**preexistente**, ajeno a los cambios de roles; no es error de tipos ni de código).

**Matriz de autorización (verificación estática del código; *pendiente de runtime*):**

| Prueba | Resultado esperado | Dónde se impone | Estado |
|---|---|---|---|
| Comprador consulta su perfil | Permitido | `/api/perfil GET` (requireUser) | Implementado |
| Vendedor consulta su perfil | Permitido | `/api/perfil GET` | Implementado |
| Administrador consulta su perfil | Permitido | `/api/perfil GET` | Implementado |
| Vendedor modifica su perfil (campos autorizados) | Permitido | `/api/perfil PATCH` (lista blanca) | Implementado |
| Vendedor cambia su propio rol | Rechazado | `admin/usuarios` (rol sólo admin; no cambia el propio) / no hay endpoint de auto-rol | Implementado |
| Comprador administra productos | Rechazado | `productos` `requireRole(['vendedor'])` | Implementado |
| Vendedor administra su producto | Permitido | `productos/[id]` `.eq('empresa_id', empresa.id)` | Implementado |
| Vendedor administra producto ajeno | Rechazado | mismo filtro de propiedad + RLS | Implementado |
| Vendedor consulta sus pedidos | Permitido | `pedidos GET?rol=vendedor` `.eq('vendedor_id', userId)` | Implementado |
| Vendedor consulta pedidos ajenos | Rechazado | `pedidos/[id] GET` (comprador/vendedor) + RLS | Implementado |
| Usuario sin sesión → endpoint protegido | Rechazado | `requireUser` → 401 | Implementado |
| UUID válido sin registro en `usuarios` | Rechazado | `requireRole` → 403 | Implementado |
| Manipular rol en localStorage | Sin permisos extra | guards consultan al servidor; endpoints ignoran localStorage | Implementado |
| Cambiar de cuenta en el navegador | Perfil/permisos actualizados | `clearSession` + `sincronizarRol` en arranque | Implementado |

## 11. Problemas que no se han podido resolver

1. **Verificación en runtime** de la matriz y de RLS reales: requiere credenciales de Supabase/LiveKit y usuarios de prueba. No ejecutable en este entorno.
2. **RLS base de `usuarios`** no versionado en el repo: no se puede auditar su definición exacta aquí. Se asume (y el código depende de) la política de "leer tu propia fila". Se recomienda verificar con el diagnóstico SQL.
3. **`next build` local** falla por `RESEND_API_KEY` ausente (pre-existente). Tipos y compilación de Next están correctos.
4. **`app_metadata.rol`** permanece como espejo de compatibilidad escrito por el servidor. No se usa para autorizar; podría eliminarse en el futuro si no lo consume ningún cliente.
5. **`google-auth/success/page.tsx`** (Next) escribe `lm_user` desde el blob recibido, pero **no está en el flujo actual** (el callback redirige al bridge Angular, que re-sincroniza). Queda como código residual no usado.
6. **`usuarios.tipo_cuenta`** se mantiene por compatibilidad (visual). Si se desea, puede deprecarse más adelante.

---

### Reglas respetadas
Sin tablas/columnas/relaciones inventadas · sin duplicar sistemas de rol · el rol del frontend **no** es autoridad · sin tocar contraseñas/credenciales · sin exponer claves · sin alterar datos reales · sin cambios destructivos · compatibilidad mantenida · LiveKit, compras, transmisiones y gestión de vendedores sin afectar · **sin commit ni push**.
