import { Component, computed, inject } from '@angular/core';
import { Router } from '@angular/router';
import { AuthService } from '../../services/auth.service';
import { enlaceSoporteBloqueo } from '../../shared/soporte';

/**
 * Pantalla de bloqueo total para el vendedor cuya tienda fue suspendida por un
 * administrador. Es la ÚNICA vista a la que puede acceder: el resto de rutas lo
 * redirigen aquí (ver `tiendaBloqueadaGuard`). Sólo puede cerrar sesión.
 */
@Component({
  selector: 'app-tienda-bloqueada',
  templateUrl: './tienda-bloqueada.html',
  styleUrl: './tienda-bloqueada.css'
})
export class TiendaBloqueadaComponent {
  auth = inject(AuthService);
  private router = inject(Router);

  /** Enlace `mailto:` a soporte con el caso prellenado, por si el bloqueo es un error. */
  readonly enlaceSoporte = computed(() =>
    enlaceSoporteBloqueo(this.auth.currentUser(), this.auth.tiendaBloqueoMotivo())
  );

  constructor() {
    // Sólo un vendedor con la tienda bloqueada debe ver esta pantalla.
    if (!this.auth.isLoggedIn()) {
      void this.router.navigateByUrl('/login');
      return;
    }
    if (!this.auth.tiendaBloqueada()) {
      void this.router.navigateByUrl(this.auth.rutaInicio());
    }
  }
}
