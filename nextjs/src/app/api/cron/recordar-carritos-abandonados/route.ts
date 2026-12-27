import { NextResponse } from 'next/server';
import { createAdminSupabase } from '@/lib/supabase/server';
import { crearNotificacion } from '@/lib/notificaciones';
import { enviarCompradorCarritoAbandonado } from '@/lib/emails';

// GET /api/cron/recordar-carritos-abandonados
//
// Recorre los carritos que llevan más de N horas sin actividad y envía al
// comprador un correo + una notificación in-app ("dejaste productos sin
// comprar"). Se marca `recordatorio_enviado` para no repetirlo.
//
// Usa la clave de servicio (SUPABASE_SERVICE_ROLE_KEY) porque opera sobre los
// carritos de TODOS los usuarios, sin sesión. Está protegido por CRON_SECRET.
//
// Ventana de abandono configurable con la variable de entorno
// CARRITO_RECORDATORIO_HORAS (por defecto 12).

const HORAS_ABANDONO = Math.max(1, Number(process.env.CARRITO_RECORDATORIO_HORAS) || 12);

function autorizado(request: Request): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return false;

  const header = request.headers.get('authorization') ?? '';
  if (header === `Bearer ${secret}`) return true;

  // Permite una ejecución manual: `...?secret=...` sin exponerlo en la respuesta.
  const url = new URL(request.url);
  return url.searchParams.get('secret') === secret;
}

interface ItemCarritoGuardado {
  nombre?: string;
  cantidad?: number;
  precio_unitario?: number;
}

export async function GET(request: Request) {
  if (!autorizado(request)) {
    return NextResponse.json({ error: 'No autorizado.' }, { status: 401 });
  }

  try {
    const admin = await createAdminSupabase();

    const limite = new Date(Date.now() - HORAS_ABANDONO * 60 * 60 * 1000).toISOString();

    const { data: carritos, error } = await admin
      .schema('public')
      .from('carritos')
      .select('id, usuario_id, items, items_count, total, actualizado_at')
      .eq('estado', 'activo')
      .eq('recordatorio_enviado', false)
      .gt('items_count', 0)
      .lt('actualizado_at', limite);

    if (error) {
      console.error('[Cron carritos] Error leyendo carritos:', error);
      return NextResponse.json({ error: 'Error interno del servidor.' }, { status: 500 });
    }

    const lista = carritos ?? [];
    if (!lista.length) {
      return NextResponse.json({ data: { horas: HORAS_ABANDONO, revisados: 0, recordados: [] } });
    }

    // Datos de contacto de los dueños de esos carritos.
    const usuarioIds = Array.from(new Set(lista.map((c) => c.usuario_id)));
    const { data: usuarios } = await admin
      .schema('public')
      .from('usuarios')
      .select('id, nombre, correo')
      .in('id', usuarioIds);

    const contacto = new Map<string, { nombre: string; correo: string }>();
    for (const u of usuarios ?? []) {
      contacto.set(String(u.id), { nombre: u.nombre ?? 'cliente', correo: u.correo ?? '' });
    }

    const angularUrl = (process.env.NEXT_PUBLIC_ANGULAR_URL || '').trim().replace(/\/+$/, '');
    const url = angularUrl ? `${angularUrl}/comprar` : undefined;

    const recordados: string[] = [];

    for (const c of lista) {
      const usuarioId = String(c.usuario_id);
      const datos = contacto.get(usuarioId);
      if (!datos?.correo) continue;

      const items = (Array.isArray(c.items) ? c.items : []).map((it: ItemCarritoGuardado) => ({
        nombre: String(it?.nombre ?? 'Producto').slice(0, 200),
        cantidad: Math.max(1, Math.floor(Number(it?.cantidad) || 1)),
        precioUnitario: Number(it?.precio_unitario) || 0,
      }));

      try {
        await enviarCompradorCarritoAbandonado(
          { nombre: datos.nombre, items, total: Number(c.total) || 0, url },
          datos.correo
        );
      } catch (mailErr) {
        console.error(`[Cron carritos] No se pudo enviar el correo al carrito ${c.id}:`, mailErr);
      }

      await crearNotificacion(admin, {
        usuario_id: usuarioId,
        tipo: 'carrito',
        titulo: 'Dejaste productos en tu carrito',
        mensaje: `Tienes ${c.items_count} producto(s) esperándote. Termina tu compra cuando quieras.`,
        enlace: '/comprar',
      });

      const { error: errorUpdate } = await admin
        .schema('public')
        .from('carritos')
        .update({ recordatorio_enviado: true, recordatorio_enviado_at: new Date().toISOString() })
        .eq('id', c.id);

      if (errorUpdate) {
        console.error(`[Cron carritos] No se pudo marcar el carrito ${c.id}:`, errorUpdate);
        continue;
      }

      recordados.push(usuarioId);
    }

    return NextResponse.json({
      data: { horas: HORAS_ABANDONO, revisados: lista.length, recordados }
    });
  } catch (err) {
    console.error('[Cron carritos] Error inesperado:', err);
    return NextResponse.json({ error: 'Error interno del servidor.' }, { status: 500 });
  }
}
