import { Component, computed, inject, signal } from '@angular/core';
import { AuthService } from '../../services/auth.service';
import { ToastService } from '../../services/toast.service';
import { SoporteService } from '../../services/soporte.service';
import {
  SOPORTE_EMAIL,
  SOPORTE_WHATSAPP_DISPLAY,
  enlaceWhatsAppSoporte
} from '../soporte';

/**
 * Diálogo de contacto con soporte. Se muestra cuando el vendedor bloqueado cree
 * que el bloqueo es un error y ofrece dos vías: correo y WhatsApp, además de
 * poder copiar los datos por si el dispositivo no tiene manejador de correo.
 * Vive en `app.html` y se abre vía `SoporteService`.
 *
 * El correo NO se redacta en la app del dispositivo: se envía desde el backend
 * con Resend. De ese modo funciona igual en cualquier teléfono, navegador o
 * escritorio, sin depender de que el sistema abra la app de correo.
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

  readonly enlaceWhatsApp = computed(() =>
    enlaceWhatsAppSoporte(this.auth.currentUser(), this.auth.tiendaBloqueoMotivo())
  );

  /** Evita reenvíos mientras la petición está en curso. */
  readonly enviando = signal(false);

  enviarCorreo() {
    if (this.enviando()) return;

    const usuario = this.auth.currentUser();
    this.enviando.set(true);

    this.soporte
      .enviarContacto({
        nombre: usuario?.nombre ?? undefined,
        correo: usuario?.correo ?? undefined,
        motivo: this.auth.tiendaBloqueoMotivo() ?? undefined
      })
      .subscribe({
        next: () => {
          this.enviando.set(false);
          this.toast.ok('Tu mensaje llegó a soporte. Te responderemos pronto.');
          this.cerrar();
        },
        error: () => {
          this.enviando.set(false);
          this.toast.err('No se pudo enviar el correo. Prueba por WhatsApp.');
        }
      });
  }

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
