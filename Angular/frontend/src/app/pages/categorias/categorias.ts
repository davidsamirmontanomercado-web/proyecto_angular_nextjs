import { Component, inject, OnInit } from '@angular/core';
import { RouterLink } from '@angular/router';
import { CommonModule } from '@angular/common';
import { NavbarComponent } from '../../shared/navbar/navbar';
import { FooterComponent } from '../../shared/footer/footer';
import { CategoriasService, Categoria } from '../../services/categorias.service';

interface CategoriaCard {
  id: string;
  /** Clave del icono SVG (no se usa cuando se muestra una imagen). */
  icon: string;
  /** URL del icono cuando `categorias.icono` guarda una imagen. */
  icUrl: string | null;
  accent: string;
  name: string;
  sub: string;
}

/** Clave de icono SVG por defecto según el slug/nombre cuando la categoría no trae icono. */
const ICONOS_POR_CLAVE: { claves: string[]; icon: string; accent: string }[] = [
  { claves: ['maquinaria', 'industrial', 'fabrica'], icon: 'industrial', accent: '#5368d8' },
  { claves: ['mueble', 'hogar', 'decoracion'], icon: 'hogar', accent: '#a66b42' },
  { claves: ['moda', 'ropa', 'calzado', 'textil'], icon: 'moda', accent: '#c44b8a' },
  { claves: ['tecno', 'electron', 'comput', 'celular'], icon: 'tecnologia', accent: '#3976c5' },
  { claves: ['aliment', 'comida', 'bebida', 'restaurant'], icon: 'alimentos', accent: '#d58b35' },
  { claves: ['belleza', 'cosmet', 'cuidado'], icon: 'belleza', accent: '#c44b8a' },
  { claves: ['deporte', 'fitness', 'gimnasio'], icon: 'deporte', accent: '#428b69' },
  { claves: ['vehicul', 'auto', 'moto', 'carro', 'transporte'], icon: 'vehiculos', accent: '#4c6d91' },
  { claves: ['inmueble', 'vivienda', 'arriendo'], icon: 'inmuebles', accent: '#4f927e' },
  { claves: ['servicio', 'profesional'], icon: 'servicios', accent: '#67758a' },
  { claves: ['mascota', 'animal'], icon: 'mascotas', accent: '#bb8146' },
  { claves: ['juguete', 'nino', 'infantil', 'bebe'], icon: 'juguetes', accent: '#d47658' },
  { claves: ['herramienta', 'ferreteria'], icon: 'herramientas', accent: '#c3793f' },
  { claves: ['construccion', 'material', 'acabado'], icon: 'construccion', accent: '#bd8139' },
  { claves: ['electric', 'ilumin', 'cable'], icon: 'electricidad', accent: '#cf9b2e' },
  { claves: ['empaque', 'embalaje', 'caja'], icon: 'empaque', accent: '#5c8a72' },
  { claves: ['arte', 'manualidad', 'artesan'], icon: 'arte', accent: '#8a65bf' },
  { claves: ['salud', 'medic'], icon: 'salud', accent: '#438d91' },
  { claves: ['agro', 'campo', 'agric'], icon: 'agro', accent: '#658f46' }
];

const ICONO_FALLBACK = 'general';
const ACCENT_FALLBACK = '#64748b';

@Component({
  selector: 'app-categorias',
  imports: [RouterLink, CommonModule, NavbarComponent, FooterComponent],
  templateUrl: './categorias.html',
  styleUrl: './categorias.css'
})
export class CategoriasComponent implements OnInit {
  private categoriasService = inject(CategoriasService);

  categorias: CategoriaCard[] = [];
  loading = false;
  error: string | null = null;

  ngOnInit(): void {
    this.cargar();
  }

  cargar(): void {
    this.loading = true;
    this.error = null;

    this.categoriasService.getCategorias().subscribe({
      next: (items) => {
        this.categorias = items.map((c) => this.mapCard(c));
        this.loading = false;
      },
      error: (err) => {
        console.error('Error al cargar categorías:', err);
        this.error = 'No se pudieron cargar las categorías. Inténtalo más tarde.';
        this.categorias = [];
        this.loading = false;
      }
    });
  }

  private mapCard(c: Categoria): CategoriaCard {
    const raw = (c.icono ?? '').trim();
    const esImagen = this.esUrlDeImagen(raw);

    return {
      id: c.id,
      icon: esImagen ? ICONO_FALLBACK : this.iconoPorDefecto(c),
      icUrl: esImagen ? raw : null,
      accent: this.acentoPorDefecto(c),
      name: (c.nombre ?? '').trim() || 'Sin nombre',
      sub: this.buildSub(c)
    };
  }

  /** `categorias.icono` puede guardar la URL de una imagen. */
  private esUrlDeImagen(valor: string): boolean {
    if (!valor) return false;
    if (/^(https?:\/\/|\/\/|\/|data:image\/)/i.test(valor)) return true;
    return /\.(svg|png|jpe?g|webp|gif|avif)(\?.*)?$/i.test(valor);
  }

  private iconoPorDefecto(c: Categoria): string {
    return this.configuracionIcono(c)?.icon ?? ICONO_FALLBACK;
  }

  private acentoPorDefecto(c: Categoria): string {
    return this.configuracionIcono(c)?.accent ?? ACCENT_FALLBACK;
  }

  private configuracionIcono(c: Categoria) {
    const clave = `${c.slug ?? ''} ${c.nombre ?? ''}`
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
    return ICONOS_POR_CLAVE.find((e) => e.claves.some((k) => clave.includes(k)));
  }

  /** Si la imagen del icono no carga, se muestra el icono SVG por defecto. */
  onIconoError(c: CategoriaCard): void {
    c.icUrl = null;
  }

  private buildSub(c: Categoria): string {
    const raw: unknown = c.subcategorias;
    let subs: string[] = [];
    if (Array.isArray(raw)) {
      subs = raw.map((s) => String(s).trim()).filter(Boolean);
    } else if (typeof raw === 'string' && raw.trim()) {
      subs = [raw.trim()];
    }
    if (subs.length > 0) return subs.join(' · ');
    return (c.descripcion ?? '').trim() || 'Ver transmisiones';
  }
}
