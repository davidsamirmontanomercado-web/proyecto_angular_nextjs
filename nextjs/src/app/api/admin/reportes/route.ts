import { cors, requireUser, requireRole, mapErrorBD } from '@/lib/api/http';
import { createAdminSupabase } from '@/lib/supabase/server';
import { aCsv, respuestaCsv, marcaTiempo, fechaReporte, type CeldaCsv } from '@/lib/csv';

const CORS = cors('GET, OPTIONS');

export function OPTIONS(request: Request) {
  return CORS.empty(request);
}

/**
 * Reporte de todos los movimientos de pago por transferencia (escrow) en CSV.
 * Sólo para administradores; requiere service_role para leer la base completa.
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
        *,
        comprador:usuarios!comprador_id(nombre, correo),
        vendedor:usuarios!vendedor_id(nombre, correo)
      `)
      .eq('metodo_pago', 'transferencia')
      .order('created_at', { ascending: false });

    if (error) {
      const mapped = mapErrorBD(error);
      return CORS.json(request, { error: mapped?.mensaje || 'No se pudo generar el reporte.' }, mapped?.status || 500);
    }

    const filas: CeldaCsv[][] = [[
      'Pedido', 'Fecha', 'Estado pedido', 'Estado de pago', 'Destino', 'Comprador', 'Correo comprador',
      'Vendedor', 'Correo vendedor', 'Referencia reportada', 'Referencia de salida', 'Moneda',
      'Total retenido'
    ]];

    let retenido = 0;

    for (const p of (data ?? []) as Array<Record<string, any>>) {
      const total = Number(p.total) || 0;
      const activo = p.estado !== 'cancelado' && !['reembolsado', 'reembolso_pendiente'].includes(String(p.pago_estado));
      if (activo) {
        retenido += total;
      }
      filas.push([
        p.id,
        fechaReporte(p.created_at),
        String(p.estado ?? ''),
        String(p.pago_estado ?? ''),
        String(p.pago_destino ?? ''),
        p.comprador?.nombre ?? '',
        p.comprador?.correo ?? '',
        p.vendedor?.nombre ?? '',
        p.vendedor?.correo ?? '',
        p.pago_referencia ?? '',
        p.pago_operacion_referencia ?? '',
        'COP',
        total,
      ]);
    }

    filas.push([]);
    filas.push(['TOTALES (sin cancelados ni devueltos)', '', '', '', '', '', '', '', '', '', '', 'COP', retenido]);

    return respuestaCsv(aCsv(filas), `pagos-livemarket-${marcaTiempo()}.csv`, CORS.headers(request));
  } catch (err) {
    console.error('[Admin Reportes] Error inesperado:', err);
    return CORS.json(request, { error: 'Error interno del servidor.' }, 500);
  }
}
