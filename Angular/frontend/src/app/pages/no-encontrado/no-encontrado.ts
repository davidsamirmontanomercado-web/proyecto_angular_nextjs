import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NavbarComponent } from '../../shared/navbar/navbar';
import { FooterComponent } from '../../shared/footer/footer';

/**
 * Página 404. Se muestra cuando la URL no corresponde a ninguna ruta conocida
 * (ruta comodín `**`), en lugar de redirigir en silencio al inicio.
 */
@Component({
  selector: 'app-no-encontrado',
  imports: [RouterLink, NavbarComponent, FooterComponent],
  templateUrl: './no-encontrado.html',
  styleUrl: './no-encontrado.css'
})
export class NoEncontradoComponent {}
