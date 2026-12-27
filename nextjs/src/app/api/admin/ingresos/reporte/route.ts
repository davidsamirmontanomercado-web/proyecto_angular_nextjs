import { cors, requireUser, requireRole, mapErrorBD } from '@/lib/api/http';
import { createAdminSupabase } from '@/lib/supabase/server';
import { respuestaXlsx, marcaTiempo, fechaReporte, type CeldaXlsx, type ColumnaXlsx } from '@/lib/xlsx';

const CORS = cors('GET, OPTIONS');

// Anchos pensados para que cada dato (incluida la fecha) se vea sin recortes.
const COLUMNAS: ColumnaXlsx[] = [
  { encabezado: 'Pedido', ancho: 9, tipo: 'centrado' },
  { encabezado: 'Fecha', ancho: 18, tipo: 'centrado' },
  { encabezado: 'Estado del pedido', ancho: 17, tipo: 'centrado' },
  { encabezado: 'Estado del pago', ancho: 20, tipo: 'centrado' },
  { encabezado: 'Método de pago', ancho: 15, tipo: 'centrado' },
  { encabezado: 'Comprador', ancho: 24 },
  { encabezado: 'Correo del comprador', ancho: 28 },
  { encabezado: 'Vendedor', ancho: 24 },
  { encabezado: 'Correo del vendedor', ancho: 28 },
  { encabezado: 'Moneda', ancho: 9, tipo: 'centrado' },
  { encabezado: 'Total', ancho: 15, tipo: 'moneda' }
];

export function OPTIONS(request: Request) {
  return CORS.empty(request);
}

/**
 * Reporte en Excel del detalle de ingresos de la plataforma: TODOS los pedidos
 * (cualquier método de pago) con su monto. Sólo para administradores; requiere
 * service_role para leer la base completa.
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
        id, total, estado, pago_estado, metodo_pago, created_at,
        comprador:usuarios!comprador_id(nombre, correo),
        vendedor:usuarios!vendedor_id(nombre, correo)
      `)
      .order('created_at', { ascending: false });

    if (error) {
      const mapped = mapErrorBD(error);
      return CORS.json(request, { error: mapped?.mensaje || 'No se pudo generar el reporte.' }, mapped?.status || 500);
    }

    const filas: CeldaXlsx[][] = [];
    let totalIngresos = 0;

    for (const p of (data ?? []) as Array<Record<string, any>>) {
      const total = Number(p.total) || 0;
      if (p.estado !== 'cancelado') {
        totalIngresos += total;
      }
      filas.push([
        Number(p.id) || 0,
        fechaReporte(p.created_at),
        String(p.estado ?? ''),
        String(p.pago_estado ?? ''),
        String(p.metodo_pago ?? ''),
        p.comprador?.nombre ?? '',
        p.comprador?.correo ?? '',
        p.vendedor?.nombre ?? '',
        p.vendedor?.correo ?? '',
        'COP',
        total
      ]);
    }

    return respuestaXlsx({
      nombreHoja: 'Ingresos',
      columnas: COLUMNAS,
      filas,
      totales: ['TOTALES (sin cancelados)', '', '', '', '', '', '', '', '', 'COP', totalIngresos],
      nombreArchivo: `ingresos-livemarket-${marcaTiempo()}.xlsx`,
      encabezadosExtra: CORS.headers(request)
    });
  } catch (err) {
    console.error('[Admin Ingresos Reporte] Error inesperado:', err);
    return CORS.json(request, { error: 'Error interno del servidor.' }, 500);
  }
}
