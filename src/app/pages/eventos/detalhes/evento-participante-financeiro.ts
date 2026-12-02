import { CurrencyPipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, Input, OnInit, inject, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { finalize, map, of, switchMap } from 'rxjs';
import {
  AjusteParticipanteInput, AjusteParticipanteResponse, EventoDto, EventoFichaFinanceira,
  RecebimentosEvento, RegistrarRecebimentoInput,
} from '../../../core/models/evento.model';
import { EventosService } from '../../../core/services/eventos';
import { PermissoesService } from '../../../core/services/permissoes';
import { ToastService } from '../../../core/services/toast.service';
import { erroEvento } from '../eventos.utils';

type PainelFinanceiro = 'detalhe' | 'recebimento' | 'ajuste' | 'devolver-credito';
type ExtraEditavel = { id?: string; titulo: string; valor: number | null };

const DATA_CIVIL_CLUBE = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' });

@Component({
  selector: 'app-evento-participante-financeiro',
  imports: [CurrencyPipe, FormsModule],
  templateUrl: './evento-participante-financeiro.html',
  styleUrl: './evento-participante-financeiro.scss',
})
export class EventoParticipanteFinanceiro implements OnInit {
  @Input({ required: true }) evento!: EventoDto;
  @Input({ required: true }) participante!: EventoFichaFinanceira;
  readonly voltar = output<void>();
  readonly atualizado = output<void>();
  readonly api = inject(EventosService);
  readonly acesso = inject(PermissoesService);
  private readonly toast = inject(ToastService);

  readonly painel = signal<PainelFinanceiro>('detalhe');
  readonly recebimentos = signal<RecebimentosEvento | null>(null);
  readonly carregando = signal(false);
  readonly ocupado = signal(false);
  readonly erro = signal('');
  readonly conflito = signal(false);
  readonly valorRecebimento = signal<number | null>(null);
  readonly dataRecebimento = signal(DATA_CIVIL_CLUBE.format(new Date()));
  readonly alocacoes = signal<Record<string, number | null>>({});
  readonly itensAjuste = signal<Array<{ itemId: string; elegivel: boolean; valorFixado: number | null }>>([]);
  readonly extrasAjuste = signal<ExtraEditavel[]>([]);
  readonly motivoAjuste = signal('');
  readonly previa = signal<AjusteParticipanteResponse | null>(null);
  readonly creditoMotivo = signal('');
  readonly confirmaDevolucao = signal(false);
  private payloadAjuste?: AjusteParticipanteInput;
  private tentativaRecebimento?: { serializado: string; chave: string };

  ngOnInit(): void {
    this.carregarRecebimentos();
  }

  get itensCobranca(): Array<{ chave: string; itemId?: string; extraId?: string; titulo: string; saldo: number }> {
    return [
      ...this.participante.parcelas.map(item => ({
        chave: `item:${item.itemId}`, itemId: item.itemId, titulo: item.titulo, saldo: item.saldo,
      })),
      ...this.participante.extras.map(extra => ({
        chave: `extra:${extra.id}`, extraId: extra.id, titulo: extra.titulo, saldo: extra.saldo,
      })),
    ];
  }

  get totalAlocado(): number {
    return this.itensCobranca.reduce((total, item) => total + this.centavos(this.alocacoes()[item.chave] ?? 0), 0) / 100;
  }

  get saldoAAlocar(): number {
    return (this.centavos(this.valorRecebimento() ?? 0) - this.centavos(this.totalAlocado)) / 100;
  }

  get podeRegistrarRecebimento(): boolean {
    if (!this.participante.rateado || this.participante.saldo === null) return false;
    const valorRecebimento = this.valorRecebimento();
    const alocacoes = this.itensCobranca.map(item => ({
      valor: this.alocacoes()[item.chave] ?? 0,
      saldo: item.saldo,
    }));
    const valor = this.centavos(valorRecebimento ?? 0);
    return !this.ocupado() && !this.conflito() &&
      this.acesso.tem('financeiro.pagamentos.registrar') &&
      this.dataValida(this.dataRecebimento()) && this.valorMonetarioValido(valorRecebimento) && valor > 0 &&
      valor <= this.centavos(this.participante.saldo) &&
      valor === this.centavos(this.totalAlocado) &&
      alocacoes.every(item => this.valorMonetarioValido(item.valor) && item.valor >= 0 &&
        this.centavos(item.valor) <= this.centavos(item.saldo));
  }

  get podeAjustar(): boolean {
    return this.participante.rateado && this.acesso.tem('eventos.editar') && !this.ocupado() && !this.conflito();
  }

  carregarRecebimentos(): void {
    if (!this.participante.rateado) {
      this.recebimentos.set(null);
      return;
    }
    const cobrancaId = this.participante.cobrancaId;
    if (!cobrancaId) {
      this.recebimentos.set(null);
      this.erro.set('Não há cobrança individual disponível para consultar recebimentos.');
      return;
    }
    if (!this.acesso.tem('financeiro.lancamentos.consultar')) {
      this.recebimentos.set(null);
      this.erro.set('Seu perfil não tem permissão para consultar o histórico de recebimentos.');
      return;
    }
    this.carregando.set(true);
    this.erro.set('');
    this.api.obterRecebimentos(cobrancaId).pipe(finalize(() => this.carregando.set(false))).subscribe({
      next: resposta => this.recebimentos.set(resposta),
      error: erro => this.mostrarFalha(erro, 'Não foi possível carregar o histórico de recebimentos.'),
    });
  }

  abrirRecebimento(): void {
    if (!this.participante.rateado || !this.acesso.tem('financeiro.pagamentos.registrar') ||
        this.ocupado() || this.conflito()) return;
    this.painel.set('recebimento');
    this.valorRecebimento.set(null);
    this.dataRecebimento.set(DATA_CIVIL_CLUBE.format(new Date()));
    this.alocacoes.set(Object.fromEntries(this.itensCobranca.map(item => [item.chave, null])));
    this.erro.set('');
    this.conflito.set(false);
    this.tentativaRecebimento = undefined;
  }

  definirAlocacao(chave: string, valor: number | null): void {
    this.alocacoes.update(atual => ({ ...atual, [chave]: valor }));
  }

  registrarRecebimento(): void {
    const cobrancaId = this.participante.cobrancaId;
    if (!cobrancaId || !this.podeRegistrarRecebimento) return;

    const payload: RegistrarRecebimentoInput = {
      data: this.dataRecebimento(),
      valor: (this.centavos(this.valorRecebimento()!) / 100),
      itens: this.itensCobranca.map(item => ({
        ...(item.itemId ? { itemId: item.itemId } : { extraId: item.extraId }),
        valor: this.centavos(this.alocacoes()[item.chave] ?? 0) / 100,
      })).filter(item => item.valor > 0),
    };
    const serializado = JSON.stringify(payload);
    if (this.tentativaRecebimento?.serializado !== serializado) {
      this.tentativaRecebimento = { serializado, chave: crypto.randomUUID() };
    }

    this.ocupado.set(true);
    this.erro.set('');
    this.api.registrarRecebimento(cobrancaId, payload, this.tentativaRecebimento.chave)
      .pipe(finalize(() => this.ocupado.set(false)))
      .subscribe({
        next: resposta => {
          this.recebimentos.set(resposta.situacao);
          this.painel.set('detalhe');
          this.toast.success('Recebimento registrado.');
          this.atualizado.emit();
        },
        error: erro => this.mostrarFalha(erro, 'Não foi possível registrar o recebimento. Seus dados foram preservados.'),
      });
  }

  abrirAjuste(adicionarExtra = false): void {
    if (!this.participante.rateado || !this.podeAjustar) return;
    this.painel.set('ajuste');
    this.motivoAjuste.set('');
    this.previa.set(null);
    this.payloadAjuste = undefined;
    this.itensAjuste.set(this.participante.parcelas.map(item => ({
      itemId: item.itemId,
      elegivel: item.elegivel,
      valorFixado: item.valorFixado,
    })));
    this.extrasAjuste.set(this.participante.extras.map(extra => ({
      id: extra.id, titulo: extra.titulo, valor: extra.valor,
    })));
    if (adicionarExtra) this.adicionarExtra();
    this.erro.set('');
    this.conflito.set(false);
  }

  atualizarElegibilidade(indice: number, elegivel: boolean): void {
    this.itensAjuste.update(itens => itens.map((item, i) => i === indice ? { ...item, elegivel } : item));
    this.invalidarPrevia();
  }

  atualizarValorFixado(indice: number, valor: number | null): void {
    this.itensAjuste.update(itens => itens.map((item, i) => i === indice ? { ...item, valorFixado: valor } : item));
    this.invalidarPrevia();
  }

  atualizarExtra(indice: number, campo: 'titulo' | 'valor', valor: string | number | null): void {
    this.extrasAjuste.update(extras => extras.map((extra, i) => i === indice
      ? { ...extra, [campo]: campo === 'valor' ? valor === '' ? null : Number(valor) : String(valor ?? '') }
      : extra));
    this.invalidarPrevia();
  }

  adicionarExtra(): void {
    this.extrasAjuste.update(extras => [...extras, { titulo: '', valor: null }]);
    this.invalidarPrevia();
  }

  removerExtra(indice: number): void {
    this.extrasAjuste.update(extras => extras.filter((_, i) => i !== indice));
    this.invalidarPrevia();
  }

  preverAjuste(): void {
    if (!this.podeAjustar || !this.evento.versao || !this.motivoAjuste().trim() ||
        !this.ajusteValido()) return;
    const payload = this.criarPayloadAjuste(this.evento.versao);
    this.ocupado.set(true);
    this.erro.set('');
    this.api.preverAjusteParticipante(this.evento.id, this.participante.participanteId, payload)
      .pipe(finalize(() => this.ocupado.set(false)))
      .subscribe({
        next: previa => {
          this.payloadAjuste = { ...payload, versao: previa.versao };
          this.previa.set(previa);
          this.conflito.set(false);
        },
        error: erro => this.mostrarFalha(erro, 'Não foi possível calcular o impacto do ajuste. Seus dados foram preservados.'),
      });
  }

  confirmarAjuste(): void {
    const payload = this.payloadAjuste;
    if (!payload || !this.previa() || !this.podeAjustar) return;
    this.ocupado.set(true);
    this.erro.set('');
    this.api.ajustarParticipante(this.evento.id, this.participante.participanteId, payload)
      .pipe(finalize(() => this.ocupado.set(false)))
      .subscribe({
        next: resposta => {
          this.toast.success('Cobrança individual atualizada.');
          this.painel.set('detalhe');
          this.previa.set(null);
          this.atualizado.emit();
          if (resposta.participante.credito > 0) {
            this.recebimentos.update(atual => atual
              ? { ...atual, credito: resposta.participante.credito }
              : atual);
          }
        },
        error: erro => this.mostrarFalha(erro, 'Não foi possível confirmar o ajuste. Seus dados foram preservados.'),
      });
  }

  abrirDevolucaoCredito(): void {
    if (!this.participante.rateado || !this.podeAjustar || this.participante.credito <= 0) return;
    this.painel.set('devolver-credito');
    this.creditoMotivo.set('');
    this.confirmaDevolucao.set(false);
    this.erro.set('');
  }

  devolverCredito(): void {
    const motivo = this.creditoMotivo().trim();
    if (!this.participante.rateado || !this.podeAjustar || this.participante.credito <= 0 || !motivo ||
        motivo.length > 255 || !this.confirmaDevolucao()) return;
    this.ocupado.set(true);
    this.erro.set('');
    this.api.devolverCredito(this.evento.id, this.participante.participanteId, this.evento.versao, motivo)
      .pipe(finalize(() => this.ocupado.set(false)))
      .subscribe({
        next: () => {
          this.toast.success('Devolução do crédito registrada para processamento pela tesouraria.');
          this.painel.set('detalhe');
          this.atualizado.emit();
        },
        error: erro => this.mostrarFalha(erro, 'Não foi possível registrar a devolução do crédito.'),
      });
  }

  atualizarDados(): void {
    if (!this.participante.rateado) return;
    this.carregando.set(true);
    this.erro.set('');
    this.api.obter(this.evento.id).pipe(switchMap(evento => {
      const atual = evento.participantes?.find(
        participante => participante.participanteId === this.participante.participanteId,
      );
      if (!atual || !atual.cobrancaId || !this.acesso.tem('financeiro.lancamentos.consultar')) {
        return of({ evento, participante: atual, recebimentos: null });
      }
      return this.api.obterRecebimentos(atual.cobrancaId).pipe(
        map(recebimentos => ({ evento, participante: atual, recebimentos })),
      );
    }),
      finalize(() => this.carregando.set(false)),
    ).subscribe({
      next: ({ evento, participante, recebimentos }) => {
        if (!participante) {
          this.mostrarFalha(new Error('O participante não foi encontrado no cadastro atualizado.'), 'Não foi possível atualizar a ficha.');
          this.conflito.set(true);
          return;
        }
        this.evento = evento;
        this.participante = {
          ...participante,
          nome: participante.nome || this.participante.nome,
          rateado: true,
          isento: false,
          motivoIsencao: null,
        };
        this.recebimentos.set(recebimentos);
        this.invalidarPrevia();
        this.conflito.set(false);
      },
      error: erro => {
        this.mostrarFalha(erro, 'Não foi possível atualizar os dados financeiros. Seus dados foram preservados.');
        this.conflito.set(true);
      },
    });
  }

  private criarPayloadAjuste(versao: string): AjusteParticipanteInput {
    return {
      versao,
      motivo: this.motivoAjuste().trim(),
      itens: this.itensAjuste().map(item => ({ ...item })),
      extras: this.extrasAjuste().map(extra => ({
        ...(extra.id ? { id: extra.id } : {}),
        titulo: extra.titulo.trim(),
        valor: this.centavos(extra.valor ?? 0) / 100,
      })),
    };
  }

  ajusteValido(): boolean {
    return this.itensAjuste().every(item =>
      item.valorFixado === null || (this.valorMonetarioValido(item.valorFixado) && item.valorFixado >= 0)) &&
      this.extrasAjuste().every(extra => extra.titulo.trim().length > 0 &&
        extra.valor !== null && this.valorMonetarioValido(extra.valor) && extra.valor > 0 &&
        this.centavos(extra.valor) > 0) &&
      this.motivoAjuste().trim().length <= 255;
  }

  invalidarPrevia(): void {
    this.previa.set(null);
    this.payloadAjuste = undefined;
  }

  private dataValida(data: string): boolean {
    if (!/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(data)) return false;
    const parsed = new Date(`${data}T00:00:00Z`);
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === data &&
      data <= DATA_CIVIL_CLUBE.format(new Date());
  }

  private centavos(valor: number): number {
    return Number.isFinite(valor) ? Math.round(valor * 100) : 0;
  }

  private valorMonetarioValido(valor: number | null): boolean {
    return typeof valor === 'number' && Number.isFinite(valor) &&
      Math.abs(valor * 100 - Math.round(valor * 100)) < 0.000001;
  }

  private mostrarFalha(erro: unknown, fallback: string): void {
    const http = erro instanceof HttpErrorResponse ? erro : null;
    const conflito = http?.status === 409;
    const incerto = http !== null && (http.status === 0 || http.status >= 500);
    const mensagem = erro instanceof HttpErrorResponse ? erroEvento(erro) : fallback;
    this.conflito.set(conflito || incerto);
    this.erro.set(conflito || incerto
      ? `${mensagem} Os dados preenchidos foram preservados. Atualize os dados antes de confirmar novamente.`
      : mensagem);
    this.toast.error(this.erro());
  }
}
