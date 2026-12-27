import { cors, requireUser, mapErrorBD } from '@/lib/api/http';
import { respuestaXlsx, marcaTiempo, fechaReporte, type CeldaXlsx, type ColumnaXlsx } from '@/lib/xlsx';

const CORS = cors('GET, OPTIONS');

// Anchos pensados para que todo (incluida la fecha) se vea sin recortes.
const COLUMNAS: ColumnaXlsx[] = [
  { encabezado: 'Pedido', ancho: 9, tipo: 'centrado' },
  { encabezado: 'Fecha', ancho: 18, tipo: 'centrado' },
  { encabezado: 'Estado del pedido', ancho: 17, tipo: 'centrado' },
  { encabezado: 'Estado del pago', ancho: 18, tipo: 'centrado' },
  { encabezado: 'Método de pago', ancho: 16, tipo: 'centrado' },
  { encabezado: 'Moneda', ancho: 9, tipo: 'centrado' },
  { encabezado: 'Subtotal', ancho: 14, tipo: 'moneda' },
  { encabezado: 'Descuento', ancho: 13, tipo: 'moneda' },
  { encabezado: 'Total cobrado', ancho: 15, tipo: 'moneda' }
];

export function OPTIONS(request: Request) {
  return CORS.empty(request);
}

/**
 * Reporte de ventas del vendedor autenticado en Excel (.xlsx).
 * RLS garantiza que sólo se exportan los pedidos donde el usuario es el vendedor.
 */
export async function GET(request: Request) {
  const auth = await requireUser(request);
  if (!auth.ok) return CORS.json(request, { error: auth.mensaje }, auth.status);

  try {
    // select('*') evita fallar si aún no se aplicó la migración de cupones
    // (columnas subtotal/descuento): se exporta lo que exista en la tabla.
    const { data, error } = await auth.db
      .from('pedidos')
      .select('*')
      .eq('vendedor_id', auth.usuario.id)
      .order('created_at', { ascending: false });

    if (error) {
      const mapped = mapErrorBD(error);
      return CORS.json(request, { error: mapped?.mensaje || 'No se pudo generar el reporte.' }, mapped?.status || 500);
    }

    const filas: CeldaXlsx[][] = [];
    let bruto = 0;

    for (const p of (data ?? []) as Array<Record<string, unknown>>) {
      const total = Number(p.total) || 0;
      if (p.estado !== 'cancelado') {
        bruto += total;
      }
      filas.push([
        Number(p.id) || 0,
        fechaReporte(p.created_at),
        String(p.estado ?? ''),
        String(p.pago_estado ?? ''),
        String(p.metodo_pago ?? ''),
        'COP',
        Number(p.subtotal ?? total) || 0,
        Number(p.descuento ?? 0) || 0,
        total
      ]);
    }

    return respuestaXlsx({
      nombreHoja: 'Ventas',
      columnas: COLUMNAS,
      filas,
      totales: ['TOTALES (sin cancelados)', '', '', '', '', 'COP', null, null, bruto],
      nombreArchivo: `ventas-${marcaTiempo()}.xlsx`,
      encabezadosExtra: CORS.headers(request)
    });
  } catch (err) {
    console.error('[Vendedor Reportes] Error inesperado:', err);
    return CORS.json(request, { error: 'Error interno del servidor.' }, 500);
  }
}
