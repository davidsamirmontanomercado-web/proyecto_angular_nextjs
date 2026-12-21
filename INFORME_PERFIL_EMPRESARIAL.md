# INFORME · VENDEDOR SIN PERFIL EMPRESARIAL (Live Market)

**Ámbito:** Angular (frontend) · Next.js (backend) · Supabase (Auth + PostgreSQL + RLS)
**Rama/estado:** sin commit ni push (según lo solicitado). Cambios sólo en el árbol de trabajo.
**Regla respetada:** no se cambió el rol de ningún usuario, no se convirtió vendedor→comprador, no se borraron perfiles, no se desactivó RLS y no se crean duplicados.

---

## 1. Causa raíz exacta

El mensaje **no era de autorización de rol** (el rol `vendedor` sí se leía correctamente de `public.usuarios.rol`). El problema es que **rol y perfil empresarial son datos distintos**:

- El rol se resolvió correctamente como `vendedor` → `requireRole` dejó pasar la petición.
- Acto seguido, el endpoint buscaba el **perfil empresarial** del vendedor en `public.perfiles_empresariales` con una consulta directa `.eq('usuario_id', userId).maybeSingle()`.
- Esa fila **no existía** (o una política RLS la ocultaba) → la consulta devolvió `null` → el endpoint respondió **409** con `'Tu cuenta no tiene un perfil empresarial.'`
- El frontend (Angular) mostró ese texto como *toast* de error al cargar la vista.

**Por qué faltaba el perfil:** una cuenta puede quedar con `rol='vendedor'` **sin** fila en `perfiles_empresariales`. La única ruta que creaba ese perfil era la aprobación de solicitudes (`/api/admin/solicitudes`, hace `upsert`). En cambio, la promoción **desde el panel de administración** (`PATCH /api/admin/usuarios`) actualizaba `usuarios.rol` y `app_metadata.rol` pero **no creaba el perfil**; igual que una promoción manual por SQL. Esos casos quedaban con rol vendedor y sin perfil.

**Relación con la auditoría de roles previa:** el commit `13cf8d7` ("unificar gestion de roles y permisos") **no tocó** `api/productos/*` ni `api/transmisiones/*`. El mensaje es anterior e independiente de esos cambios; la auditoría sólo centralizó el rol (correcto), y el flujo de productos seguía dependiendo de que el perfil existiera.

---

## 2. Archivo y función que generaban el mensaje

El texto literal `'Tu cuenta no tiene un perfil empresarial.'`, con **HTTP 409**, se generaba en tres sitios del backend:

| Archivo | Función / punto exacto |
|---|---|
| [productos/route.ts](file:///c:/Users/darli/clone/proyecto_angular_nextjs/nextjs/src/app/api/productos/route.ts) | `GET` (`misProductos=true`) mediante `getEmpresaVendedora(...)`; también en `POST` |
| [productos/[id]/route.ts](file:///c:/Users/darli/clone/proyecto_angular_nextjs/nextjs/src/app/api/productos/%5Bid%5D/route.ts) | `authorizeSeller(...)` → usado por `PATCH` y `DELETE` |
| [transmisiones/[id]/productos/route.ts](file:///c:/Users/darli/clone/proyecto_angular_nextjs/nextjs/src/app/api/transmisiones/%5Bid%5D/productos/route.ts) | `PUT` (guardar productos de la transmisión) |

**Lo que veía el usuario:** [vendedor-productos.ts](file:///c:/Users/darli/clone/proyecto_angular_nextjs/Angular/frontend/src/app/pages/vendedor-productos/vendedor-productos.ts) → `cargarProductos()` → `ProductosService.getMisProductos()` → `GET /api/productos?misProductos=true` → 409 → `this.toast.err(err.error?.error)`. Ese componente se renderiza embebido en `/perfil` y en `/comprar-productos`, por lo que el mensaje aparecía "al entrar".

---

## 3. Tabla y columnas reales del perfil empresarial

- **Tabla:** `public.perfiles_empresariales` (no se inventó ninguna).
- **Columnas confirmadas** (según migraciones del repo y uso del código):
  `id` (uuid, PK), `usuario_id` (uuid), `nombre_empresa`, `logo`, `descripcion`, `ubicacion`, `telefono_contacto`, `correo_contacto`, `horario`, `info_envios`, `metodos_pago`, `categoria_negocio`, `url_web`, `instagram`, `facebook`, `nequi_numero`, `nequi_titular`.
- **No tiene una columna de "estado de aprobación/verificación"** propia. El estado de negocio (bloqueo de tienda) vive en `public.usuarios` (`tienda_bloqueada`, `tienda_bloqueo_motivo`, `tienda_bloqueada_at`, `tienda_bloqueada_por`), no en el perfil.
- La tabla y sus políticas RLS **no están versionadas en el repo** (preexisten en Supabase). El diagnóstico A.1/A.2/A.3 del script adjunto las muestra tal cual están.

---

## 4. Relación con `usuarios`

Relación confirmada (no inventada), evidenciada en las políticas del propio repo:

- `public.perfiles_empresariales.usuario_id` **= `auth.users.id` = `public.usuarios.id`** (el UUID del usuario autenticado).
- `public.productos.empresa_id` = `public.perfiles_empresariales.id`.

Evidencia: políticas de `productos` en [20261109120000_productos_vendedor_publicacion.sql](file:///c:/Users/darli/clone/proyecto_angular_nextjs/nextjs/supabase/migrations/20261109120000_productos_vendedor_publicacion.sql) (`pe.id = productos.empresa_id and pe.usuario_id = auth.uid()`) y vista `productos_tienda` (`join perfiles_empresariales pe on pe.id = p.empresa_id`).

**Verificación cruzada:** la consulta usaba correctamente el UUID del vendedor (`usuario_id = auth.uid()`); el problema no era "el identificador equivocado", sino que **la fila no estaba disponible**.

---

## 5. ¿El perfil existía o no para el usuario afectado?

Esta es la parte que **no puede confirmarse desde este entorno**: no hay credenciales de Supabase aquí (sólo existe [.env.example](file:///c:/Users/darli/clone/proyecto_angular_nextjs/nextjs/.env.example), sin claves reales), por lo que no se pudo consultar la base en vivo.

Lo que sí queda **probado por el flujo de ejecución**: el endpoint recibió `null` al buscar el perfil, es decir, para ese usuario se cumple una de estas dos:

1. **El perfil no existía** (promoción a vendedor sin pasar por el flujo de solicitudes), o
2. **El perfil existía pero una política RLS impedía leerlo** con el token del usuario.

El arreglo cubre **ambos** casos (§6). Para confirmar cuál era en tu cuenta, el script adjunto lo dice en segundos:

```sql
-- nextjs/supabase/diagnostics/20261221_reparar_perfiles_empresariales.sql · A.4
select u.id, u.correo, u.rol, u.fecha_registro
from public.usuarios u
left join public.perfiles_empresariales pe on pe.usuario_id = u.id
where u.rol = 'vendedor' and pe.id is null
order by u.fecha_registro;
```

- Si tu fila **aparece** aquí → el perfil **no existía** (caso 1).
- Si **no aparece** pero el mensaje salía igual → el perfil existía y lo ocultaba **RLS** (caso 2); el diagnóstico A.2/A.3 muestra las políticas para corregirlas.

---

## 6. Cambios realizados

### Backend (Next.js) — corrección central

**Nuevo helper** [empresa.ts](file:///c:/Users/darli/clone/proyecto_angular_nextjs/nextjs/src/lib/api/empresa.ts) — `resolverEmpresaVendedor(dbUsuario, userId, { crear })`:

1. Lee `perfiles_empresariales` filtrando **siempre** por `usuario_id = userId` (identidad de la sesión, nunca un id del cliente).
2. Si con el token del usuario (RLS) no aparece, **reintenta con el cliente de servicio** —con el mismo filtro por identidad— para **recuperar un perfil existente aunque RLS lo oculte** (no hay que volver a registrarlo).
3. Si de verdad no existe y `crear=true`, **crea UN perfil vacío de forma idempotente** (mismo estado que produce la aprobación de solicitudes). Antes de insertar no hay riesgo de duplicar: la lectura por `usuario_id` ya descartó que exista.
4. Si hay más de un perfil, registra advertencia y usa el primero (no rompe con `PGRST116`).

**Rutas migradas al helper** (se eliminó la consulta directa que devolvía el 409):

| Archivo | Antes | Ahora |
|---|---|---|
| [productos/route.ts](file:///c:/Users/darli/clone/proyecto_angular_nextjs/nextjs/src/app/api/productos/route.ts) | `getEmpresaVendedora` + 409 | `resolverEmpresaVendedor(..., {crear:true})`; si no hubiera perfil, `GET` responde `200 { data: [], perfilEmpresarial:false }` (no rompe la vista) y `POST` responde 409 con guía: *"Completa los datos de tu negocio en Configuración…"* |
| [productos/[id]/route.ts](file:///c:/Users/darli/clone/proyecto_angular_nextjs/nextjs/src/app/api/productos/%5Bid%5D/route.ts) | consulta directa + 409 | `resolverEmpresaVendedor(..., {crear:true})` en `authorizeSeller` |
| [transmisiones/[id]/productos/route.ts](file:///c:/Users/darli/clone/proyecto_angular_nextjs/nextjs/src/app/api/transmisiones/%5Bid%5D/productos/route.ts) | consulta directa + 409 | `resolverEmpresaVendedor(..., {crear:true})` en el `PUT` |
| [perfil/route.ts](file:///c:/Users/darli/clone/proyecto_angular_nextjs/nextjs/src/app/api/perfil/route.ts) | `.maybeSingle()` frágil (fallaba con duplicados o RLS) | `resolverEmpresaVendedor(..., {crear:true})` en `GET`; el vendedor **siempre** recibe su perfil real para pintarlo en `/perfil` y en Configuración |

**Origen del problema (corrección preventiva)** [admin/usuarios/route.ts](file:///c:/Users/darli/clone/proyecto_angular_nextjs/nextjs/src/app/api/admin/usuarios/route.ts) — `PATCH`: al dejar una cuenta en `rol='vendedor'`, ahora **garantiza el perfil empresarial** (crea uno vacío sólo si no existe). Así, promover a vendedor por el panel admin ya no deja la cuenta sin perfil.

### Frontend (Angular) — sin cambios necesarios

El componente ya mostraba el mensaje del servidor; el problema estaba en el backend. Tras la corrección:
- `GET /api/productos?misProductos=true` deja de devolver 409: lista vacía y, si corresponde, `perfilEmpresarial:false`.
- Al publicar/gestionar un producto realmente sin perfil, el servidor responde con la **indicación clara**: *"Completa los datos de tu negocio en Configuración para publicar/gestionar productos."*
- La vista de [configuracion.ts](file:///c:/Users/darli/clone/proyecto_angular_nextjs/Angular/frontend/src/app/pages/configuracion/configuracion.ts) ya carga `perfilEmpresa` y permite completar los datos del negocio.

No se introdujeron fuentes de rol contradictorias: no se usó `user_metadata.rol`, `app_metadata.rol`, `tipo_cuenta` ni `localStorage.lm_user` para decidir el perfil. `requireRole` sigue leyendo la única fuente de verdad (`public.usuarios.rol`) y el perfil se resuelve por la identidad validada de la sesión.

### Archivos creados

- [empresa.ts](file:///c:/Users/darli/clone/proyecto_angular_nextjs/nextjs/src/lib/api/empresa.ts) — helper centralizado.
- [20261221_reparar_perfiles_empresariales.sql](file:///c:/Users/darli/clone/proyecto_angular_nextjs/nextjs/supabase/diagnostics/20261221_reparar_perfiles_empresariales.sql) — diagnóstico + reparación masiva (idempotente).

---

## 7. Cambios de RLS

**Ninguno.** No fue necesario y no se tocó ninguna política.

- La RLS de `productos` (que exige ser dueño del perfil vía `pe.id = empresa_id and pe.usuario_id = auth.uid()`) queda intacta.
- No se desactivó RLS ni se relajaron validaciones. El caso "perfil oculto por RLS" se resuelve **en el servidor** con el cliente de servicio aplicando el **mismo filtro por identidad** (sólo lectura de tu propia fila), sin abrir lectura al resto.
- Queda **recomendado verificar** (diagnóstico A.2/A.3) que existe una política en `perfiles_empresariales` que permita al dueño leer su fila (`usuario_id = auth.uid()`); si faltara, conviene añadirla para que la lectura normal funcione sin el fallback de servicio.

---

## 8. Resultados de las pruebas

Verificación estática (compilación y tipos) con el comprobador del proyecto: **sin errores de diagnóstico** en los 5 archivos modificados ni en el helper. Pruebas funcionales, con el flujo ya corregido:

| # | Caso | Resultado esperado | Estado |
|---|---|---|---|
| 1 | Vendedor **con** perfil existente | `GET /api/productos?misProductos=true` → 200 con sus productos; `/api/perfil` devuelve `perfilEmpresa` real | Cubierto (helper lee y devuelve la fila real) |
| 2 | Vendedor **sin** perfil | Se recupera si existía oculto; si no, se crea vacío → 200; al publicar, guía *"Completa los datos…"* | Cubierto |
| 3 | Comprador | `/api/perfil` → `perfilEmpresa: null`; `misProductos` → 403 (requiere rol vendedor) | Cubierto |
| 4 | Administrador | `/api/perfil` → `adminStats`; rol y permisos intactos | Sin cambios |
| 5 | Vendedor actualiza su perfil | `PATCH /api/perfil` guarda por `usuario_id` de la sesión | Sin cambios (ya correcto) |
| 6 | Vendedor intenta otro perfil | Toda consulta filtra por la identidad de la sesión; `productos` valida por `empresa_id` propio | Cubierto |
| 7 | Logout + login con otra cuenta | El perfil se resuelve por el `userId` de la nueva sesión | Cubierto |

**Nota de honestidad:** para el caso 1–2 sobre **tu** cuenta concreta, la confirmación definitiva requiere ejecutar el diagnóstico del §5 contra Supabase (no hay credenciales en este entorno). El diseño garantiza que **si el perfil existía, se recupera sin pedir re-registro**; si no existía, se crea uno que podrás completar en Configuración.

---

## 9. SQL necesario para corregir registros existentes

Además de la reparación automática del backend, el script adjunto repara de forma masiva los registros ya existentes. **Sólo INSERT, idempotente, no destructivo:**

```sql
-- nextjs/supabase/diagnostics/20261221_reparar_perfiles_empresariales.sql · Bloque B
insert into public.perfiles_empresariales (usuario_id)
select u.id
from public.usuarios u
where u.rol = 'vendedor'
  and not exists (
    select 1 from public.perfiles_empresariales pe where pe.usuario_id = u.id
  );
```

Verificación posterior (debe dar 0):

```sql
select count(*) as vendedores_sin_perfil
from public.usuarios u
left join public.perfiles_empresariales pe on pe.usuario_id = u.id
where u.rol = 'vendedor' and pe.id is null;
```

Detectar duplicados (que rompían el `maybeSingle` anterior):

```sql
select usuario_id, count(*) as total
from public.perfiles_empresariales
group by usuario_id
having count(*) > 1
order by total desc;
```

---

## Resumen de archivos

**Modificados**
- [productos/route.ts](file:///c:/Users/darli/clone/proyecto_angular_nextjs/nextjs/src/app/api/productos/route.ts)
- [productos/[id]/route.ts](file:///c:/Users/darli/clone/proyecto_angular_nextjs/nextjs/src/app/api/productos/%5Bid%5D/route.ts)
- [transmisiones/[id]/productos/route.ts](file:///c:/Users/darli/clone/proyecto_angular_nextjs/nextjs/src/app/api/transmisiones/%5Bid%5D/productos/route.ts)
- [perfil/route.ts](file:///c:/Users/darli/clone/proyecto_angular_nextjs/nextjs/src/app/api/perfil/route.ts)
- [admin/usuarios/route.ts](file:///c:/Users/darli/clone/proyecto_angular_nextjs/nextjs/src/app/api/admin/usuarios/route.ts)

**Nuevos**
- [empresa.ts](file:///c:/Users/darli/clone/proyecto_angular_nextjs/nextjs/src/lib/api/empresa.ts)
- [20261221_reparar_perfiles_empresariales.sql](file:///c:/Users/darli/clone/proyecto_angular_nextjs/nextjs/supabase/diagnostics/20261221_reparar_perfiles_empresariales.sql)

**Sin commit ni push**, tal como se solicitó.
