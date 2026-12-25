import { Injectable } from '@angular/core';
import { Meta, Title } from '@angular/platform-browser';
import { RouterStateSnapshot, TitleStrategy } from '@angular/router';

/** Descripción por defecto si la ruta no define una propia. */
const DESCRIPCION_POR_DEFECTO =
  'LiveMarket es la plataforma de en vivos donde las empresas venden en tiempo real. Crea tu live, muestra tu catálogo y haz crecer tu negocio en Colombia.';

/**
 * Estrategia de títulos: además del <title>, actualiza la meta descripción y
 * las etiquetas Open Graph (título y descripción) en cada navegación, leyendo
 * los datos `title` y `description` definidos en cada ruta.
 */
@Injectable({ providedIn: 'root' })
export class AppTitleStrategy extends TitleStrategy {
  constructor(private readonly title: Title, private readonly meta: Meta) {
    super();
  }

  override updateTitle(snapshot: RouterStateSnapshot): void {
    const titulo = this.buildTitle(snapshot);
    if (titulo) {
      this.title.setTitle(titulo);
    }

    const descripcion = this.leerDescripcion(snapshot) ?? DESCRIPCION_POR_DEFECTO;
    this.meta.updateTag({ name: 'description', content: descripcion });
    this.meta.updateTag({ property: 'og:title', content: titulo ?? 'LiveMarket' });
    this.meta.updateTag({ property: 'og:description', content: descripcion });
    this.meta.updateTag({ name: 'twitter:title', content: titulo ?? 'LiveMarket' });
    this.meta.updateTag({ name: 'twitter:description', content: descripcion });
  }

  /** Busca la descripción de la ruta más profunda que la defina. */
  private leerDescripcion(snapshot: RouterStateSnapshot): string | undefined {
    let route = snapshot.root;
    let descripcion: string | undefined;
    while (route.firstChild) {
      route = route.firstChild;
      if (route.data?.['description']) {
        descripcion = route.data['description'] as string;
      }
    }
    return descripcion;
  }
}
