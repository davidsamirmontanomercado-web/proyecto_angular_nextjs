import { cors, requireUser } from '@/lib/api/http';
import { leerRolDeUsuario } from '@/lib/api/rol';

const CORS = cors('GET, OPTIONS');

export function OPTIONS(request: Request) {
  return CORS.empty(request);
}

export async function GET(request: Request) {
  const auth = await requireUser(request);
  if (!auth.ok) return CORS.json(request, { error: auth.mensaje }, auth.status);

  const user = auth.usuario;

  // El rol de negocio SIEMPRE se lee de public.usuarios (fuente de verdad).
  // No se usa `user_metadata` (editable por el titular) ni `app_metadata`.
  // Si no se puede verificar, se responde 503 en lugar de inventar un rol.
  const lectura = await leerRolDeUsuario(auth.db, user.id);
  if (!lectura.ok) return CORS.json(request, { error: lectura.mensaje }, 503);

  return CORS.json(request, {
    data: {
      id: user.id,
      email: user.email,
      nombre:
        user.user_metadata?.nombre ||
        user.user_metadata?.full_name ||
        user.email?.split('@')[0],
      rol: lectura.rol,
      tiene_perfil: lectura.existeRegistro,
      tienda_bloqueada: lectura.tiendaBloqueada,
      tienda_bloqueo_motivo: lectura.tiendaBloqueoMotivo,
      createdAt: user.created_at
    }
  }, 200);
}
