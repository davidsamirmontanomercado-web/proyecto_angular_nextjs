import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NavbarComponent } from '../../shared/navbar/navbar';
import { FooterComponent } from '../../shared/footer/footer';

/** Página "Sobre nosotros": qué es LiveMarket y por qué confiar en la plataforma. */
@Component({
  selector: 'app-nosotros',
  imports: [RouterLink, NavbarComponent, FooterComponent],
  templateUrl: './nosotros.html',
  styleUrl: './nosotros.css'
})
export class NosotrosComponent {}
