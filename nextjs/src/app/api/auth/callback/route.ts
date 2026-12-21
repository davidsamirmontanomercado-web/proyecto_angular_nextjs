import { NextResponse } from 'next/server';
import type { EmailOtpType } from '@supabase/supabase-js';
import { createServerSupabase, createAdminSupabase, authCookieOptions } from '@/lib/supabase/server';
import { getAllowedOrigins, getBaseUrl, crearClienteDeUsuario } from '@/lib/api/http';
import { leerRolDeUsuario } from '@/lib/api/rol';

function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get('cookie');
  if (!header) return null;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === name) return decodeURIComponent(part.slice(idx + 1).trim());
  }
  return null;
}

// Base del frontend a la que volver. Usa la cookie `oauth_origin` fijada por
// /api/auth/google, validándola SIEMPRE contra la allowlist (anti open-redirect).
// Si no existe o no es válida, cae al primer origen permitido que NO sea local
// (para no devolver a un usuario real a http://localhost:4200 en producción).
function resolveAngularBase(request: Request): string {
  const allowed = getAllowedOrigins();
  const fromCookie = readCookie(request, 'oauth_origin');
  if (fromCookie) {
    const normalized = fromCookie.replace(/\/+$/, '');
    if (allowed.includes(normalized)) return normalized;
  }
  const noLocal = allowed.find(
    (o) => !/^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(o)
  );
  return (noLocal ?? allowed[0]).replace(/\/+$/, '');
}

// Canjea el `token_hash` de un enlace de correo (por ahora, recuperación de
// contraseña) por una sesión real con `verifyOtp`. Este endpoint lo usa el
// enlace que construye /api/auth/recuperar; ver allí por qué no se reenvía el
// `action_link` de Supabase.
async function handleEmailOtp(
  request: Request,
  tokenHash: string,
  otpType: string,
  baseUrl: string
): Promise<NextResponse> {
  try {
    const supabase = await createServerSupabase();
    const { data, error } = await supabase.auth.verifyOtp({
      type: otpType as EmailOtpType,
      token_hash: tokenHash,
    });

    if (error || !data.session) {
      console.error('[Auth Callback] verifyOtp falló:', error?.message);
      const url = new URL('/google-auth/login', baseUrl);
      url.searchParams.set('error', 'invalid_token');
      url.searchParams.set('desc', 'El enlace es inválido o ha caducado. Solicita uno nuevo.');
      return NextResponse.redirect(url);
    }

    if (otpType === 'recovery') {
      const angularBase = resolveAngularBase(request);
      const recoveryUrl = new URL(`${angularBase}/restablecer-contrasena`);
      recoveryUrl.searchParams.set('token', data.session.access_token);
      return NextResponse.redirect(recoveryUrl);
    }

    // Otros tipos de enlace de correo no se usan todavía en este proyecto.
    return NextResponse.redirect(new URL('/google-auth/login', baseUrl));
  } catch (err) {
    console.error('[Auth Callback] Error canjeando el token de correo:', err);
    const url = new URL('/google-auth/login', baseUrl);
    url.searchParams.set('error', 'server_error');
    return NextResponse.redirect(url);
  }
}

