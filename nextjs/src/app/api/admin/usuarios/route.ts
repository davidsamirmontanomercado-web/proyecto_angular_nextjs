import { cors, requireUser, requireRole, leerCuerpoJson, UUID_RE } from '@/lib/api/http';
import { normalizarRol } from '@/lib/api/rol';
import { createAdminSupabase } from '@/lib/supabase/server';
import { eliminarSala, leerConfigLiveKit } from '@/lib/livekit/server';

const CORS = cors('GET, PATCH, OPTIONS');

const ROLES_VALIDOS = ['vendedor', 'comprador', 'administrador'] as const;
type Rol = (typeof ROLES_VALIDOS)[number];

export function OPTIONS(request: Request) {
  return CORS.empty(request);
}

// Lista todos los usuarios. Sólo un administrador puede hacerlo: la lectura va
// con el token del propio admin para que actúe la política RLS
// "Admins pueden ver todos los usuarios" creada en la base de datos.
export async function GET(request: Request) {
  const auth = await requireUser(request);
  if (!auth.ok) return CORS.json(request, { error: auth.mensaje }, auth.status);

  const permiso = await requireRole(auth, ['administrador']);
  if (!permiso.ok) return CORS.json(request, { error: permiso.mensaje }, permiso.status);

  try {
    console.log(`[Admin Usuarios GET] Solicitud de lista de usuarios por admin:`, auth.usuario.email);

    const admin = await createAdminSupabase();

    // La tabla `usuarios` es la FUENTE DE VERDAD del rol. Antes se cruzaba con
    // la metadata de Auth (app_metadata) y se combinaban ambas, lo que producía
    // discrepancias entre el rol mostrado y el almacenado. Ahora sólo se usa
    // `usuarios.rol` (normalizado).
    const { data: dbUsers, error: dbError } = await admin
      .from('usuarios')
      .select('id, nombre, correo, rol, tipo_cuenta, fecha_registro, tienda_bloqueada, tienda_bloqueo_motivo, tienda_bloqueada_at')
      .order('fecha_registro', { ascending: false });

    if (dbError) {
      console.error('[Admin Usuarios GET] Error DB pública:', dbError);
      return CORS.json(request, { error: `Error DB: ${dbError.message}` }, 500);
    }

    const data = (dbUsers || []).map((u) => {
      const rol = normalizarRol(u.rol);
      return { ...u, rol, tipo_cuenta: rol };
    });

    // Conteo informativo de cuentas en Auth (NO determina el rol).
    let authUsersCount = 0;
    try {
      const { data: authUsers, error: authError } = await admin.auth.admin.listUsers({ perPage: 1000 });
      if (authError) {
        console.warn('[Admin Usuarios GET] No se pudo contar usuarios de Auth:', authError);
      } else {
        authUsersCount = authUsers?.users?.length || 0;
      }
    } catch (countErr) {
      console.warn('[Admin Usuarios GET] Error contando usuarios de Auth:', countErr);
    }

    console.log(`[Admin Usuarios GET] Total usuarios procesados: ${data.length}`);

    const response = CORS.json(request, { data, auth_users_count: authUsersCount }, 200);
    // Forzamos al navegador y a cualquier proxy a NO cachear la lista de usuarios
    response.headers.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    response.headers.set('Pragma', 'no-cache');
    response.headers.set('Expires', '0');
    response.headers.set('Surrogate-Control', 'no-store');

    return response;
  } catch (err) {
    console.error('[Admin Usuarios GET] Error inesperado:', err);
    return CORS.json(request, { error: 'Error interno del servidor.' }, 500);
  }
}

