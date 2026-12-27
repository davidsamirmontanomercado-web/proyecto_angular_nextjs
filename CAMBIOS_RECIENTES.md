# Cambios recientes en LiveMarket

Documento que resume **qué se cambió** en las últimas funcionalidades y **cómo se usan
dentro de la página**. Está pensado para probar en producción y entender dónde está
cada cosa.

- **Frontend:** Angular (`Angular/frontend`) → desplegado en Vercel.
- **Backend:** Next.js (`nextjs`) → desplegado en Vercel.
- **Base de datos:** Supabase (proyecto `rddkenpjfoposwntcsyn`).

---

## 1) Dashboard de ventas del vendedor

**Qué es:** una pestaña nueva **"Ventas"** dentro del panel del vendedor que muestra
las métricas reales de su negocio (no datos simulados).

**Cómo se usa en la página:**
1. Inicia sesión con una cuenta de **vendedor**.
2. Entra a **Tienda** (`/comprar`) y elige la vista **"Mi tienda"**.
3. Abre la pestaña **Ventas**.

**Qué muestra:** ingresos del mes, comparación con el mes anterior, ingresos totales,
monto **liberado** y **pendiente de desembolso** (modelo escrow), ventas de hoy, ticket
promedio, tendencia de los últimos 14 días, ventas por mes (6 meses), pedidos por estado
y el top 5 de productos más vendidos.

**Cómo funciona:**
- Backend: [`nextjs/src/app/api/vendedor/estadisticas/route.ts`](nextjs/src/app/api/vendedor/estadisticas/route.ts)
  (`GET /api/vendedor/estadisticas`). Agrega únicamente los pedidos donde el usuario
  autenticado es el vendedor (RLS) y calcula todo en **zona horaria de Colombia (UTC-5)**.
- Frontend: [`Angular/frontend/src/app/pages/vendedor-ventas/`](Angular/frontend/src/app/pages/vendedor-ventas/),
  embebido como pestaña en [`comprar-productos.html`](Angular/frontend/src/app/pages/comprar-productos/comprar-productos.html).

---

## 2) Centro de notificaciones in-app (la "campanita")

**Qué es:** un ícono de campana en la barra de navegación con un **badge** de avisos sin
leer y un panel desplegable con las novedades del usuario.

**Cómo se usa en la página:**
1. Al iniciar sesión, aparece la campana en el navbar (escritorio y móvil).
2. Toca la campana → se abre el panel con la lista de avisos.
3. Al tocar una notificación, se marca como leída y **navega a la sección** relacionada.
4. Botones para **marcar todas como leídas** y **limpiar todo**.

**Qué avisos genera:**
- **Comprador:** "Pedido #X creado" al registrar su compra.
- **Vendedor:** "Nuevo pedido #X" y "Cupón usado" cuando entra una venta.
- **Cambio de estado:** aviso a la contraparte cuando el pedido avanza.
- **Pagos:** pago liberado, devolución registrada o pago rechazado.

**Cómo funciona:**
- Backend: [`nextjs/src/app/api/notificaciones/route.ts`](nextjs/src/app/api/notificaciones/route.ts)
  (`GET` listar + contador, `PATCH` marcar leída/todas, `DELETE` limpiar). Las crea el
  backend con `service_role` mediante [`nextjs/src/lib/notificaciones.ts`](nextjs/src/lib/notificaciones.ts)
  (es **"best-effort"**: si falla, nunca tumba la creación del pedido ni el pago).
- Frontend: [`Angular/frontend/src/app/services/notificaciones.service.ts`](Angular/frontend/src/app/services/notificaciones.service.ts)
  (señales compartidas) y [`Angular/frontend/src/app/shared/campanita/`](Angular/frontend/src/app/shared/campanita/).
  Se refresca sola cada 60 s.
- **Base de datos:** requiere la migración
  [`20261226130000_notificaciones.sql`](nextjs/supabase/migrations/20261226130000_notificaciones.sql).

> **Importante:** la tabla se crea con `service_role`. Si en Supabase no se aplican los
> `GRANT` de escritura para `service_role`, el backend inserta en silencio y la campanita
> se ve vacía. La migración ya los incluye.

---

## 3) Búsqueda + filtros avanzados en la tienda

**Qué es:** la barra de búsqueda y el bloque de filtros del catálogo (`/comprar`).

**Cómo se usa en la página:**
1. Entra a **Tienda** (`/comprar`).
2. Usa el buscador (Enter o botón **Buscar**) y los filtros. Cada cambio recarga el
   catálogo automáticamente.
