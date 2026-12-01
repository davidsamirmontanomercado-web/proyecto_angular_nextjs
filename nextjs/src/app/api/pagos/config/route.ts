import { cors, requireUser } from '@/lib/api/http';
import { getInfoPagoTransferencia } from '@/lib/pago';

const CORS = cors('GET, OPTIONS');

export function OPTIONS(request: Request) {
  return CORS.empty(request);
}

/**
 * Devuelve los datos de la cuenta receptora de transferencias (plataforma).
 * Requiere sesión: sólo se muestran a usuarios autenticados que van a pagar.
 */
export async function GET(request: Request) {
  const auth = await requireUser(request);
  if (!auth.ok) return CORS.json(request, { error: auth.mensaje }, auth.status);

  const info = getInfoPagoTransferencia();

  return CORS.json(request, { data: info, configurado: !!info }, 200);
}
