import { createClient } from '@supabase/supabase-js';
import { cors, requireUser, leerCuerpoJson, mapErrorBD, UUID_RE } from '@/lib/api/http';
import { getSupabaseEnv } from '@/lib/supabase/server';

const CORS = cors('GET, POST, OPTIONS');

// Cliente ANON sin cookies: la lectura de reseñas es pública (igual que la
// tienda), así que la misma respuesta sirve para cualquier llamador y RLS
// aplica el rol `anon` (política de lectura pública).
function createAnonSupabase() {
  const { supabaseUrl, supabaseAnonKey } = getSupabaseEnv();
  return createClient(supabaseUrl, supabaseAnonKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
  });
}

// Si la migración de reseñas todavía no se aplicó en Supabase, la tabla/vista
// no existe. En ese caso la tienda no debe romperse: se degrada a "sin
// calificaciones" en vez de devolver un 500.
function faltaMigracion(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  const code = error.code ?? '';
  const mensaje = (error.message ?? '').toLowerCase();
  return code === '42P01' || code === 'PGRST205' || mensaje.includes('does not exist');
}

export function OPTIONS(request: Request) {
  return CORS.empty(request);
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const vendedorId = (searchParams.get('vendedor_id') || '').trim();
  const vendedorIdsRaw = (searchParams.get('vendedor_ids') || '').trim();

  try {
    // Reseñas propias del comprador (para marcar en "Mis pedidos" qué pedidos
    // ya fueron calificados). Requiere sesión y se lee con su token (RLS).
    if (searchParams.get('mias') === '1') {
      const auth = await requireUser(request);
      if (!auth.ok) return CORS.json(request, { error: auth.mensaje }, auth.status);

      const { data, error } = await auth.db
        .from('resenas')
        .select('id, pedido_id, vendedor_id, calificacion, comentario, created_at')
        .eq('comprador_id', auth.usuario.id)
        .order('created_at', { ascending: false });

      if (error) {
        if (faltaMigracion(error)) return CORS.json(request, { data: [] }, 200);
        console.error('[Resenas GET mias] Error:', error);
        const mapped = mapErrorBD(error);
        return CORS.json(request, { error: mapped?.mensaje }, mapped?.status || 500);
      }
      return CORS.json(request, { data: data ?? [] }, 200);
    }

    const db = createAnonSupabase();

    // Resumen por varios vendedores: lo usan las tarjetas de producto de la
    // tienda para mostrar el promedio sin traer todas las reseñas.
    if (!vendedorId && vendedorIdsRaw) {
      const ids = Array.from(new Set(vendedorIdsRaw.split(',').map((s) => s.trim()).filter(Boolean)));
      if (!ids.length || ids.length > 100 || ids.some((id) => !UUID_RE.test(id))) {
        return CORS.json(request, { error: 'La lista de vendedores no es válida.' }, 400);
      }

      const { data, error } = await db
        .from('vendedores_calificacion')
        .select('vendedor_id, promedio, total')
        .in('vendedor_id', ids);

      if (error) {
        if (faltaMigracion(error)) return CORS.json(request, { resumenes: {} }, 200);
        console.error('[Resenas GET resumen] Error:', error);
        const mapped = mapErrorBD(error);
        return CORS.json(request, { error: mapped?.mensaje }, mapped?.status || 500);
      }

      const resumenes: Record<string, { promedio: number; total: number }> = {};
      for (const fila of data ?? []) {
        resumenes[fila.vendedor_id as string] = {
          promedio: Number(fila.promedio) || 0,
          total: Number(fila.total) || 0
        };
      }
      return CORS.json(request, { resumenes }, 200);
    }

    // Listado de reseñas de un vendedor + su promedio global.
    if (!UUID_RE.test(vendedorId)) {
      return CORS.json(request, { error: 'Indica un vendedor válido.' }, 400);
    }

    const limiteParam = Number(searchParams.get('limit'));
    const limite = Number.isFinite(limiteParam) ? Math.min(Math.max(limiteParam, 1), 50) : 30;

    const [{ data: resenas, error: resenasError }, { data: resumenFila }] = await Promise.all([
      db
        .from('resenas')
        .select('id, vendedor_id, calificacion, comentario, comprador_nombre, created_at')
        .eq('vendedor_id', vendedorId)
        .order('created_at', { ascending: false })
        .limit(limite),
      db
        .from('vendedores_calificacion')
        .select('promedio, total')
        .eq('vendedor_id', vendedorId)
        .maybeSingle()
    ]);

    if (resenasError) {
      if (faltaMigracion(resenasError)) return CORS.json(request, { data: [], resumen: null }, 200);
      console.error('[Resenas GET] Error:', resenasError);
      const mapped = mapErrorBD(resenasError);
      return CORS.json(request, { error: mapped?.mensaje }, mapped?.status || 500);
    }

    const resumen = resumenFila
      ? { promedio: Number(resumenFila.promedio) || 0, total: Number(resumenFila.total) || 0 }
      : null;

    return CORS.json(request, { data: resenas ?? [], resumen }, 200);
  } catch (err) {
    console.error('[Resenas GET] Error inesperado:', err);
    return CORS.json(request, { error: 'Error interno del servidor.' }, 500);
  }
}

