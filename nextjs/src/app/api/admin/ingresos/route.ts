import { cors, requireUser, requireRole, mapErrorBD } from '@/lib/api/http';
import { createAdminSupabase } from '@/lib/supabase/server';

const CORS = cors('GET, OPTIONS');

// Colombia no tiene horario de verano: UTC-5 fijo. Se usa para agrupar por el
// día/mes real del negocio y no por el día UTC del servidor.
const OFFSET_COLOMBIA_MS = 5 * 60 * 60 * 1000;

const ESTADOS = ['pendiente', 'confirmado', 'enviado', 'entregado', 'cancelado'] as const;
const METODOS = ['transferencia', 'contraentrega'] as const;

// Estados de pago donde el dinero ya entró a la plataforma pero aún NO se ha
// desembolsado al vendedor (modelo escrow de LiveMarket).
const PAGO_POR_DESEMBOLSAR = ['reportado', 'verificado', 'liberacion_pendiente'];
const PAGO_REEMBOLSO = ['reembolso_pendiente', 'reembolsado'];

const MESES_CORTOS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

export function OPTIONS(request: Request) {
  return CORS.empty(request);
}

const aNumero = (valor: unknown): number => {
  const n = Number(valor);
  return Number.isFinite(n) ? n : 0;
};

const pad = (n: number): string => String(n).padStart(2, '0');

/** Fecha "de pared" en Colombia (se trata el instante desplazado con getUTC*). */
function partesColombia(fecha: Date): { y: number; m: number; d: number } {
  const local = new Date(fecha.getTime() - OFFSET_COLOMBIA_MS);
  return { y: local.getUTCFullYear(), m: local.getUTCMonth(), d: local.getUTCDate() };
}

function claveDia(fecha: Date): string {
  const { y, m, d } = partesColombia(fecha);
  return `${y}-${pad(m + 1)}-${pad(d)}`;
}

function claveMes(fecha: Date): string {
  const { y, m } = partesColombia(fecha);
  return `${y}-${pad(m + 1)}`;
}

/** Imagen principal de un producto a partir de su columna jsonb `imagenes`. */
function imagenPrincipal(imagenes: unknown): string | null {
  let lista: unknown = imagenes;
  if (typeof lista === 'string') {
    try {
      lista = JSON.parse(lista);
    } catch {
      return typeof imagenes === 'string' && imagenes ? imagenes : null;
    }
  }
  if (Array.isArray(lista) && lista.length) {
    const primera = lista[0];
    return typeof primera === 'string' ? primera : null;
  }
  return null;
}

/**
 * Panel de ingresos de la plataforma (solo administradores).
 * Agrega TODOS los pedidos: dinero ingresado, retenido (escrow), liberado y
 * reembolsado, además de pedidos por estado, tendencias y tops.
 */
