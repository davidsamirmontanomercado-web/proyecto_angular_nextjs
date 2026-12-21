import { Injectable, signal } from '@angular/core';

/**
 * Controla la apertura del diálogo de contacto con soporte. Un único diálogo
 * vive en `app.html`, por lo que cualquier vista puede abrirlo llamando a
 * `abrir()` (pantalla de bloqueo, aviso persistente, etc.).
 */
@Injectable({ providedIn: 'root' })
export class SoporteService {
  readonly abierto = signal(false);

  abrir() { this.abierto.set(true); }
  cerrar() { this.abierto.set(false); }
}
