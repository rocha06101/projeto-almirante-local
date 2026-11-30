import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, EventEmitter, Input, OnInit, Output, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { finalize } from 'rxjs';
import { AuthService } from '../../../core/services/auth';
import { ToastService } from '../../../core/services/toast.service';

@Component({
  selector: 'app-email-change-modal',
  templateUrl: './email-change-modal.html',
  styleUrl: '../password-change-modal/password-change-modal.scss',
  imports: [ReactiveFormsModule, DatePipe],
})
export class EmailChangeModal implements OnInit {
  private readonly auth = inject(AuthService);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly fb = inject(FormBuilder).nonNullable;

  @Input({ required: true }) currentEmail = '';
  @Output() closed = new EventEmitter<void>();

  readonly busy = signal(false);
  readonly error = signal('');
  readonly expires = signal<string | null>(null);
  readonly requestForm = this.fb.group({
    novoEmail: ['', [Validators.required, Validators.email, Validators.maxLength(100)]],
    senhaAtualSolicitante: ['', [Validators.required, Validators.maxLength(1024)]],
  });
  readonly confirmationForm = this.fb.group({
    codigoEmailAtual: ['', [Validators.required, Validators.pattern(/^[0-9a-f]{32}$/i)]],
    codigoNovoEmail: ['', [Validators.required, Validators.pattern(/^[0-9a-f]{32}$/i)]],
  });

  ngOnInit(): void {
    this.busy.set(true);
    this.auth.consultarTrocaEmail().pipe(
      takeUntilDestroyed(this.destroyRef),
      finalize(() => this.busy.set(false)),
    ).subscribe({
      next: status => this.expires.set(status.expiraEmUtc),
      error: error => this.showError(error),
    });
  }

  request(): void {
    if (this.busy()) return;
    if (this.requestForm.invalid) {
      this.error.set('Informe um novo e-mail válido e a senha atual.');
      return;
    }

    this.busy.set(true);
    this.error.set('');
    const request = this.requestForm.getRawValue();
    this.requestForm.controls.senhaAtualSolicitante.reset();
    this.auth.solicitarTrocaEmail(request).pipe(
      takeUntilDestroyed(this.destroyRef),
      finalize(() => this.busy.set(false)),
    ).subscribe({
      next: status => {
        this.requestForm.reset();
        this.expires.set(status.expiraEmUtc);
      },
      error: error => this.showError(error),
    });
  }

  confirm(): void {
    if (this.busy() || !this.expires()) return;
    if (this.confirmationForm.invalid) {
      this.error.set('Informe os dois códigos de 32 caracteres enviados por e-mail.');
      return;
    }

    this.busy.set(true);
    this.error.set('');
    const request = this.confirmationForm.getRawValue();
    this.confirmationForm.reset();
    this.auth.confirmarTrocaEmail(request).pipe(
      takeUntilDestroyed(this.destroyRef),
      finalize(() => this.busy.set(false)),
    ).subscribe({
      next: () => {
        this.toast.success('E-mail alterado. Entre novamente com o novo endereço e a mesma senha.');
        this.auth.expireSession();
      },
      error: error => this.showError(error),
    });
  }

  restart(): void {
    if (this.busy()) return;
    this.confirmationForm.reset();
    this.expires.set(null);
    this.error.set('');
  }

  close(): void {
    if (this.busy()) return;
    this.requestForm.reset();
    this.confirmationForm.reset();
    this.closed.emit();
  }

  private showError(error: unknown): void {
    const response = error instanceof HttpErrorResponse ? error : null;
    const code = response?.error?.codigo;
    if (code === 'email_em_uso') {
      this.error.set('Este endereço já está em uso. Solicite a troca com outro e-mail.');
    } else if (code === 'prova_invalida') {
      this.error.set('Os códigos são inválidos, expiraram ou já foram usados. Confira os códigos ou faça uma nova solicitação.');
    } else if (response?.status === 503) {
      this.error.set('Não foi possível enviar os códigos. Tente novamente mais tarde ou procure a Secretaria.');
    } else if (response?.status === 429) {
      this.error.set('Limite de tentativas atingido. Aguarde antes de tentar novamente.');
    } else if (response?.status === 400) {
      this.error.set('Confira os dados informados e a senha atual.');
    } else {
      this.error.set('Não foi possível consultar ou alterar o e-mail. Tente novamente ou procure a Secretaria.');
    }
  }
}