3. El botón **Limpiar Filtros** aparece solo cuando hay algún filtro activo.

**Filtros disponibles:**
| Filtro | Qué hace |
|---|---|
| Búsqueda de texto | Busca por nombre y descripción del producto |
| Categoría | Limita a una categoría |
| Tienda | Limita a un vendedor (empresa) |
| Rango de precio | Precio mínimo y máximo |
| Ordenar por | Recientes, precio ↑/↓, nombre A-Z |
| Condición | **Nuevo** o **usado** |
| Calificación del vendedor | **3★ / 4★ / 4.5★** o más |
| Solo disponibles | Oculta productos agotados (stock 0) |

**Cómo funciona:**
- Backend: [`nextjs/src/app/api/productos/route.ts`](nextjs/src/app/api/productos/route.ts)
  (`GET /api/productos`) acepta `q`, `categoria`, `vendedorId`, `minPrecio`, `maxPrecio`,
  `orden`, `condicion`, `disponibles` y `minCalificacion`. La calificación se resuelve con
  la vista `vendedores_calificacion`. Estos filtros solo aplican al catálogo público, no a
  "mis productos".
- Frontend: [`comprar-productos.ts`](Angular/frontend/src/app/pages/comprar-productos/comprar-productos.ts)
  y [`comprar-productos.html`](Angular/frontend/src/app/pages/comprar-productos/comprar-productos.html).

---

## 4) Cupones y descuentos

**Qué es:** códigos de descuento que crea cada vendedor para sus propios productos.

**Cómo se usa en la página:**
- **Vendedor:** entra a "Mi tienda" → pestaña **Cupones** → crea el código (por
  **porcentaje** o **monto fijo**, con compra mínima, límite de usos y fecha de
  expiración). Puede activarlos/pausarlos.
- **Comprador:** en el checkout, paso **Revisión**, escribe el código y pulsa **Aplicar**.
  El sistema valida contra el servidor y recalcula el **total con descuento**.

**Cómo funciona:**
- Backend: `/api/cupones` (+ `/api/cupones/validar`). El descuento se **recalcula siempre
  en el servidor** al crear el pedido (anti-manipulación). Un cupón solo aplica a los
  productos del vendedor que lo creó.
- Frontend: [`cupones.service.ts`](Angular/frontend/src/app/services/cupones.service.ts)
  y [`vendedor-cupones/`](Angular/frontend/src/app/pages/vendedor-cupones/).
- **Base de datos:** requiere
  [`20261226120000_cupones.sql`](nextjs/supabase/migrations/20261226120000_cupones.sql)
  (tabla `cupones` + columnas `subtotal`, `descuento`, `cupon_codigo` en `pedidos`).

---

## 5) Favoritos (lista de deseos)

**Qué es:** guardar productos con un corazón y verlos en el perfil.

**Cómo se usa en la página:**
1. En la tienda o en una transmisión, toca el **corazón** de un producto.
2. Ve a **Mi perfil** para ver la lista de favoritos.

**Cómo funciona:**
- Backend: `/api/favoritos` (`GET` listar + ids, `POST` guardar, `DELETE` quitar).
- Frontend: [`favoritos.service.ts`](Angular/frontend/src/app/services/favoritos.service.ts)
  con señal compartida, para que el corazón y el contador se mantengan sincronizados.
- **Base de datos:** requiere
  [`20261225120000_favoritos.sql`](nextjs/supabase/migrations/20261225120000_favoritos.sql).

---

## Estado de migraciones en Supabase

Estas migraciones son **manuales** (SQL Editor de Supabase) y activan las funciones. Si no
están aplicadas, el sistema **degrada sin romperse** (no da error 500, pero la función no
opera al 100%).

| Función | Migración | Estado |
|---|---|---|
| Notificaciones (campanita) | `20261226130000_notificaciones.sql` | Aplicada |
| Favoritos | `20261225120000_favoritos.sql` | **Pendiente** |
| Cupones | `20261226120000_cupones.sql` | **Pendiente** |

---

## Resumen de commits de referencia

| Commit | Cambio |
|---|---|
| `56fdab8` | Dashboard de ventas del vendedor (Feature #1) |
| `3ae7709` | Campanita de notificaciones in-app (Feature #2) |
| `e977298` | Aviso al comprador al crear pedido + `GRANT` de `service_role` |
| `261b69f` | Filtros avanzados de la tienda: condición, disponibilidad y calificación (Feature #3) |

> Después de cada push a `main`, Vercel redepliega automáticamente el frontend y el backend.