export async function POST(request: Request) {
  const auth = await requireUser(request);
  if (!auth.ok) return CORS.json(request, { error: auth.mensaje }, auth.status);

  try {
    const body = (await leerCuerpoJson(request)) ?? {};
    const pedidoId = Number(body['pedido_id']);
    const calificacion = Number(body['calificacion']);
    const comentario = typeof body['comentario'] === 'string' ? body['comentario'].trim() : '';

    if (!Number.isSafeInteger(pedidoId) || pedidoId <= 0) {
      return CORS.json(request, { error: 'El pedido no es válido.' }, 400);
    }
    if (!Number.isInteger(calificacion) || calificacion < 1 || calificacion > 5) {
      return CORS.json(request, { error: 'La calificación debe estar entre 1 y 5 estrellas.' }, 400);
    }
    if (comentario.length > 600) {
      return CORS.json(request, { error: 'El comentario no puede superar los 600 caracteres.' }, 400);
    }

    // Se lee el pedido con el token del usuario: RLS sólo deja ver los pedidos
    // donde es comprador o vendedor. Se exige que sea el comprador y que esté
    // entregado (no se reseña lo que no se recibió).
    const { data: pedido, error: pedidoError } = await auth.db
      .from('pedidos')
      .select('id, comprador_id, vendedor_id, estado')
      .eq('id', pedidoId)
      .maybeSingle();

    if (pedidoError) {
      const mapped = mapErrorBD(pedidoError);
      return CORS.json(request, { error: mapped?.mensaje }, mapped?.status || 500);
    }
    if (!pedido || pedido.comprador_id !== auth.usuario.id) {
      return CORS.json(request, { error: 'El pedido no existe o no es tuyo.' }, 404);
    }
    if (pedido.estado !== 'entregado') {
      return CORS.json(request, { error: 'Sólo puedes calificar un pedido cuando ya fue entregado.' }, 409);
    }

    const { data: existente } = await auth.db
      .from('resenas')
      .select('id')
      .eq('pedido_id', pedidoId)
      .maybeSingle();
    if (existente) {
      return CORS.json(request, { error: 'Ya calificaste este pedido.' }, 409);
    }

    // Nombre del comprador: instantánea para mostrar en la reseña pública.
    const { data: usuario } = await auth.db
      .from('usuarios')
      .select('nombre')
      .eq('id', auth.usuario.id)
      .maybeSingle();
    const nombreBase =
      usuario?.nombre ||
      (typeof auth.usuario.user_metadata?.['nombre'] === 'string' ? auth.usuario.user_metadata['nombre'] : '') ||
      'Cliente';
    const compradorNombre = String(nombreBase).trim().slice(0, 120);

    const { data, error } = await auth.db
      .from('resenas')
      .insert({
        pedido_id: pedidoId,
        comprador_id: auth.usuario.id,
        vendedor_id: pedido.vendedor_id,
        calificacion,
        comentario: comentario || null,
        comprador_nombre: compradorNombre
      })
      .select()
      .single();

    if (error) {
      if (faltaMigracion(error)) {
        return CORS.json(request, { error: 'El sistema de reseñas aún no está disponible. Intenta más tarde.' }, 503);
      }
      if (error.code === '23505') {
        return CORS.json(request, { error: 'Ya calificaste este pedido.' }, 409);
      }
      console.error('[Resenas POST] Error:', error);
      const mapped = mapErrorBD(error);
      return CORS.json(request, { error: mapped?.mensaje }, mapped?.status || 500);
    }

    return CORS.json(request, { data, message: 'Gracias por calificar al vendedor.' }, 201);
  } catch (err) {
    console.error('[Resenas POST] Error inesperado:', err);
    return CORS.json(request, { error: 'Error interno del servidor.' }, 500);
  }
}
