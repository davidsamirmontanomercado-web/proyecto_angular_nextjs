import { Routes } from '@angular/router';
import { authGuard, guestGuard, adminGuard, tiendaBloqueadaGuard } from './services/auth.service';

// El guard `tiendaBloqueadaGuard` redirige a `/tienda-bloqueada` a cualquier
// vendedor con la tienda suspendida, de modo que no pueda entrar a ninguna
// página de la aplicación. La pantalla de bloqueo NO lleva guard para ser
// alcanzable.
export const routes: Routes = [
  { path: '', canActivate: [tiendaBloqueadaGuard], loadComponent: () => import('./pages/index/index').then(m => m.IndexComponent) },
  { path: 'google-auth', loadComponent: () => import('./pages/google-auth/google-auth').then(m => m.default) },
  { path: 'tienda-bloqueada', loadComponent: () => import('./pages/tienda-bloqueada/tienda-bloqueada').then(m => m.TiendaBloqueadaComponent) },
  { path: 'login', canActivate: [guestGuard], loadComponent: () => import('./pages/login/login').then(m => m.LoginComponent) },
  { path: 'recuperar-contrasena', canActivate: [guestGuard], loadComponent: () => import('./pages/recuperar-contrasena/recuperar-contrasena').then(m => m.RecuperarContrasenaComponent) },
  { path: 'restablecer-contrasena', canActivate: [guestGuard], loadComponent: () => import('./pages/restablecer-contrasena/restablecer-contrasena').then(m => m.RestablecerContrasenaComponent) },
  { path: 'registro', canActivate: [guestGuard], loadComponent: () => import('./pages/registro/registro').then(m => m.RegistroComponent) },
  { path: 'dashboard', canActivate: [authGuard, tiendaBloqueadaGuard], loadComponent: () => import('./pages/dashboard/dashboard').then(m => m.DashboardComponent) },
  { path: 'envivos', canActivate: [tiendaBloqueadaGuard], loadComponent: () => import('./pages/envivos/envivos').then(m => m.EnvivosComponent) },
  { path: 'live/:id', canActivate: [tiendaBloqueadaGuard], loadComponent: () => import('./pages/live/live').then(m => m.LiveComponent) },
  { path: 'live', redirectTo: 'envivos', pathMatch: 'full' },
  { path: 'crear-live', canActivate: [authGuard, tiendaBloqueadaGuard], loadComponent: () => import('./pages/crear-live/crear-live').then(m => m.CrearLiveComponent) },
  { path: 'perfil', canActivate: [authGuard, tiendaBloqueadaGuard], loadComponent: () => import('./pages/perfil/perfil').then(m => m.PerfilComponent) },
  { path: 'transferencias', canActivate: [authGuard, tiendaBloqueadaGuard], loadComponent: () => import('./pages/transferencias/transferencias').then(m => m.TransferenciasComponent) },
  { path: 'comprar', canActivate: [tiendaBloqueadaGuard], loadComponent: () => import('./pages/comprar-productos/comprar-productos').then(m => m.ComprarProductosComponent) },
  { path: 'categorias', canActivate: [tiendaBloqueadaGuard], loadComponent: () => import('./pages/categorias/categorias').then(m => m.CategoriasComponent) },
  { path: 'configuracion', canActivate: [authGuard, tiendaBloqueadaGuard], loadComponent: () => import('./pages/configuracion/configuracion').then(m => m.ConfiguracionComponent) },
  { path: 'admin/usuarios', canActivate: [adminGuard], loadComponent: () => import('./pages/admin-usuarios/admin-usuarios').then(m => m.AdminUsuariosComponent) },
  { path: 'admin/pagos', canActivate: [adminGuard], loadComponent: () => import('./pages/admin-pagos/admin-pagos').then(m => m.AdminPagosComponent) },
  // Documentos legales (públicos, sin guard).
  { path: 'terminos', data: { doc: 'terminos' }, loadComponent: () => import('./pages/legal/legal').then(m => m.LegalComponent) },
  { path: 'privacidad', data: { doc: 'privacidad' }, loadComponent: () => import('./pages/legal/legal').then(m => m.LegalComponent) },
  { path: 'devoluciones', data: { doc: 'devoluciones' }, loadComponent: () => import('./pages/legal/legal').then(m => m.LegalComponent) },
  { path: '**', redirectTo: '' }
];
