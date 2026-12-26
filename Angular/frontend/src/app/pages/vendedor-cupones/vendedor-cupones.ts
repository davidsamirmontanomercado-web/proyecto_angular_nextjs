import { CommonModule } from '@angular/common';
import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Cupon, CuponesService, CuponPayload } from '../../services/cupones.service';
import { ToastService } from '../../services/toast.service';

interface CuponForm {
  codigo: string;
  tipo: 'porcentaje' | 'monto';
  valor: number;
  min_compra: number;
  usos_maximos: number | null;
  /** Fecha local en formato yyyy-mm-dd (input type=date). */
  expira_at: string;
}

@Component({
  selector: 'app-vendedor-cupones',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './vendedor-cupones.html',
  styleUrl: './vendedor-cupones.css'
})
export class VendedorCuponesComponent implements OnInit {
  private cuponesService = inject(CuponesService);
  private toast = inject(ToastService);

  cupones = signal<Cupon[]>([]);
  cargando = signal(true);
  guardando = signal(false);
  modalAbierto = signal(false);
  cuponAEliminar = signal<Cupon | null>(null);

  form: CuponForm = this.formularioVacio();

  ngOnInit(): void {
    this.cargar();
  }

  private formularioVacio(): CuponForm {
    return {
      codigo: '',
      tipo: 'porcentaje',
      valor: 10,
      min_compra: 0,
      usos_maximos: null,
      expira_at: ''
    };
  }

  cargar(): void {
    this.cargando.set(true);
    this.cuponesService.getCupones().subscribe({
      next: ({ data }) => {
        this.cupones.set(data ?? []);
        this.cargando.set(false);
      },
      error: (err) => {
        this.toast.err(err.error?.error || 'No se pudieron cargar tus cupones.');
        this.cargando.set(false);
      }
    });
  }

  abrirCrear(): void {
    this.form = this.formularioVacio();
    this.modalAbierto.set(true);
  }

  cerrarModal(): void {
    if (this.guardando()) return;
    this.modalAbierto.set(false);
  }

  guardar(): void {
    const codigo = this.form.codigo.trim().toUpperCase().replace(/\s+/g, '');
    if (!/^[A-Z0-9_-]{3,20}$/.test(codigo)) {
      this.toast.info('El código debe tener entre 3 y 20 caracteres: letras, números, guion o guion bajo.');
      return;
    }
    const valor = Number(this.form.valor);
    if (!Number.isFinite(valor) || valor <= 0 || (this.form.tipo === 'porcentaje' && valor > 100)) {
      this.toast.info(this.form.tipo === 'porcentaje'
        ? 'El porcentaje debe estar entre 1 y 100.'
        : 'Escribe un monto de descuento mayor que cero.');
      return;
    }

    let expiraIso: string | null = null;
    if (this.form.expira_at) {
      expiraIso = new Date(`${this.form.expira_at}T23:59:59`).toISOString();
    }

    const payload: CuponPayload = {
      codigo,
      tipo: this.form.tipo,
      valor,
      min_compra: Number(this.form.min_compra) > 0 ? Number(this.form.min_compra) : 0,
      usos_maximos: this.form.usos_maximos && Number(this.form.usos_maximos) > 0 ? Number(this.form.usos_maximos) : null,
      expira_at: expiraIso
    };

    this.guardando.set(true);
    this.cuponesService.crearCupon(payload).subscribe({
      next: () => {
        this.toast.ok('Cupón creado. Ya puedes compartir el código.');
        this.guardando.set(false);
        this.modalAbierto.set(false);
        this.cargar();
      },
      error: (err) => {
        this.toast.err(err.error?.error || 'No se pudo crear el cupón.');
        this.guardando.set(false);
      }
    });
  }

  cambiarEstado(cupon: Cupon): void {
    this.cuponesService.cambiarEstado(cupon.id, !cupon.activo).subscribe({
      next: () => {
        this.cupones.update((lista) =>
          lista.map((c) => (c.id === cupon.id ? { ...c, activo: !cupon.activo } : c))
        );
        this.toast.ok(cupon.activo ? 'Cupón pausado.' : 'Cupón activado.');
      },
      error: (err) => this.toast.err(err.error?.error || 'No se pudo actualizar el cupón.')
    });
  }

  pedirEliminar(cupon: Cupon): void {
    this.cuponAEliminar.set(cupon);
  }

  cancelarEliminar(): void {
    this.cuponAEliminar.set(null);
  }

  confirmarEliminar(): void {
    const cupon = this.cuponAEliminar();
    if (!cupon) return;
    this.cuponesService.eliminarCupon(cupon.id).subscribe({
      next: () => {
        this.toast.ok('Cupón eliminado.');
        this.cuponAEliminar.set(null);
        this.cargar();
      },
      error: (err) => {
        this.toast.err(err.error?.error || 'No se pudo eliminar el cupón.');
        this.cuponAEliminar.set(null);
      }
    });
  }

  /** Texto del descuento: "10%" o "$20.000". */
  descuentoTexto(cupon: Cupon): string {
    return cupon.tipo === 'porcentaje'
      ? `${Number(cupon.valor)}%`
      : `$${Number(cupon.valor).toLocaleString('es-CO')}`;
  }

  usosTexto(cupon: Cupon): string {
    return cupon.usos_maximos != null
      ? `${cupon.usos}/${cupon.usos_maximos} usos`
      : `${cupon.usos} usos`;
  }

  /** true si el cupón ya venció por fecha. */
  vencido(cupon: Cupon): boolean {
    return !!cupon.expira_at && new Date(cupon.expira_at).getTime() < Date.now();
  }
}
