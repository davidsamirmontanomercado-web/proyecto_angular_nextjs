import { Injectable, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { AuthService } from './auth.service';

/**
 * Controla la apertura del diálogo de contacto con soporte. Un único diálogo
 * vive en `app.html`, por lo que cualquier vista puede abrirlo llamando a
 * `abrir()` (pantalla de bloqueo, aviso persistente, etc.).
 */
@Injectable({ providedIn: 'root' })
export class SoporteService {
  private http = inject(HttpClient);
  private auth = inject(AuthService);

  readonly abierto = signal(false);

  abrir() { this.abierto.set(true); }
  cerrar() { this.abierto.set(false); }

  /**
   * Envía la solicitud de revisión a soporte desde el backend (Resend). Así el
   * correo no depende de la app de correo del dispositivo y funciona igual en
   * cualquier teléfono, navegador o escritorio.
   */
  enviarContacto(datos: {
    nombre?: string;
    correo?: string;
    motivo?: string;
  }): Observable<{ message: string }> {
    return this.http.post<{ message: string }>(
      `${this.auth.backendUrl}/api/soporte/contacto`,
      datos
    );
  }

  /**
   * Envía un mensaje del formulario general de contacto. Igual que el anterior,
   * el correo se despacha desde el backend para no depender del dispositivo.
   */
  enviarMensaje(datos: {
    nombre?: string;
    correo: string;
    mensaje: string;
  }): Observable<{ message: string }> {
    return this.http.post<{ message: string }>(
      `${this.auth.backendUrl}/api/contacto`,
      datos
    );
  }
}
