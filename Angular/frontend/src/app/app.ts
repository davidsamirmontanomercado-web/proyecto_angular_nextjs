
import { Component, effect, inject } from '@angular/core';
import { Router, RouterOutlet } from '@angular/router';
import { ToastComponent } from './shared/toast/toast';
import { AvisoTiendaBloqueadaComponent } from './shared/aviso-tienda-bloqueada/aviso-tienda-bloqueada';
import { DialogoSoporteComponent } from './shared/dialogo-soporte/dialogo-soporte';
import { WhatsappFlotanteComponent } from './shared/whatsapp-flotante/whatsapp-flotante';
import { AuthService, TIENDA_BLOQUEADA_PATH } from './services/auth.service';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterOutlet, ToastComponent, AvisoTiendaBloqueadaComponent, DialogoSoporteComponent, WhatsappFlotanteComponent],
  templateUrl: './app.html',
  styleUrl: './app.css'
})
export class App {
  private auth = inject(AuthService);
  private router = inject(Router);

  constructor() {
    // Al abrir/recargar la app: si hay sesión, se refresca el rol real desde el
    // backend (fuente de verdad) para no arrastrar permisos obsoletos guardados
    // en localStorage. Se lanza sin bloquear el arranque.
    if (this.auth.isLoggedIn()) {
      void this.auth.sincronizarRol();
    }

    // Refleja en el <body> el tema de la vista activa (vendedor / comprador /
    // administrador) para que las variables CSS de acento cambien según el rol.
    // Sin sesión no se aplica ninguna vista: las páginas públicas quedan neutras.
    effect(() => {
      const vista = this.auth.isLoggedIn() ? this.auth.vistaActual() : null;
      if (typeof document === 'undefined') return;
      if (vista) {
        document.body.setAttribute('data-vista', vista);
      } else {
        document.body.removeAttribute('data-vista');
      }
    });

    // Bloqueo total: cuando el estado de la tienda llega de forma asíncrona
    // (`/api/auth/me`), se expulsa al vendedor a la pantalla de bloqueo aunque
    // haya entrado a otra página. Al desbloquearse, se le devuelve a su inicio.
    effect(() => {
      const bloqueada = this.auth.tiendaBloqueada();
      const enBloqueo = this.router.url.startsWith(TIENDA_BLOQUEADA_PATH);

      if (bloqueada && !enBloqueo) {
        void this.router.navigateByUrl(TIENDA_BLOQUEADA_PATH);
      } else if (!bloqueada && enBloqueo && this.auth.isLoggedIn()) {
        void this.router.navigateByUrl(this.auth.rutaInicio());
      }
    });
  }
}