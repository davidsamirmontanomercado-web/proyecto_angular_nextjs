import { cors, requireUser, mapErrorBD, UUID_RE } from '@/lib/api/http';
import { createAdminSupabase } from '@/lib/supabase/server';

const CORS = cors('POST, OPTIONS');

export function OPTIONS(request: Request) {
  return CORS.empty(request);
}

export async function POST(request: Request) {
  const auth = await requireUser(request);
  if (!auth.ok) return CORS.json(request, { error: auth.mensaje }, auth.status);
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return CORS.json(request, { error: 'Falta configurar SUPABASE_SERVICE_ROLE_KEY en el backend.' }, 503);
  }

  try {
    const body = await request.json();
    const rawIds: unknown[] = Array.isArray(body?.vendedor_ids) ? body.vendedor_ids : [];
    const ids: string[] = [...new Set(
      rawIds
        .filter((id): id is string => typeof id === 'string')
        .map((id) => id.trim())
    )];

    if (!ids.length || ids.length > 20 || ids.some((id: string) => !UUID_RE.test(id))) {
      return CORS.json(request, { error: 'La lista de vendedores no es válida.' }, 400);
    }

    const admin = await createAdminSupabase();
    const [{ data: usuarios, error: usuariosError }, { data: perfiles, error: perfilesError }] = await Promise.all([
      admin.from('usuarios').select('id, nombre, rol, tienda_bloqueada').in('id', ids),
      admin.from('perfiles_empresariales')
        .select('usuario_id, nombre_empresa, nequi_numero, nequi_titular')
        .in('usuario_id', ids),
    ]);

    if (usuariosError) {
      const mapped = mapErrorBD(usuariosError);
      return CORS.json(request, { error: mapped?.mensaje || 'No se pudieron validar los vendedores.' }, mapped?.status || 500);
    }
    if (perfilesError) {
      const mapped = mapErrorBD(perfilesError);
      return CORS.json(request, { error: mapped?.mensaje || 'No se pudieron cargar los datos de pago.' }, mapped?.status || 500);
    }

    const usuarioPorId = new Map((usuarios || []).map((usuario: any) => [String(usuario.id), usuario]));
    const perfilPorId = new Map((perfiles || []).map((perfil: any) => [String(perfil.usuario_id), perfil]));
    const noSonVendedores = ids.filter((id: string) => usuarioPorId.get(id)?.rol !== 'vendedor');
    if (noSonVendedores.length) {
      return CORS.json(request, { error: 'Uno o más vendedores ya no están disponibles.' }, 409);
    }
    if (ids.some((id: string) => usuarioPorId.get(id)?.tienda_bloqueada === true)) {
      return CORS.json(request, { error: 'Una tienda de tu carrito está temporalmente bloqueada. Actualiza el carrito antes de pagar.' }, 409);
    }

    const data = ids.map((id: string) => {
      const usuario = usuarioPorId.get(id);
      const perfil = perfilPorId.get(id);
      const nequi = typeof perfil?.nequi_numero === 'string' ? perfil.nequi_numero.trim() : '';
      const titular = typeof perfil?.nequi_titular === 'string' ? perfil.nequi_titular.trim() : '';
      return {
        vendedor_id: id,
        vendedor_nombre: perfil?.nombre_empresa || usuario?.nombre || 'Vendedor',
        nequi_numero: nequi || null,
        nequi_titular: titular || null,
        configurado: !!(nequi && titular),
      };
    });

    return CORS.json(request, { data }, 200);
  } catch (err) {
    console.error('[Pagos Vendedores POST] Error inesperado:', err);
    return CORS.json(request, { error: 'No se pudieron cargar las cuentas de los vendedores.' }, 500);
  }
}
