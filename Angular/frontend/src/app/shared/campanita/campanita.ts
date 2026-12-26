import {
  Component,
  ElementRef,
  HostListener,
  inject,
  OnDestroy,
  OnInit,
  signal
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router } from '@angular/router';
import { NotificacionesService, Notificacion } from '../../services/notificaciones.service';
import { AuthService } from '../../services/auth.service';

@Component({
  selector: 'app-campanita',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './campanita.html',
  styleUrl: './campanita.css'
})
export class CampanitaComponent implements OnInit, OnDestroy {
  notif = inject(NotificacionesService);
  private auth = inject(AuthService);
  private router = inject(Router);
  private el = inject(ElementRef);

  abierto = signal(false);
  private timer?: ReturnType<typeof setInterval>;

  ngOnInit(): void {
    if (!this.auth.isLoggedIn()) return;
    this.notif.cargar();
    // Sondeo ligero: refresca los avisos sin recargar la página.
    this.timer = setInterval(() => this.notif.cargar(), 60000);
  }

  ngOnDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  toggle(): void {
    this.abierto.update((v) => !v);
    if (this.abierto()) this.notif.cargar();
  }

  cerrar(): void {
    this.abierto.set(false);
  }

  @HostListener('document:click', ['$event'])
  alClicFuera(ev: Event): void {
    if (this.abierto() && !this.el.nativeElement.contains(ev.target)) this.cerrar();
  }

  /** Abre la notificación: la marca leída y navega a su destino. */
  abrir(n: Notificacion): void {
    if (!n.leida) this.notif.marcarLeida(n.id);
    this.cerrar();
    if (n.enlace) this.router.navigateByUrl(n.enlace);
  }

  marcarTodas(): void {
    this.notif.marcarTodas();
  }

  limpiar(): void {
    this.notif.limpiarTodo();
  }

  /** Iconos SVG (stroke) según el tipo de notificación. */
  icono(tipo: string): string[] {
    switch (tipo) {
      case 'nuevo_pedido':
        return ['M5 8h14l1 13H4L5 8Z', 'M9 8V6a3 3 0 0 1 6 0v2'];
      case 'cupon_usado':
        return [
          'M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0l-7.2-7.2a2 2 0 0 1-.6-1.4V4h8a2 2 0 0 1 1.4.6l7.4 7.4a2 2 0 0 1 0 2.8Z',
          'M7.5 7.5h.01'
        ];
      case 'estado_pedido':
        return ['M3 6h11v9H3z', 'M14 9h4l3 3v3h-7z', 'M7 18a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z', 'M17.5 18a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z'];
      case 'pago_liberado':
        return ['M22 11.1V12a10 10 0 1 1-5.9-9.1', 'm9 11 3 3L22 4'];
      case 'pago':
        return ['M2 6h20v12H2z', 'M2 10h20'];
      default:
        return ['M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9', 'M10.3 21a1.9 1.9 0 0 0 3.4 0'];
    }
  }

  /** Tiempo relativo ("hace 5 min", "ayer"...) para cada notificación. */
  tiempo(iso: string): string {
    const fecha = new Date(iso).getTime();
    if (Number.isNaN(fecha)) return '';
    const dif = Math.max(0, Date.now() - fecha);
    const min = Math.floor(dif / 60000);
    if (min < 1) return 'Ahora';
    if (min < 60) return `Hace ${min} min`;
    const horas = Math.floor(min / 60);
    if (horas < 24) return `Hace ${horas} h`;
    const dias = Math.floor(horas / 24);
    if (dias === 1) return 'Ayer';
    if (dias < 7) return `Hace ${dias} días`;
    return new Date(iso).toLocaleDateString('es-CO', { day: 'numeric', month: 'short' });
  }
}
