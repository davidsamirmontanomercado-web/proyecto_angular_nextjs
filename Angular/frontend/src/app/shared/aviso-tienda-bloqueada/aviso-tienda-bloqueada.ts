import { Component, computed, inject } from '@angular/core';
import { AuthService } from '../../services/auth.service';
import { enlaceSoporteBloqueo } from '../soporte';

/**
 * Aviso persistente para el vendedor cuya tienda fue bloqueada por un
 * administrador. Se muestra en toda la app (ver `app.html`) mientras el estado
 * de bloqueo esté activo, sin que el usuario pueda ocultarlo.
 */
@Component({
  selector: 'app-aviso-tienda-bloqueada',
  templateUrl: './aviso-tienda-bloqueada.html',
  styleUrl: './aviso-tienda-bloqueada.css'
})
export class AvisoTiendaBloqueadaComponent {
  auth = inject(AuthService);

  /** Enlace `mailto:` a soporte con el caso prellenado, por si el bloqueo es un error. */
  readonly enlaceSoporte = computed(() =>
    enlaceSoporteBloqueo(this.auth.currentUser(), this.auth.tiendaBloqueoMotivo())
  );
}
