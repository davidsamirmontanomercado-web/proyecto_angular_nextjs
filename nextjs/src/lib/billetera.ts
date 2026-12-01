import { createAdminSupabase } from '@/lib/supabase/server';

// =============================================================================
// Billetera interna (saldo por usuario)
// -----------------------------------------------------------------------------
// Centraliza el abono de saldos y el registro de movimientos. Se ejecuta con la
// llave de servicio (service_role) porque, al rechazar el vendedor, hay que
// acreditar al COMPRADOR: un usuario no puede escribir la billetera de otro.
// =============================================================================

export type TipoMovimiento = 'venta' | 'reembolso' | 'ajuste';

export interface AcreditarParams {
  usuarioId: string;
  monto: number;
  tipo: TipoMovimiento;
  pedidoId: number;
  descripcion: string;
}

/**
 * Suma `monto` al saldo del usuario y registra el movimiento.
 * Devuelve el saldo resultante. Nunca lanza: informa el error.
 */
export async function acreditarBilletera(
  params: AcreditarParams
): Promise<{ ok: boolean; saldo?: number; error?: string }> {
  const { usuarioId, monto, tipo, pedidoId, descripcion } = params;

  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return { ok: false, error: 'SUPABASE_SERVICE_ROLE_KEY no está configurada.' };
  }

  try {
    const admin = await createAdminSupabase();

    const { data: actual } = await admin
      .from('billeteras')
      .select('saldo')
      .eq('usuario_id', usuarioId)
      .maybeSingle();

    const nuevoSaldo = Number(actual?.saldo ?? 0) + Number(monto || 0);

    const { error: upsertErr } = await admin
      .from('billeteras')
      .upsert({ usuario_id: usuarioId, saldo: nuevoSaldo }, { onConflict: 'usuario_id' });

    if (upsertErr) {
      console.error('[Billetera] Error al actualizar el saldo:', upsertErr);
      return { ok: false, error: upsertErr.message };
    }

    const { error: movErr } = await admin.from('movimientos_billetera').insert({
      usuario_id: usuarioId,
      pedido_id: pedidoId,
      tipo,
      monto,
      descripcion,
    });

    if (movErr) {
      // El saldo ya se actualizó; sólo falla la traza del movimiento.
      console.error('[Billetera] Error al registrar el movimiento:', movErr);
    }

    return { ok: true, saldo: nuevoSaldo };
  } catch (err: any) {
    console.error('[Billetera] Error inesperado:', err);
    return { ok: false, error: err?.message || 'Error inesperado.' };
  }
}
