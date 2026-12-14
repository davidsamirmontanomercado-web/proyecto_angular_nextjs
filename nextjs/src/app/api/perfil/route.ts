import type { SupabaseClient } from '@supabase/supabase-js';
import { cors, requireUser, mapErrorBD, leerCuerpoJson } from '@/lib/api/http';
import { createAdminSupabase } from '@/lib/supabase/server';

const CORS = cors('GET, PATCH, OPTIONS');

/**
 * Escritura del perfil empresarial del usuario autenticado.
 *
 * Se intenta primero con el cliente de servicio (omite RLS). Si ese cliente no
 * confirma la escritura sin devolver error (por ejemplo, porque la clave de
 * servicio no está configurada correctamente), se reintenta con el cliente del
 * propio usuario, cuya RLS limita la operación a su propia fila. La firma
 * `usuario_id = userId` se repite en ambos intentos para que el propietario del
 * registro nunca dependa de datos enviados por el cliente.
 */
async function guardarPerfilEmpresa(
  admin: SupabaseClient,
  dbUsuario: SupabaseClient,
  userId: string,
  perfilId: string | undefined,
  valores: Record<string, unknown>
): Promise<{ ok: boolean; error: { code?: string; message?: string } | null }> {
  const escribir = (cliente: SupabaseClient) =>
    perfilId
      ? cliente
          .from('perfiles_empresariales')
          .update(valores)
          .eq('id', perfilId)
          .eq('usuario_id', userId)
          .select('id')
          .maybeSingle()
      : cliente
          .from('perfiles_empresariales')
          .insert({ usuario_id: userId, ...valores })
          .select('id')
          .maybeSingle();

  const porServicio = await escribir(admin);
  if (porServicio.error) return { ok: false, error: porServicio.error };
  if (porServicio.data) return { ok: true, error: null };

  const porUsuario = await escribir(dbUsuario);
  if (porUsuario.error) return { ok: false, error: porUsuario.error };
  if (porUsuario.data) return { ok: true, error: null };

  return { ok: false, error: null };
}

export function OPTIONS(request: Request) {
  return CORS.empty(request);
}

export async function GET(request: Request) {
  const auth = await requireUser(request);
  if (!auth.ok) return CORS.json(request, { error: auth.mensaje }, auth.status);

  const userId = auth.usuario.id;
  const rol = auth.usuario.user_metadata?.rol || 'comprador';

  try {
    // 1. Obtener datos básicos del usuario y su rol real de la tabla
    const { data: usuario, error: userError } = await auth.db
      .from('usuarios')
      .select('id, nombre, correo, rol, fecha_registro')
      .eq('id', userId)
      .maybeSingle();

    if (userError) {
      console.error('[Perfil GET] Error de base de datos (usuarios):', userError);
      const mapped = mapErrorBD(userError);
      return CORS.json(request, { error: mapped?.mensaje }, mapped?.status || 500);
    }

    // El rol real es el de la tabla, cayendo a la metadata si no existe en la tabla
    const rolReal = usuario?.rol || auth.usuario.user_metadata?.rol || 'comprador';

    // 2. Obtener estadísticas según el rol
    let stats = {
      seguidores: 0,
      siguiendo: 0
    };

    // Conteo de seguidores (quiénes me siguen)
    const { count: seguidoresCount } = await auth.db
      .from('seguimientos')
      .select('*', { count: 'exact', head: true })
      .eq('seguido_id', userId);
    
    // Conteo de siguiendo (a quiénes sigo)
    const { count: siguiendoCount } = await auth.db
      .from('seguimientos')
      .select('*', { count: 'exact', head: true })
      .eq('seguidor_id', userId);

    stats.seguidores = seguidoresCount || 0;
    stats.siguiendo = siguiendoCount || 0;

    let perfilEmpresa = null;
    let adminStats = null;

    if (rolReal === 'vendedor') {
      const { data: empresa, error: empError } = await auth.db
        .from('perfiles_empresariales')
        .select('*')
        .eq('usuario_id', userId)
        .maybeSingle();
      
      if (empError) {
        console.error('[Perfil GET] Error de base de datos (perfiles_empresariales):', empError);
        const mapped = mapErrorBD(empError);
        return CORS.json(request, { error: mapped?.mensaje }, mapped?.status || 500);
      }
      perfilEmpresa = empresa;
    } else if (rolReal === 'administrador') {
      // Estadísticas globales para el administrador
      const [
        { count: totalUsuarios },
        { count: solicitudesPendientes },
        { count: transmisionesEnVivo }
      ] = await Promise.all([
        auth.db.from('usuarios').select('*', { count: 'exact', head: true }),
        auth.db.from('solicitudes_vendedor').select('*', { count: 'exact', head: true }).eq('estado', 'pendiente'),
        auth.db.from('transmisiones').select('*', { count: 'exact', head: true }).eq('estado', 'en_vivo')
      ]);

      adminStats = {
        totalUsuarios: totalUsuarios || 0,
        solicitudesPendientes: solicitudesPendientes || 0,
        transmisionesEnVivo: transmisionesEnVivo || 0
      };
    }

    return CORS.json(request, {
      data: {
        usuario: usuario || { 
          id: userId, 
          nombre: auth.usuario.user_metadata?.nombre, 
          correo: auth.usuario.email 
        },
        perfilEmpresa,
        adminStats,
        stats,
        rol: rolReal
      }
    }, 200);

  } catch (err) {
    console.error('[Perfil GET] Error inesperado:', err);
    return CORS.json(request, { error: 'Error interno del servidor.' }, 500);
  }
}