export async function GET(request: Request) {
  const auth = await requireUser(request);
  if (!auth.ok) return CORS.json(request, { error: auth.mensaje }, auth.status);

  const permiso = await requireRole(auth, ['administrador']);
  if (!permiso.ok) return CORS.json(request, { error: permiso.mensaje }, permiso.status);

  try {
    const admin = await createAdminSupabase();
    const { data, error } = await admin
      .from('pedidos')
      .select(`
        id, total, subtotal, descuento, estado, pago_estado, metodo_pago, created_at,
        comprador_id, vendedor_id,
        vendedor:usuarios!vendedor_id(nombre, correo)
      `)
      .order('created_at', { ascending: false });

    if (error) {
      console.error('[Admin Ingresos] Error leyendo pedidos:', error);
      const mapped = mapErrorBD(error);
      return CORS.json(request, { error: mapped?.mensaje || 'No se pudieron calcular los ingresos.' }, mapped?.status || 500);
    }

    const lista = (data ?? []) as Array<Record<string, any>>;
    const noCancelados = lista.filter((p) => p.estado !== 'cancelado');
    const suma = (filas: Array<Record<string, any>>) => filas.reduce((acc, p) => acc + aNumero(p.total), 0);

    const ahora = new Date();
    const mesActual = claveMes(ahora);
    const mesAnterior = claveMes(new Date(ahora.getTime() - OFFSET_COLOMBIA_MS - 28 * 24 * 60 * 60 * 1000));
    const diaHoy = claveDia(ahora);

    const ingresosTotales = suma(noCancelados);
    const ingresosMes = suma(noCancelados.filter((p) => claveMes(new Date(String(p.created_at))) === mesActual));
    const ingresosMesAnterior = suma(noCancelados.filter((p) => claveMes(new Date(String(p.created_at))) === mesAnterior));
    const ventasHoy = suma(noCancelados.filter((p) => claveDia(new Date(String(p.created_at))) === diaHoy));

    // Escrow: dinero que entró y aún NO se desembolsa (solo por transferencia).
    const totalRetenido = suma(
      noCancelados.filter(
        (p) => p.metodo_pago === 'transferencia' && PAGO_POR_DESEMBOLSAR.includes(String(p.pago_estado))
      )
    );
    const totalLiberado = suma(noCancelados.filter((p) => String(p.pago_estado) === 'liberado'));
    const totalReembolsado = suma(
      noCancelados.filter((p) => PAGO_REEMBOLSO.includes(String(p.pago_estado)))
    );

    const pedidosNoCancelados = noCancelados.length;
    const pedidosMes = lista.filter((p) => claveMes(new Date(String(p.created_at))) === mesActual).length;
    const ticketPromedio = pedidosNoCancelados > 0 ? ingresosTotales / pedidosNoCancelados : 0;
    const variacionMesPct =
      ingresosMesAnterior > 0 ? ((ingresosMes - ingresosMesAnterior) / ingresosMesAnterior) * 100 : null;

    const compradoresActivos = new Set(noCancelados.map((p) => String(p.comprador_id ?? '')).filter(Boolean)).size;
    const vendedoresActivos = new Set(noCancelados.map((p) => String(p.vendedor_id ?? '')).filter(Boolean)).size;

    // Pedidos por estado (cantidad + monto).
    const porEstado = ESTADOS.map((estado) => {
      const filas = lista.filter((p) => p.estado === estado);
      return { estado, cantidad: filas.length, total: suma(filas) };
    });

    // Dinero y pedidos por método de pago.
    const porMetodo = METODOS.map((metodo) => {
      const filas = noCancelados.filter((p) => p.metodo_pago === metodo);
      return { metodo, cantidad: filas.length, total: suma(filas) };
    });

    // Tendencia de los últimos 14 días (incluye hoy), sin cancelados.
    const tendencia: Array<{ fecha: string; label: string; total: number; pedidos: number }> = [];
    for (let i = 13; i >= 0; i--) {
      const fecha = new Date(ahora.getTime() - i * 24 * 60 * 60 * 1000);
      const clave = claveDia(fecha);
      const filas = noCancelados.filter((p) => claveDia(new Date(String(p.created_at))) === clave);
      const { d, m } = partesColombia(fecha);
      tendencia.push({ fecha: clave, label: `${pad(d)}/${pad(m + 1)}`, total: suma(filas), pedidos: filas.length });
    }

    // Últimos 6 meses (incluye el actual), sin cancelados.
    const porMes: Array<{ mes: string; label: string; total: number }> = [];
    for (let i = 5; i >= 0; i--) {
      const fecha = new Date(ahora.getTime() - OFFSET_COLOMBIA_MS);
      fecha.setUTCMonth(fecha.getUTCMonth() - i, 1);
      const clave = `${fecha.getUTCFullYear()}-${pad(fecha.getUTCMonth() + 1)}`;
      const filas = noCancelados.filter((p) => claveMes(new Date(String(p.created_at))) === clave);
      porMes.push({ mes: clave, label: MESES_CORTOS[fecha.getUTCMonth()], total: suma(filas) });
    }

    // Vendedores que más facturan (sin cancelados).
    const porVendedor = new Map<string, { vendedor_id: string; nombre: string; correo: string | null; cantidad: number; ingresos: number }>();
    for (const p of noCancelados) {
      const vid = String(p.vendedor_id ?? '');
      if (!vid) continue;
      const vendedor = Array.isArray(p.vendedor) ? p.vendedor[0] : p.vendedor;
      const actual = porVendedor.get(vid) ?? {
        vendedor_id: vid,
        nombre: String(vendedor?.nombre ?? 'Vendedor'),
        correo: vendedor?.correo ?? null,
        cantidad: 0,
        ingresos: 0
      };
      actual.cantidad += 1;
      actual.ingresos += aNumero(p.total);
      porVendedor.set(vid, actual);
    }
    const topVendedores = Array.from(porVendedor.values())
      .sort((a, b) => b.ingresos - a.ingresos)
      .slice(0, 5);

    // Productos más vendidos (agregado de pedido_items, sin pedidos cancelados).
    const idsNoCancelados = noCancelados.map((p) => p.id);
    const acumulado = new Map<string, { producto_id: string; nombre: string; imagen: string | null; cantidad: number; ingresos: number }>();

    if (idsNoCancelados.length) {
      const { data: items, error: itemsError } = await admin
        .from('pedido_items')
        .select('pedido_id, cantidad, precio_unitario, producto:productos(id, nombre, imagenes)')
        .in('pedido_id', idsNoCancelados);

      if (itemsError) {
        console.error('[Admin Ingresos] Error leyendo items:', itemsError.message);
      } else {
        for (const item of (items ?? []) as Array<Record<string, any>>) {
          const producto = Array.isArray(item.producto) ? item.producto[0] : item.producto;
          const pid = String(producto?.id ?? '');
          if (!pid) continue;
          const cantidad = aNumero(item.cantidad);
          const ingresos = cantidad * aNumero(item.precio_unitario);
          const actual = acumulado.get(pid) ?? {
            producto_id: pid,
            nombre: String(producto?.nombre ?? 'Producto'),
            imagen: imagenPrincipal(producto?.imagenes),
            cantidad: 0,
            ingresos: 0
          };
          actual.cantidad += cantidad;
          actual.ingresos += ingresos;
          acumulado.set(pid, actual);
        }
      }
    }

    const topProductos = Array.from(acumulado.values())
      .sort((a, b) => b.cantidad - a.cantidad || b.ingresos - a.ingresos)
      .slice(0, 5);

    return CORS.json(
      request,
      {
        data: {
          moneda: 'COP',
          resumen: {
            ingresosTotales,
            ingresosMes,
            ingresosMesAnterior,
            variacionMesPct,
            ventasHoy,
            ticketPromedio,
            pedidosTotales: lista.length,
            pedidosMes,
            totalRetenido,
            totalLiberado,
            totalReembolsado,
            compradoresActivos,
            vendedoresActivos
          },
          porEstado,
          porMetodo,
          tendencia,
          porMes,
          topProductos,
          topVendedores
        }
      },
      200
    );
  } catch (err) {
    console.error('[Admin Ingresos] Error inesperado:', err);
    return CORS.json(request, { error: 'Error interno del servidor.' }, 500);
  }
}
