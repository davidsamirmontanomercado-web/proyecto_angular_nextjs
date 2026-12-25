import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { NavbarComponent } from '../../shared/navbar/navbar';
import { FooterComponent } from '../../shared/footer/footer';
import { SoporteService } from '../../services/soporte.service';
import { ToastService } from '../../services/toast.service';
import {
  SOPORTE_EMAIL,
  SOPORTE_WHATSAPP_DISPLAY,
  SOPORTE_WHATSAPP_LINK
} from '../../shared/soporte';

/**
 * Página de contacto. Ofrece dos vías reales: WhatsApp (enlace directo con
 * mensaje preparado) y un formulario que envía el mensaje a soporte desde el
 * backend (Resend), para no depender de la app de correo del dispositivo.
 */
@Component({
  selector: 'app-contacto',
  imports: [FormsModule, NavbarComponent, FooterComponent],
  templateUrl: './contacto.html',
  styleUrl: './contacto.css'
})
export class ContactoComponent {
  private soporte = inject(SoporteService);
  private toast = inject(ToastService);

  readonly correo = SOPORTE_EMAIL;
  readonly whatsapp = SOPORTE_WHATSAPP_DISPLAY;
  readonly whatsappLink =
    `https://wa.me/${SOPORTE_WHATSAPP_LINK}?text=` +
    encodeURIComponent('Hola equipo de LiveMarket, necesito ayuda con:');

  nombre = '';
  correoMensaje = '';
  mensaje = '';

  readonly enviando = signal(false);

  enviar() {
    if (this.enviando()) return;

    if (!this.correoMensaje.trim() || !this.mensaje.trim()) {
      this.toast.err('Completa tu correo y tu mensaje.');
      return;
    }

    this.enviando.set(true);
    this.soporte
      .enviarMensaje({
        nombre: this.nombre.trim(),
        correo: this.correoMensaje.trim(),
        mensaje: this.mensaje.trim()
      })
      .subscribe({
        next: () => {
          this.enviando.set(false);
          this.toast.ok('Tu mensaje llegó a soporte. Te responderemos pronto.');
          this.nombre = '';
          this.correoMensaje = '';
          this.mensaje = '';
        },
        error: () => {
          this.enviando.set(false);
          this.toast.err('No se pudo enviar el mensaje. Prueba por WhatsApp.');
        }
      });
  }
}
