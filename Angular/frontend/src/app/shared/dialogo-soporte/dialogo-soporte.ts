import { Component, computed, inject } from '@angular/core';
import { DomSanitizer, SafeUrl } from '@angular/platform-browser';
import { AuthService } from '../../services/auth.service';
import { ToastService } from '../../services/toast.service';
import { SoporteService } from '../../services/soporte.service';
import {
  SOPORTE_EMAIL,
  SOPORTE_WHATSAPP_DISPLAY,
  enlaceCorreoSoporte,
  enlaceCorreoRespaldo,
  enlaceWhatsAppSoporte,
  esCorreoMovil,
  esIOS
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
  private sanitizer = inject(DomSanitizer);

  readonly correo = SOPORTE_EMAIL;
  readonly whatsapp = SOPORTE_WHATSAPP_DISPLAY;

  /**
   * Enlace para redactar el correo. En móvil puede usar esquemas de app
   * (`intent://`, `googlegmail://`), por eso se marca como seguro y Angular no
   * lo sanea hacia `unsafe:`.
   */
  readonly enlaceCorreo = computed<SafeUrl>(() =>
    this.sanitizer.bypassSecurityTrustUrl(
      enlaceCorreoSoporte(this.auth.currentUser(), this.auth.tiendaBloqueoMotivo())
    )
  );
  readonly enlaceWhatsApp = computed(() =>
    enlaceWhatsAppSoporte(this.auth.currentUser(), this.auth.tiendaBloqueoMotivo())
  );

  readonly esMovil = esCorreoMovil();
  readonly esIOS = esIOS();

  /** En móvil el enlace se abre en la misma pestaña para poder ceder a la app. */
  readonly correoTarget = this.esMovil ? null : '_blank';

  /**
   * En Android el `intent://` trae su propio respaldo y en escritorio se usa el
   * compositor web, así que no intervenimos. Solo en iOS, si la app de Gmail no
   * está instalada, el esquema `googlegmail://` no hace nada: tras un instante
   * caemos a `mailto:`.
   */
  abrirCorreo(event: Event) {
    if (!this.esIOS) return;
    event.preventDefault();

    let appAbierta = false;
    const marcar = () => { appAbierta = true; };
    document.addEventListener('visibilitychange', marcar, { once: true });
    window.addEventListener('pagehide', marcar, { once: true });

    window.location.href = enlaceCorreoSoporte(
      this.auth.currentUser(),
      this.auth.tiendaBloqueoMotivo()
    );

    window.setTimeout(() => {
      document.removeEventListener('visibilitychange', marcar);
      window.removeEventListener('pagehide', marcar);
      if (!appAbierta) {
        window.location.href = enlaceCorreoRespaldo(
          this.auth.currentUser(),
          this.auth.tiendaBloqueoMotivo()
        );
      }
    }, 1200);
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