export async function PATCH(request: Request) {
  const auth = await requireUser(request);
  if (!auth.ok) return CORS.json(request, { error: auth.mensaje }, auth.status);
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return CORS.json(request, { error: 'Falta configurar SUPABASE_SERVICE_ROLE_KEY en el backend.' }, 503);
  }

  const body = await leerCuerpoJson(request);
  if (!body) {
    return CORS.json(request, { error: 'El cuerpo de la petición debe ser un objeto JSON válido.' }, 400);
  }

  const userId = auth.usuario.id;

  try {
    const admin = await createAdminSupabase();

    // Rol confiable: se combinan SOLO las fuentes que el titular no puede
    // modificar desde el cliente (la fila propia en public.usuarios y
    // app_metadata). user_metadata se ignora porque el propio usuario puede
    // editarla y por tanto no sirve para autorizar.
    const { data: filaUsuario, error: rolError } = await admin
      .from('usuarios')
      .select('rol')
      .eq('id', userId)
      .maybeSingle();

    if (rolError) {
      const mapped = mapErrorBD(rolError);
      return CORS.json(request, { error: mapped?.mensaje || 'No se pudo validar tu cuenta.' }, mapped?.status || 500);
    }

    const rolTabla = typeof filaUsuario?.rol === 'string' ? filaUsuario.rol : '';
    const rolAppMetadata =
      typeof auth.usuario.app_metadata?.rol === 'string' ? auth.usuario.app_metadata.rol : '';
    // Basta con que una de las dos fuentes confiables confirme el rol de vendedor.
    // Ambas son de escritura exclusiva del servidor, así que aceptar cualquiera de
    // las dos tolera cuentas promovidas antes de quedar sincronizadas sin abrir la
    // puerta a suplantaciones. Un comprador (ninguna fuente lo marca vendedor)
    // sigue recibiendo 403.
    const esVendedor = rolTabla === 'vendedor' || rolAppMetadata === 'vendedor';

    // 1. Datos básicos editables (nombre). El resto de campos sensibles (rol, id,
    // tipo_cuenta, estado de aprobación/verificación, permisos administrativos y
    // bloqueos) nunca se leen del cuerpo: sólo se actualiza esta lista blanca.
    if (Object.prototype.hasOwnProperty.call(body, 'nombre')) {
      const nombre = typeof body.nombre === 'string' ? body.nombre.trim() : '';
      if (!nombre) {
        return CORS.json(request, { error: 'El nombre no puede estar vacío.' }, 400);
      }

      const { data: usuarioActualizado, error: userErr } = await admin
        .from('usuarios')
        .update({ nombre })
        .eq('id', userId)
        .select('id')
        .maybeSingle();

      if (userErr) throw userErr;
      if (!usuarioActualizado) {
        return CORS.json(request, { error: 'No se encontró tu cuenta para actualizar el nombre.' }, 404);
      }

      // Sincronización best-effort de la metadata de Auth (nombre mostrado por el
      // cliente). Si falla no debe impedir guardar el resto del perfil.
      try {
        await auth.db.auth.setSession({ access_token: auth.token, refresh_token: '' });
        await auth.db.auth.updateUser({ data: { nombre } });
      } catch (metaErr) {
        console.warn('[Perfil PATCH] No se pudo sincronizar la metadata del nombre:', metaErr);
      }
    }

    // 2. Perfil empresarial: sólo cuentas de vendedor pueden escribir aquí.
    if (body.perfilEmpresa !== undefined && body.perfilEmpresa !== null) {
      if (!esVendedor) {
        return CORS.json(request, { error: 'Solo una cuenta de vendedor puede actualizar los datos del negocio.' }, 403);
      }

      const perfilEmpresa = body.perfilEmpresa as Record<string, unknown>;
      const nequiNumero = typeof perfilEmpresa.nequi_numero === 'string' ? perfilEmpresa.nequi_numero.trim() : '';
      const nequiTitular = typeof perfilEmpresa.nequi_titular === 'string' ? perfilEmpresa.nequi_titular.trim() : '';
      if ((!!nequiNumero !== !!nequiTitular) || nequiNumero.length > 20 || nequiTitular.length > 120) {
        return CORS.json(request, { error: 'Completa el número y el titular de Nequi. Revisa que no excedan el límite permitido.' }, 400);
      }

      // Lista blanca de columnas editables. El propietario (usuario_id) se fija
      // siempre con el id de la sesión validada, nunca con datos del cliente.
      const valoresEmpresa = {
        nombre_empresa: perfilEmpresa.nombre_empresa,
        descripcion: perfilEmpresa.descripcion,
        ubicacion: perfilEmpresa.ubicacion,
        telefono_contacto: perfilEmpresa.telefono_contacto,
        correo_contacto: perfilEmpresa.correo_contacto,
        horario: perfilEmpresa.horario,
        info_envios: perfilEmpresa.info_envios,
        metodos_pago: perfilEmpresa.metodos_pago,
        categoria_negocio: perfilEmpresa.categoria_negocio,
        url_web: perfilEmpresa.url_web,
        instagram: perfilEmpresa.instagram,
        facebook: perfilEmpresa.facebook,
        nequi_numero: nequiNumero || null,
        nequi_titular: nequiTitular || null,
      };

      const { data: perfilesExistentes, error: perfilLookupError } = await admin
        .from('perfiles_empresariales')
        .select('id')
        .eq('usuario_id', userId)
        .limit(2);

      if (perfilLookupError) {
        const mapped = mapErrorBD(perfilLookupError);
        return CORS.json(request, { error: mapped?.mensaje || 'No se pudo consultar el perfil del negocio.' }, mapped?.status || 500);
      }

      if ((perfilesExistentes || []).length > 1) {
        return CORS.json(request, { error: 'Hay más de un perfil empresarial asociado a esta cuenta. Contacta a soporte para corregirlo.' }, 409);
      }

      const perfilExistente = perfilesExistentes?.[0];
      const guardado = await guardarPerfilEmpresa(admin, auth.db, userId, perfilExistente?.id, valoresEmpresa);

      if (guardado.error) {
        console.error('[Perfil PATCH] Error en perfiles_empresariales:', guardado.error);
        const mapped = mapErrorBD(guardado.error);
        return CORS.json(request, { error: mapped?.mensaje || 'No se pudieron guardar los datos del negocio.' }, mapped?.status || 500);
      }
      if (!guardado.ok) {
        console.error('[Perfil PATCH] Supabase no confirmó la escritura del perfil empresarial.');
        return CORS.json(request, { error: 'No se pudieron guardar los datos del negocio. Revisa la configuración del servidor.' }, 500);
      }
    }

    return CORS.json(request, { message: 'Perfil actualizado con éxito.' }, 200);
  } catch (err: any) {
    console.error('[Perfil PATCH] Error inesperado:', err);
    return CORS.json(request, { error: err.message || 'Error interno del servidor.' }, 500);
  }
}
