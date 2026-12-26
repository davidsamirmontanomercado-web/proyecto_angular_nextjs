import { cors, requireUser, requireRole, leerCuerpoJson, mapErrorBD } from '@/lib/api/http';
import { normalizarCodigo } from '@/lib/cupones';

// Gestión de cupones del vendedor. RLS garantiza que cada vendedor sólo ve y
// edita SUS cupones (vendedor_id = auth.uid()).
const CORS = cors('GET, POST, PATCH, DELETE, OPTIONS');

function faltaMigracion(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  const code = error.code ?? '';
  const mensaje = (error.message ?? '').toLowerCase();
  return code === '42P01' || code === 'PGRST205' || mensaje.includes('does not exist');
}

const CODIGO_RE = /^[A-Z0-9_-]{3,20}$/;

type DatosCupon = {
  codigo: string;
  tipo: 'porcentaje' | 'monto';
  valor: number;
  min_compra: number;
  usos_maximos: number | null;
  expira_at: string | null;
  activo: boolean;
};

// Valida el cuerpo y devuelve los campos normalizados o un mensaje de error.
function validarDatos(body: Record<string, unknown>): { ok: true; datos: DatosCupon } | { ok: false; mensaje: string } {
  const codigo = normalizarCodigo(body['codigo']);
  if (!CODIGO_RE.test(codigo)) {
    return { ok: false, mensaje: 'El código debe tener entre 3 y 20 caracteres: letras, números, guion o guion bajo.' };
  }

  const tipo = body['tipo'] === 'monto' ? 'monto' : body['tipo'] === 'porcentaje' ? 'porcentaje' : '';
  if (!tipo) return { ok: false, mensaje: 'El tipo de cupón debe ser porcentaje o monto fijo.' };

  const valor = Number(body['valor']);
  if (!Number.isFinite(valor) || valor <= 0) {
    return { ok: false, mensaje: 'El valor del descuento debe ser mayor que cero.' };
  }
  if (tipo === 'porcentaje' && valor > 100) {
    return { ok: false, mensaje: 'Un descuento porcentual no puede superar el 100%.' };
  }
  if (tipo === 'monto' && valor > 100_000_000) {
    return { ok: false, mensaje: 'El monto del descuento es demasiado alto.' };
  }

  const minRaw = body['min_compra'];
  const min_compra = minRaw === undefined || minRaw === null || minRaw === '' ? 0 : Number(minRaw);
  if (!Number.isFinite(min_compra) || min_compra < 0) {
    return { ok: false, mensaje: 'La compra mínima no es válida.' };
  }

  const usosRaw = body['usos_maximos'];
  let usos_maximos: number | null = null;
  if (usosRaw !== undefined && usosRaw !== null && usosRaw !== '') {
    const n = Number(usosRaw);
    if (!Number.isInteger(n) || n <= 0) {
      return { ok: false, mensaje: 'El límite de usos debe ser un número entero mayor que cero.' };
    }
    usos_maximos = n;
  }

  const expiraRaw = body['expira_at'];
  let expira_at: string | null = null;
  if (typeof expiraRaw === 'string' && expiraRaw.trim()) {
    const fecha = new Date(expiraRaw);
    if (Number.isNaN(fecha.getTime())) {
      return { ok: false, mensaje: 'La fecha de vencimiento no es válida.' };
    }
    expira_at = fecha.toISOString();
  }

  const activo = body['activo'] === undefined ? true : body['activo'] === true;

  return { ok: true, datos: { codigo, tipo, valor, min_compra, usos_maximos, expira_at, activo } };
}

export function OPTIONS(request: Request) {
  return CORS.empty(request);
}

export async function GET(request: Request) {
  const auth = await requireUser(request);
  if (!auth.ok) return CORS.json(request, { error: auth.mensaje }, auth.status);
  const rol = await requireRole(auth, ['vendedor']);
  if (!rol.ok) return CORS.json(request, { error: rol.mensaje }, rol.status);

  try {
    const { data, error } = await auth.db
      .from('cupones')
      .select('id, codigo, tipo, valor, min_compra, usos_maximos, usos, activo, expira_at, created_at')
      .eq('vendedor_id', auth.usuario.id)
      .order('created_at', { ascending: false });

    if (error) {
      if (faltaMigracion(error)) return CORS.json(request, { data: [] }, 200);
      console.error('[Cupones GET] Error:', error);
      const mapped = mapErrorBD(error);
      return CORS.json(request, { error: mapped?.mensaje }, mapped?.status || 500);
    }
    return CORS.json(request, { data: data ?? [] }, 200);
  } catch (err) {
    console.error('[Cupones GET] Error inesperado:', err);
    return CORS.json(request, { error: 'Error interno del servidor.' }, 500);
  }
}

