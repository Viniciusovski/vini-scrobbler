import { Injectable, inject } from '@angular/core';
import { MatSnackBar } from '@angular/material/snack-bar';

type Tone = 'success' | 'error' | 'info';

/** UI-agnostic notification API; Material is an implementation detail. */
@Injectable({ providedIn: 'root' })
export class NotificationService {
  private readonly snackBar = inject(MatSnackBar);

  success(message: string): void {
    this.show(message, 'success', 4000);
  }

  info(message: string): void {
    this.show(message, 'info', 4000);
  }

  error(message: string): void {
    this.show(message, 'error', 7000);
  }

  private show(message: string, tone: Tone, duration: number): void {
    this.snackBar.open(message, 'Fechar', {
      duration,
      panelClass: [`vs-snack--${tone}`],
      politeness: tone === 'error' ? 'assertive' : 'polite',
      horizontalPosition: 'center',
      verticalPosition: 'bottom',
    });
  }
}