export async function GET(request: Request) {
  const requestUrl = new URL(request.url);
  const code = requestUrl.searchParams.get('code');
  const tokenHash = requestUrl.searchParams.get('token_hash');
  const otpType = requestUrl.searchParams.get('type');
  const error = requestUrl.searchParams.get('error');
  const baseUrl = getBaseUrl(request);

  // Enlaces de correo (recuperación de contraseña): llegan con `token_hash` en
  // lugar de `code`, y se canjean con `verifyOtp`.
  if (tokenHash && otpType) {
    return handleEmailOtp(request, tokenHash, otpType, baseUrl);
  }

  if (error || !code) {
    const errorDesc = requestUrl.searchParams.get('error_description');
    console.error('[OAuth Callback] Error o sin código:', { error, errorDesc });
    const url = new URL('/google-auth/login', baseUrl);
    url.searchParams.set('error', error || 'oauth_denied');
    if (errorDesc) url.searchParams.set('desc', encodeURIComponent(errorDesc));
    return NextResponse.redirect(url);
  }

  try {
    const supabase = await createServerSupabase();

    const { data, error: sessionError } = await supabase.auth.exchangeCodeForSession(code);

    if (sessionError || !data.session) {
      console.error('[OAuth Callback] Error al intercambiar código por sesión:', sessionError);
      const url = new URL('/google-auth/login', baseUrl);
      const errCode = sessionError?.status === 400 ? 'invalid_request' : (sessionError?.name || 'session_failed');
      url.searchParams.set('error', String(errCode));
      const errMsg = sessionError?.message || 'No se pudo establecer la sesión.';
      if (errMsg) url.searchParams.set('desc', encodeURIComponent(errMsg));
      return NextResponse.redirect(url);
    }

    const { access_token, refresh_token, expires_in = 3600, user } = data.session;

    // Detectar si el usuario tiene MFA (2FA) activo
    const { data: factors, error: factorsError } = await supabase.auth.mfa.listFactors();
    const activeFactor = !factorsError && factors && factors.all.find(f => f.status === 'verified');

    const angularBase = resolveAngularBase(request);
    const isRecovery = requestUrl.searchParams.get('type') === 'recovery';

    // Si es recuperación de contraseña, redirigimos a la página específica en Angular.
    if (isRecovery) {
      const recoveryUrl = new URL(`${angularBase}/restablecer-contrasena`);
      recoveryUrl.searchParams.set('token', access_token);
      return NextResponse.redirect(recoveryUrl);
    }

    // Provisiona el perfil de negocio si aún no existe (p. ej. primer alta vía
    // Google). Es idempotente y NUNCA sobrescribe una fila existente: sólo crea
    // el registro por defecto 'comprador' cuando falta, para que `public.usuarios`
    // sea la fuente de verdad también para las cuentas OAuth.
    if (user?.id) {
      try {
        const admin = await createAdminSupabase();
        await admin.from('usuarios').upsert(
          {
            id: user.id,
            correo: user.email,
            nombre:
              (user.user_metadata?.full_name as string) ||
              (user.user_metadata?.name as string) ||
              (user.email ? user.email.split('@')[0] : 'Usuario'),
            rol: 'comprador',
            tipo_cuenta: 'comprador'
          },
          { onConflict: 'id', ignoreDuplicates: true }
        );
      } catch (provisionErr) {
        console.warn('[OAuth Callback] No se pudo provisionar el perfil en usuarios:', provisionErr);
      }
    }

    // El rol de negocio SIEMPRE se lee de public.usuarios (no de la metadata).
    const lecturaRol = await leerRolDeUsuario(
      crearClienteDeUsuario(access_token),
      user.id
    );
    const rolUsuario = lecturaRol.ok ? lecturaRol.rol : 'comprador';

    const angularUser = {
      id: user?.id,
      nombre:
        (user?.user_metadata?.full_name as string) ||
        (user?.user_metadata?.name as string) ||
        (user?.email ? user.email.split('@')[0] : 'Usuario'),
      correo: user?.email || '',
      rol: rolUsuario,
      createdAt: user?.created_at ? new Date(user.created_at).getTime() : Date.now(),
    };

    const json = JSON.stringify(angularUser);
    let userB64 = '';
    try {
      if (typeof Buffer !== 'undefined') {
        userB64 = Buffer.from(json, 'utf-8').toString('base64url');
      } else {
        userB64 = btoa(String.fromCharCode(...new TextEncoder().encode(json)))
          .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      }
    } catch {
      userB64 = encodeURIComponent(json);
    }
    const successUrl = new URL(`${angularBase}/google-auth`);
    successUrl.searchParams.set('user', userB64);
    successUrl.searchParams.set('at', access_token);
    successUrl.searchParams.set('rt', refresh_token || '');
    
    if (activeFactor) {
      successUrl.searchParams.set('mfa', '1');
      successUrl.searchParams.set('fid', activeFactor.id);
    }

    const next = NextResponse.redirect(successUrl);
    // La cookie de origen ya no hace falta: se limpia para no reutilizarla.
    next.cookies.set('oauth_origin', '', { path: '/api/auth', maxAge: 0 });
    next.cookies.set('sb-access-token', access_token, authCookieOptions(expires_in));
    next.cookies.set('sb-refresh-token', refresh_token!, authCookieOptions(60 * 60 * 24 * 30));
    if (user?.email) {
      next.cookies.set('sb-user-email', user.email, {
        ...authCookieOptions(expires_in),
        httpOnly: false,
      });
    }

    return next;
  } catch (err) {
    console.error('[OAuth Callback] Error inesperado:', err);
    const errorUrl = new URL('/google-auth/login', baseUrl);
    const errMsg = err instanceof Error ? err.message : 'Ocurrió un error desconocido';
    errorUrl.searchParams.set('error', 'server_error');
    errorUrl.searchParams.set('desc', encodeURIComponent(errMsg));
    return NextResponse.redirect(errorUrl);
  }
}