export async function POST(request: Request) {
  const auth = await requireUser(request);
  if (!auth.ok) return CORS.json(request, { error: auth.mensaje }, auth.status);
  const rol = await requireRole(auth, ['vendedor']);
  if (!rol.ok) return CORS.json(request, { error: rol.mensaje }, rol.status);

  try {
    const body = (await leerCuerpoJson(request)) ?? {};
    const validacion = validarDatos(body);
    if (!validacion.ok) return CORS.json(request, { error: validacion.mensaje }, 400);

    const { data, error } = await auth.db
      .from('cupones')
      .insert({ vendedor_id: auth.usuario.id, ...validacion.datos })
      .select()
      .single();

    if (error) {
      if (faltaMigracion(error)) {
        return CORS.json(request, { error: 'Los cupones aún no están disponibles. Intenta más tarde.' }, 503);
      }
      if (error.code === '23505') {
        return CORS.json(request, { error: 'Ya tienes un cupón con ese código.' }, 409);
      }
      console.error('[Cupones POST] Error:', error);
      const mapped = mapErrorBD(error);
      return CORS.json(request, { error: mapped?.mensaje }, mapped?.status || 500);
    }
    return CORS.json(request, { data, message: 'Cupón creado.' }, 201);
  } catch (err) {
    console.error('[Cupones POST] Error inesperado:', err);
    return CORS.json(request, { error: 'Error interno del servidor.' }, 500);
  }
}

export async function PATCH(request: Request) {
  const auth = await requireUser(request);
  if (!auth.ok) return CORS.json(request, { error: auth.mensaje }, auth.status);
  const rol = await requireRole(auth, ['vendedor']);
  if (!rol.ok) return CORS.json(request, { error: rol.mensaje }, rol.status);

  try {
    const body = (await leerCuerpoJson(request)) ?? {};
    const id = Number(body['id']);
    if (!Number.isSafeInteger(id) || id <= 0) {
      return CORS.json(request, { error: 'El cupón no es válido.' }, 400);
    }

    // Sólo se permite alternar `activo` (edición ligera). Para el resto de los
    // campos se elimina el cupón y se crea uno nuevo.
    if (typeof body['activo'] !== 'boolean') {
      return CORS.json(request, { error: 'Indica el nuevo estado del cupón.' }, 400);
    }

    const { data, error } = await auth.db
      .from('cupones')
      .update({ activo: body['activo'] })
      .eq('id', id)
      .eq('vendedor_id', auth.usuario.id)
      .select()
      .maybeSingle();

    if (error) {
      if (faltaMigracion(error)) return CORS.json(request, { error: 'Los cupones aún no están disponibles.' }, 503);
      console.error('[Cupones PATCH] Error:', error);
      const mapped = mapErrorBD(error);
      return CORS.json(request, { error: mapped?.mensaje }, mapped?.status || 500);
    }
    if (!data) return CORS.json(request, { error: 'El cupón no existe o no es tuyo.' }, 404);
    return CORS.json(request, { data, message: 'Cupón actualizado.' }, 200);
  } catch (err) {
    console.error('[Cupones PATCH] Error inesperado:', err);
    return CORS.json(request, { error: 'Error interno del servidor.' }, 500);
  }
}

export async function DELETE(request: Request) {
  const auth = await requireUser(request);
  if (!auth.ok) return CORS.json(request, { error: auth.mensaje }, auth.status);
  const rol = await requireRole(auth, ['vendedor']);
  if (!rol.ok) return CORS.json(request, { error: rol.mensaje }, rol.status);

  try {
    const { searchParams } = new URL(request.url);
    const id = Number(searchParams.get('id'));
    if (!Number.isSafeInteger(id) || id <= 0) {
      return CORS.json(request, { error: 'El cupón no es válido.' }, 400);
    }

    const { error } = await auth.db
      .from('cupones')
      .delete()
      .eq('id', id)
      .eq('vendedor_id', auth.usuario.id);

    if (error) {
      if (faltaMigracion(error)) return CORS.json(request, { ok: true }, 200);
      console.error('[Cupones DELETE] Error:', error);
      const mapped = mapErrorBD(error);
      return CORS.json(request, { error: mapped?.mensaje }, mapped?.status || 500);
    }
    return CORS.json(request, { ok: true, message: 'Cupón eliminado.' }, 200);
  } catch (err) {
    console.error('[Cupones DELETE] Error inesperado:', err);
    return CORS.json(request, { error: 'Error interno del servidor.' }, 500);
  }
}
