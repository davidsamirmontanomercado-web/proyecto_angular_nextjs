import { Component, inject, HostListener } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { AuthService, VistaRol } from '../../services/auth.service';
import { CommonModule } from '@angular/common';
import { CampanitaComponent } from '../campanita/campanita';

@Component({
  selector: 'app-navbar',
  imports: [RouterLink, RouterLinkActive, CommonModule, CampanitaComponent],
  templateUrl: './navbar.html',
  styleUrl: './navbar.css'
})
export class NavbarComponent {
  auth = inject(AuthService);
  menuOpen = false;
  scrolled = false;

  toggleMenu() { this.menuOpen = !this.menuOpen; }
  closeMenu() { this.menuOpen = false; }

  cambiarVista(vista: VistaRol) {
    this.auth.cambiarVista(vista);
    this.closeMenu();
  }

  logout() {
    this.closeMenu();
    this.auth.logout();
  }

  @HostListener('window:scroll')
  onScroll() {
    this.scrolled = window.scrollY > 20;
  }
}
