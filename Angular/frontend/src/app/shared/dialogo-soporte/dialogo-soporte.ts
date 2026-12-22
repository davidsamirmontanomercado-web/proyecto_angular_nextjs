import { Component, computed, inject } from '@angular/core';
import { AuthService } from '../../services/auth.service';
import { ToastService } from '../../services/toast.service';
import { SoporteService } from '../../services/soporte.service';
import {
  SOPORTE_EMAIL,
  SOPORTE_WHATSAPP_DISPLAY,
  enlaceCorreoSoporte,
  enlaceWhatsAppSoporte,
  esCorreoMovil
} from '../soporte';

/**
 * Diálogo de contacto con soporte. Se muestra cuando el vendedor bloqueado cree
 * que el bloqueo es un error y ofrece dos vías: correo y WhatsApp, además de
 * poder copiar los datos por si el dispositivo no tiene manejador de correo.
 * Vive en `app.html` y se abre vía `SoporteService`.
 */
@Component({
  selector: 'app-dialogo-soporte',
  templateUrl: './dialogo-soporte.html',
  styleUrl: './dialogo-soporte.css',
  host: { '(document:keydown.escape)': 'cerrar()' }
})
export class DialogoSoporteComponent {
  readonly soporte = inject(SoporteService);
  private auth = inject(AuthService);
  private toast = inject(ToastService);

  readonly correo = SOPORTE_EMAIL;
  readonly whatsapp = SOPORTE_WHATSAPP_DISPLAY;

  readonly enlaceCorreo = computed(() =>
    enlaceCorreoSoporte(this.auth.currentUser(), this.auth.tiendaBloqueoMotivo())
  );
  readonly enlaceWhatsApp = computed(() =>
    enlaceWhatsAppSoporte(this.auth.currentUser(), this.auth.tiendaBloqueoMotivo())
  );

  /** En móvil el enlace es `mailto:` y debe abrirse sin pestaña nueva. */
  readonly correoTarget = esCorreoMovil() ? null : '_blank';

  cerrar() { this.soporte.cerrar(); }

  async copiar(valor: string) {
    try {
      await navigator.clipboard.writeText(valor);
      this.toast.ok('Copiado al portapapeles');
    } catch {
      this.toast.err('No se pudo copiar');
    }
  }
}
