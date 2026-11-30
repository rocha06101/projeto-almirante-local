import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, ElementRef, EventEmitter, Input, OnInit, Output, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormBuilder, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { TimeoutError, finalize } from 'rxjs';
import { AuthService } from '../../../core/services/auth';
import { ToastService } from '../../../core/services/toast.service';

type EmailChangeStep = 'consulta' | 'solicitacao' | 'confirmacao';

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
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly fb = inject(FormBuilder).nonNullable;

  @Input({ required: true }) currentEmail = '';
  @Output() closed = new EventEmitter<void>();

  readonly busy = signal(false);
  readonly available = signal(false);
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
    this.checkPending();
  }

  checkPending(): void {
    if (this.busy()) return;
    this.busy.set(true);
    this.auth.consultarTrocaEmail().pipe(
      takeUntilDestroyed(this.destroyRef),
      finalize(() => this.busy.set(false)),
    ).subscribe({
      next: status => {
        this.available.set(true);
        this.expires.set(status.expiraEmUtc);
        if (status.expiraEmUtc) {
          this.toast.info('Alteração pendente. Consulte os dois endereços e informe os códigos recebidos.');
        }
      },
      error: error => this.showError('consulta', error),
    });
  }

  request(): void {
    if (this.busy() || !this.available()) return;
    if (this.requestForm.invalid) {
      this.rejectForm(this.requestForm, 'Informe um novo e-mail válido e a senha atual.');
      return;
    }

    this.busy.set(true);
    const request = this.requestForm.getRawValue();
    this.requestForm.controls.senhaAtualSolicitante.reset();
    this.auth.solicitarTrocaEmail(request).pipe(
      takeUntilDestroyed(this.destroyRef),
      finalize(() => this.busy.set(false)),
    ).subscribe({
      next: status => {
        this.requestForm.reset();
        this.expires.set(status.expiraEmUtc);
        this.toast.info('Solicitação recebida. Consulte o e-mail atual e o novo e informe os dois códigos.');
      },
      error: error => this.showError('solicitacao', error),
    });
  }

  confirm(): void {
    if (this.busy() || !this.expires()) return;
    if (this.confirmationForm.invalid) {
      this.rejectForm(this.confirmationForm, 'Informe os dois códigos de 32 caracteres enviados por e-mail.');
      return;
    }

    this.busy.set(true);
    const request = this.confirmationForm.getRawValue();
    this.confirmationForm.reset();
    this.auth.confirmarTrocaEmail(request).pipe(
      takeUntilDestroyed(this.destroyRef),
      finalize(() => this.busy.set(false)),
    ).subscribe({
      next: () => {
        this.auth.expireSession();
        this.toast.success('E-mail alterado com sucesso. Entre com seu novo e-mail.');
      },
      error: error => this.showError('confirmacao', error),
    });
  }

  restart(): void {
    if (this.busy()) return;
    this.confirmationForm.reset();
    this.expires.set(null);
  }

  close(): void {
    if (this.busy()) return;
    this.requestForm.reset();
    this.confirmationForm.reset();
    this.closed.emit();
  }

  private rejectForm(form: FormGroup, message: string): void {
    form.markAllAsTouched();
    const field = Object.keys(form.controls).find(name => form.controls[name].invalid);
    if (field) {
      this.host.nativeElement.querySelector<HTMLInputElement>(`[formcontrolname="${field}"]`)?.focus();
    }
    this.toast.error(message);
  }

  private showError(step: EmailChangeStep, error: unknown): void {
    this.toast.error(emailChangeError(step, error));
  }
}

function emailChangeError(step: EmailChangeStep, error: unknown): string {
  const response = error instanceof HttpErrorResponse ? error : null;
  const action = {
    consulta: 'consultar a alteração pendente',
    solicitacao: 'solicitar a alteração',
    confirmacao: 'confirmar a alteração',
  }[step];
  const code = response?.error?.codigo;
  if (code === 'email_em_uso') {
    return 'Este endereço já está em uso. Solicite a troca com outro e-mail.';
  }
  if (code === 'prova_invalida') {
    return 'Os códigos são inválidos, expiraram ou já foram usados. Confira os códigos ou faça uma nova solicitação.';
  }
  if (code === 'entrega_indisponivel') {
    return 'Não foi possível enviar os códigos. Tente novamente mais tarde ou procure o Secretário.';
  }
  switch (response?.status) {
    case 400: {
      const fields = Object.keys(response.error?.errors ?? {}).map(field => field.toLowerCase());
      if (fields.includes('senhaatualsolicitante')) return 'A senha atual não confere ou está inválida.';
      if (fields.includes('novoemail')) return 'Informe um novo e-mail válido e diferente do atual.';
      return `A API recusou os dados ao ${action}. Confira os campos e tente novamente.`;
    }
    case 401:
      return `A sessão expirou ao ${action}. Entre novamente.`;
    case 403:
      return `Você não tem permissão para ${action}. Procure o Secretário.`;
    case 404:
      return 'A API conectada não oferece a troca de e-mail. Procure o Secretário.';
    case 409:
      return `A conta mudou durante a operação. Reabra Meu Perfil antes de ${action} novamente.`;
    case 429:
      return `Limite de tentativas ao ${action}. Aguarde antes de tentar novamente.`;
    case 0:
      return `Falha de conexão ao ${action}. Verifique a conexão e tente novamente.`;
    default:
      return error instanceof TimeoutError
        ? `A API demorou para ${action}. Tente novamente.`
        : `Não foi possível ${action}. Tente novamente ou procure o Secretário.`;
  }
}
