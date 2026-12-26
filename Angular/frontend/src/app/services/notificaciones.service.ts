import { computed, inject, Injectable, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { AuthService } from './auth.service';

/** Notificación in-app del usuario. */
export interface Notificacion {
  id: number;
  tipo: string;
  titulo: string;
  mensaje: string | null;
  enlace: string | null;
  leida: boolean;
  created_at: string;
}

@Injectable({
  providedIn: 'root'
})
export class NotificacionesService {
  private http = inject(HttpClient);
  private auth = inject(AuthService);
  private apiUrl = `${this.auth.backendUrl}/api/notificaciones`;

  /** Últimas notificaciones del usuario, compartidas como señal para que la
   *  campanita (desktop y móvil) muestre siempre lo mismo. */
  readonly lista = signal<Notificacion[]>([]);

  /** Número de notificaciones sin leer (para el badge de la campanita). */
  readonly noLeidas = computed(() => this.lista().filter((n) => !n.leida).length);

  /** Carga (o recarga) las notificaciones del usuario. */
  cargar(): void {
    if (!this.auth.sesionUtilizable) {
      this.lista.set([]);
      return;
    }
    this.http
      .get<{ data: Notificacion[]; noLeidas: number }>(this.apiUrl)
      .subscribe({
        next: (res) => this.lista.set(res.data ?? []),
        error: () => {}
      });
  }

  /** Marca una notificación como leída (actualización optimista). */
  marcarLeida(id: number): void {
    this.lista.update((ls) => ls.map((n) => (n.id === id ? { ...n, leida: true } : n)));
    this.http.patch(this.apiUrl, { id }).subscribe({ error: () => this.cargar() });
  }

  /** Marca todas como leídas. */
  marcarTodas(): void {
    this.lista.update((ls) => ls.map((n) => ({ ...n, leida: true })));
    this.http.patch(this.apiUrl, { todas: true }).subscribe({ error: () => this.cargar() });
  }

  /** Elimina todas las notificaciones del usuario. */
  limpiarTodo(): void {
    this.lista.set([]);
    this.http.delete(this.apiUrl).subscribe({ error: () => this.cargar() });
  }
}
