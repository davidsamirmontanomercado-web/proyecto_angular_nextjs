import { Routes } from '@angular/router';
import { authGuard, guestGuard, adminGuard, tiendaBloqueadaGuard } from './services/auth.service';

// El guard `tiendaBloqueadaGuard` redirige a `/tienda-bloqueada` a cualquier
// vendedor con la tienda suspendida, de modo que no pueda entrar a ninguna
// página de la aplicación. La pantalla de bloqueo NO lleva guard para ser
// alcanzable.
export const routes: Routes = [
  { path: '', title: 'LiveMarket · La plataforma de en vivos para vender en Colombia', data: { description: 'LiveMarket es la plataforma de en vivos donde las empresas venden en tiempo real. Crea tu live, muestra tu catálogo y haz crecer tu negocio en Colombia.' }, canActivate: [tiendaBloqueadaGuard], loadComponent: () => import('./pages/index/index').then(m => m.IndexComponent) },
  { path: 'google-auth', title: 'Iniciando sesión · LiveMarket', loadComponent: () => import('./pages/google-auth/google-auth').then(m => m.default) },
  { path: 'tienda-bloqueada', title: 'Tienda suspendida · LiveMarket', loadComponent: () => import('./pages/tienda-bloqueada/tienda-bloqueada').then(m => m.TiendaBloqueadaComponent) },
  { path: 'login', title: 'Iniciar sesión · LiveMarket', canActivate: [guestGuard], loadComponent: () => import('./pages/login/login').then(m => m.LoginComponent) },
  { path: 'recuperar-contrasena', title: 'Recuperar contraseña · LiveMarket', canActivate: [guestGuard], loadComponent: () => import('./pages/recuperar-contrasena/recuperar-contrasena').then(m => m.RecuperarContrasenaComponent) },
  { path: 'restablecer-contrasena', title: 'Restablecer contraseña · LiveMarket', canActivate: [guestGuard], loadComponent: () => import('./pages/restablecer-contrasena/restablecer-contrasena').then(m => m.RestablecerContrasenaComponent) },
  { path: 'registro', title: 'Crear cuenta · LiveMarket', canActivate: [guestGuard], loadComponent: () => import('./pages/registro/registro').then(m => m.RegistroComponent) },
  { path: 'dashboard', title: 'Panel de control · LiveMarket', canActivate: [authGuard, tiendaBloqueadaGuard], loadComponent: () => import('./pages/dashboard/dashboard').then(m => m.DashboardComponent) },
  { path: 'envivos', title: 'En vivos · Compra en tiempo real · LiveMarket', data: { description: 'Descubre las transmisiones en vivo activas en LiveMarket: moda, tecnología, hogar y más. Compra en tiempo real a vendedores verificados en Colombia.' }, canActivate: [tiendaBloqueadaGuard], loadComponent: () => import('./pages/envivos/envivos').then(m => m.EnvivosComponent) },
  { path: 'live/:id', title: 'Transmisión en vivo · LiveMarket', canActivate: [tiendaBloqueadaGuard], loadComponent: () => import('./pages/live/live').then(m => m.LiveComponent) },
  { path: 'live', redirectTo: 'envivos', pathMatch: 'full' },
  { path: 'crear-live', title: 'Crear transmisión · LiveMarket', canActivate: [authGuard, tiendaBloqueadaGuard], loadComponent: () => import('./pages/crear-live/crear-live').then(m => m.CrearLiveComponent) },
  { path: 'perfil', title: 'Mi perfil · LiveMarket', canActivate: [authGuard, tiendaBloqueadaGuard], loadComponent: () => import('./pages/perfil/perfil').then(m => m.PerfilComponent) },
  { path: 'transferencias', title: 'Transferencias · LiveMarket', canActivate: [authGuard, tiendaBloqueadaGuard], loadComponent: () => import('./pages/transferencias/transferencias').then(m => m.TransferenciasComponent) },
  { path: 'comprar', title: 'Finalizar compra · LiveMarket', canActivate: [tiendaBloqueadaGuard], loadComponent: () => import('./pages/comprar-productos/comprar-productos').then(m => m.ComprarProductosComponent) },
  { path: 'categorias', title: 'Categorías · LiveMarket', data: { description: 'Explora todas las categorías de productos en LiveMarket: moda, tecnología, hogar, belleza y más. Encuentra lo que buscas de vendedores colombianos.' }, canActivate: [tiendaBloqueadaGuard], loadComponent: () => import('./pages/categorias/categorias').then(m => m.CategoriasComponent) },
  { path: 'configuracion', title: 'Configuración · LiveMarket', canActivate: [authGuard, tiendaBloqueadaGuard], loadComponent: () => import('./pages/configuracion/configuracion').then(m => m.ConfiguracionComponent) },
  { path: 'admin/usuarios', title: 'Usuarios · Administración · LiveMarket', canActivate: [adminGuard], loadComponent: () => import('./pages/admin-usuarios/admin-usuarios').then(m => m.AdminUsuariosComponent) },
  { path: 'admin/ingresos', title: 'Ingresos · Administración · LiveMarket', canActivate: [adminGuard], loadComponent: () => import('./pages/admin-ingresos/admin-ingresos').then(m => m.AdminIngresosComponent) },
  { path: 'admin/pagos', title: 'Pagos · Administración · LiveMarket', canActivate: [adminGuard], loadComponent: () => import('./pages/admin-pagos/admin-pagos').then(m => m.AdminPagosComponent) },
  // Documentos legales (públicos, sin guard).
  { path: 'terminos', title: 'Términos y condiciones · LiveMarket', data: { doc: 'terminos', description: 'Términos y condiciones de uso de LiveMarket, la plataforma de transmisiones en vivo para comprar y vender en Colombia.' }, loadComponent: () => import('./pages/legal/legal').then(m => m.LegalComponent) },
  { path: 'privacidad', title: 'Política de privacidad · LiveMarket', data: { doc: 'privacidad', description: 'Política de tratamiento de datos personales de LiveMarket, conforme a la Ley 1581 de protección de datos de Colombia.' }, loadComponent: () => import('./pages/legal/legal').then(m => m.LegalComponent) },
  { path: 'devoluciones', title: 'Políticas de devolución · LiveMarket', data: { doc: 'devoluciones', description: 'Conoce las políticas de devolución y garantía de LiveMarket conforme al Estatuto del Consumidor (Ley 1480 de Colombia).' }, loadComponent: () => import('./pages/legal/legal').then(m => m.LegalComponent) },
  // Páginas corporativas (públicas).
  { path: 'nosotros', title: 'Sobre nosotros · LiveMarket', data: { description: 'Conoce LiveMarket, la plataforma colombiana de compra y venta en vivo con pagos protegidos y vendedores verificados.' }, loadComponent: () => import('./pages/nosotros/nosotros').then(m => m.NosotrosComponent) },
  { path: 'contacto', title: 'Contacto · LiveMarket', data: { description: 'Contáctanos por WhatsApp o correo. El equipo de LiveMarket está para ayudarte con tu cuenta, tus pedidos o tus pagos.' }, loadComponent: () => import('./pages/contacto/contacto').then(m => m.ContactoComponent) },
  { path: '**', title: 'Página no encontrada · LiveMarket', loadComponent: () => import('./pages/no-encontrado/no-encontrado').then(m => m.NoEncontradoComponent) }
];
