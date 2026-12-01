import { cors, requireUser, mapErrorBD } from '@/lib/api/http';

const CORS = cors('GET, OPTIONS');

export function OPTIONS(request: Request) {
  return CORS.empty(request);
}

/**
 * Devuelve el saldo y los últimos movimientos de la billetera del usuario.
 * La lectura se hace con el token del usuario (RLS: sólo su propia billetera).
 */
export async function GET(request: Request) {
  const auth = await requireUser(request);
  if (!auth.ok) return CORS.json(request, { error: auth.mensaje }, auth.status);

  const userId = auth.usuario.id;

  try {
    const [{ data: billetera }, { data: movimientos, error: movErr }] = await Promise.all([
      auth.db
        .from('billeteras')
        .select('saldo, updated_at')
        .eq('usuario_id', userId)
        .maybeSingle(),
      auth.db
        .from('movimientos_billetera')
        .select('id, pedido_id, tipo, monto, descripcion, created_at')
        .eq('usuario_id', userId)
        .order('created_at', { ascending: false })
        .limit(50),
    ]);

    if (movErr) {
      console.error('[Billetera GET] Error:', movErr);
      const mapped = mapErrorBD(movErr);
      return CORS.json(request, { error: mapped?.mensaje }, mapped?.status || 500);
    }

    return CORS.json(request, {
      data: {
        saldo: Number(billetera?.saldo ?? 0),
        movimientos: movimientos || [],
      },
    }, 200);
  } catch (err) {
    console.error('[Billetera GET] Error inesperado:', err);
    return CORS.json(request, { error: 'Error interno del servidor.' }, 500);
  }
}
