import { Component, inject } from '@angular/core';
import { AuthService } from '../../services/auth.service';
import { SoporteService } from '../../services/soporte.service';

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
  soporte = inject(SoporteService);
}