// Cambia el rol de un usuario. La fuente de verdad es `public.usuarios.rol`;
// además se sincroniza `app_metadata.rol` como espejo de compatibilidad (sólo el
// servidor la puede escribir). Requiere `service_role` para escribir en Auth.
export async function PATCH(request: Request) {
  const auth = await requireUser(request);
  if (!auth.ok) return CORS.json(request, { error: auth.mensaje }, auth.status);

  const permiso = await requireRole(auth, ['administrador']);
  if (!permiso.ok) return CORS.json(request, { error: permiso.mensaje }, permiso.status);

  const body = await leerCuerpoJson(request);
  const id = typeof body?.id === 'string' ? body.id.trim() : '';
  const rol = typeof body?.rol === 'string' ? (body.rol.trim() as Rol) : ('' as Rol);
  const accionTienda = body?.accion === 'bloquear_tienda' || body?.accion === 'desbloquear_tienda'
    ? body.accion
    : null;

  if (!UUID_RE.test(id)) {
    return CORS.json(request, { error: 'Identificador de usuario no válido.' }, 400);
  }

  if (accionTienda) {
    if (id === auth.usuario.id) {
      return CORS.json(request, { error: 'No puedes bloquear tu propia cuenta.' }, 400);
    }

    const motivo = typeof body?.motivo === 'string' ? body.motivo.trim() : '';
    if (accionTienda === 'bloquear_tienda' && (motivo.length < 10 || motivo.length > 500)) {
      return CORS.json(request, { error: 'Escribe un motivo de bloqueo entre 10 y 500 caracteres.' }, 400);
    }

    if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
      return CORS.json(request, { error: 'El bloqueo de tiendas requiere SUPABASE_SERVICE_ROLE_KEY en el backend.' }, 503);
    }

    try {
      const admin = await createAdminSupabase();
      const { data: usuario, error: usuarioError } = await admin
        .from('usuarios')
        .select('id, rol, tipo_cuenta')
        .eq('id', id)
        .maybeSingle();

      if (usuarioError) {
        console.error('[Admin Tiendas] Error consultando cuenta:', usuarioError);
        return CORS.json(request, { error: 'No se pudo verificar la cuenta seleccionada.' }, 500);
      }
      if (!usuario) {
        return CORS.json(request, { error: 'No se encontró la cuenta seleccionada.' }, 404);
      }

      const { data: cuentaAuth, error: cuentaAuthError } = await admin.auth.admin.getUserById(id);
      if (cuentaAuthError || !cuentaAuth.user) {
        return CORS.json(request, { error: 'No se pudo verificar el rol de la cuenta.' }, 404);
      }

      const rolesCuenta = [
        usuario.rol,
        cuentaAuth.user.app_metadata?.rol
      ].map(valor => String(valor || '').toLowerCase().trim());

      if (rolesCuenta.some(valor => valor === 'administrador' || valor === 'admin')) {
        return CORS.json(request, { error: 'Por seguridad no se pueden bloquear cuentas administrativas.' }, 409);
      }
      if (!rolesCuenta.includes('vendedor')) {
        return CORS.json(request, { error: 'Esta cuenta no tiene una tienda de vendedor para bloquear.' }, 409);
      }

      const bloquear = accionTienda === 'bloquear_tienda';
      const { data: actualizada, error: actualizarError } = await admin
        .from('usuarios')
        .update({
          tienda_bloqueada: bloquear,
          tienda_bloqueo_motivo: bloquear ? motivo : null,
          tienda_bloqueada_at: bloquear ? new Date().toISOString() : null,
          tienda_bloqueada_por: bloquear ? auth.usuario.id : null
        })
        .eq('id', id)
        .select('id, tienda_bloqueada, tienda_bloqueo_motivo, tienda_bloqueada_at')
        .single();

      if (actualizarError || !actualizada) {
        console.error('[Admin Tiendas] Error guardando bloqueo:', actualizarError);
        return CORS.json(request, { error: 'No se pudo guardar el estado de la tienda.' }, 500);
      }

      let advertencia: string | null = null;
      if (bloquear) {
        const ahora = new Date().toISOString();
        const { data: emisiones, error: emisionesError } = await admin
          .schema('public')
          .from('transmisiones')
          .select('id')
          .eq('anfitrion_id', id)
          .in('estado', ['programada', 'en_vivo']);

        if (emisionesError) {
          console.error('[Admin Tiendas] No se pudieron consultar emisiones activas:', emisionesError);
          advertencia = 'La tienda quedó bloqueada, pero revisa manualmente si el vendedor tiene una emisión activa.';
        } else if (emisiones?.length) {
          const { error: cancelarError } = await admin
            .schema('public')
            .from('transmisiones')
            .update({ estado: 'cancelada', fecha_fin: ahora })
            .eq('anfitrion_id', id)
            .in('estado', ['programada', 'en_vivo']);

          if (cancelarError) {
            console.error('[Admin Tiendas] No se pudieron cancelar las emisiones:', cancelarError);
            advertencia = 'La tienda quedó bloqueada, pero no se pudieron cerrar todas sus emisiones.';
          } else {
            const config = leerConfigLiveKit();
            if (config) {
              const resultados = await Promise.allSettled(
                emisiones.map(emision => eliminarSala(config, emision.id))
              );
              if (resultados.some(resultado => resultado.status === 'rejected')) {
                advertencia = 'La tienda quedó bloqueada; alguna sala de transmisión podría requerir cierre manual.';
              }
            }
          }
        }
      }

      return CORS.json(request, {
        ok: true,
        data: actualizada,
        advertencia,
        mensaje: bloquear ? 'Tienda bloqueada: no podrá publicar ni recibir nuevos pedidos.' : 'Tienda desbloqueada.'
      }, 200);
    } catch (err) {
      console.error('[Admin Tiendas] Error inesperado:', err);
      return CORS.json(request, { error: 'No se pudo actualizar el estado de la tienda.' }, 500);
    }
  }

  if (!ROLES_VALIDOS.includes(rol)) {
    return CORS.json(request, { error: `Rol no válido. Usa: ${ROLES_VALIDOS.join(', ')}.` }, 400);
  }

  if (id === auth.usuario.id) {
    return CORS.json(request, { error: 'No puedes cambiar tu propio rol.' }, 400);
  }

  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return CORS.json(
      request,
      { error: 'La actualización de roles requiere SUPABASE_SERVICE_ROLE_KEY en el backend.' },
      503
    );
  }

  try {
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    console.log(`[Admin Usuarios PATCH] Verificando Service Role Key: ${serviceKey ? 'Presente (longitud: ' + serviceKey.length + ')' : 'AUSENTE'}`);

    const admin = await createAdminSupabase();

    console.log(`[Admin Usuarios PATCH] Intentando actualizar usuario: ${id} a rol: ${rol}`);

    // 1. Obtener el usuario de Auth para asegurar que existe y obtener su metadata actual
    const { data: userData, error: getError } = await admin.auth.admin.getUserById(id);
    if (getError || !userData.user) {
      console.error('[Admin Usuarios PATCH] Error obteniendo usuario de auth:', getError);
      return CORS.json(request, { error: `No se encontró el usuario en Auth: ${getError?.message || 'Error desconocido'}` }, 404);
    }

    console.log(`[Admin Usuarios PATCH] Usuario encontrado en Auth. Metadata actual:`, userData.user.user_metadata);

    const userMetadata = userData.user.user_metadata ?? {};
    const appMetadata = userData.user.app_metadata ?? {};
    const email = userData.user.email;

    if (!email) {
      console.error('[Admin Usuarios PATCH] El usuario no tiene correo en Auth.');
      return CORS.json(request, { error: 'El usuario no tiene un correo electrónico asociado en el sistema de autenticación.' }, 400);
    }

    // 2. Sincronizar `app_metadata.rol` (sólo el servidor puede escribirla).
    //    `public.usuarios.rol` es la fuente de verdad para la autorización; esta
    //    metadata se mantiene como espejo de compatibilidad. NO se escribe el rol
    //    en `user_metadata` porque el propio titular puede editarla y no debe
    //    contener datos de autoridad.
    console.log(`[Admin Usuarios PATCH] Sincronizando metadata en Auth para: ${email}...`);

    const { error: authError } = await admin.auth.admin.updateUserById(id, {
      app_metadata: { ...appMetadata, rol: rol }
    });

    if (authError) {
      console.error('[Admin Usuarios PATCH] Error actualizando metadata en Auth:', authError);
      return CORS.json(request, { error: `Error en Auth: ${authError.message}` }, 500);
    }

    // 3. Actualizar la tabla pública 'usuarios' usando ID (es más seguro que el correo)
    const { data: updatedRows, error: dbError } = await admin
      .from('usuarios')
      .update({
        rol: rol,
        tipo_cuenta: rol
      })
      .eq('id', id)
      .select();

    if (dbError) {
      console.error('[Admin Usuarios PATCH] Error en UPDATE DB:', dbError);
    }

    // Si el UPDATE no encontró al usuario (raro), lo creamos
    if (!updatedRows || updatedRows.length === 0) {
      console.log(`[Admin Usuarios PATCH] Usuario no encontrado en tabla pública, creando registro para: ${email}`);
      await (admin.from('usuarios') as any).upsert(
        {
          id,
          correo: email,
          rol,
          tipo_cuenta: rol,
          nombre: userMetadata.nombre || userMetadata.full_name || 'Usuario'
        },
        { onConflict: 'id' }
      );
    }

    // Si la cuenta queda como vendedor, garantizar su perfil empresarial. El rol
    // y el perfil son conceptos distintos: se puede tener rol='vendedor' sin
    // registro comercial todavía. Se crea UNO vacío (idempotente) para que el
    // vendedor pueda completar sus datos, sin duplicar ni pisar el existente.
    if (rol === 'vendedor') {
      const { data: perfiles, error: perfilesError } = await admin
        .from('perfiles_empresariales')
        .select('id')
        .eq('usuario_id', id)
        .limit(1);

      if (perfilesError) {
        console.error('[Admin Usuarios PATCH] No se pudo verificar el perfil empresarial:', perfilesError);
      } else if (!perfiles || perfiles.length === 0) {
        const { error: insertError } = await admin
          .from('perfiles_empresariales')
          .insert({ usuario_id: id });
        if (insertError) {
          console.error('[Admin Usuarios PATCH] No se pudo crear el perfil empresarial:', insertError);
        }
      }
    }

    console.log(`[Admin Usuarios PATCH] ¡Sincronización completada para ${email}!`);
    return CORS.json(request, {
      ok: true,
      mensaje: 'Rol actualizado y sincronizado.',
      rol_confirmado: rol
    }, 200);
  } catch (err) {
    console.error('[Admin Usuarios PATCH] Error inesperado:', err);
    return CORS.json(request, { error: 'Error interno del servidor.' }, 500);
  }
}
