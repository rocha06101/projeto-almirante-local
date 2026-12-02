import { A11yModule, CdkTrapFocus } from '@angular/cdk/a11y';
import { CurrencyPipe, NgTemplateOutlet } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, ElementRef, HostListener, Injector, Input, OnChanges, OnInit, SimpleChanges, ViewChild, afterNextRender, computed, inject, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { Subject, auditTime, catchError, filter, finalize, map, merge, of, switchMap } from 'rxjs';
import {
  EventoDto, EventoFichaFinanceira, EventoLancamento, EventoParticipante, MinhaDevolucao,
} from '../../../core/models/evento.model';
import { EventosService } from '../../../core/services/eventos';
import { NotificacoesService } from '../../../core/services/notificacoes';
import { PermissoesService } from '../../../core/services/permissoes';
import { ToastService } from '../../../core/services/toast.service';
import { User } from '../../../core/services/user';
import { EventoFormulario } from '../formulario/evento-formulario';
import { EventoParticipanteFinanceiro } from './evento-participante-financeiro';
import { erroEvento, formatarData, liquidacaoConfirmavel, motivoValido, nomeEvento, respostaIncerta } from '../eventos.utils';

type DestinoSaida = 'fechar' | 'voltar' | 'estorno';
type OperacaoFinanceira = 'edicao' | 'estorno' | 'exclusao';
type SituacaoFinanceira =
  | { estado: 'carregando' | 'indisponivel' | 'erro' }
  | { estado: 'pronta'; evento: EventoParticipante };

const SITUACOES_COBRANCA = {
  Pendente: { rotulo: 'Pendente', cor: 'warning' },
  Atrasado: { rotulo: 'A pagar · Em atraso', cor: 'danger' },
  Pago: { rotulo: 'Pagamento registrado', cor: 'neutra' },
  integral: { rotulo: 'Pago', cor: 'success' },
  parcial: { rotulo: 'Pago parcialmente', cor: 'info' },
  parcialAtrasado: { rotulo: 'Parcial · Em atraso', cor: 'danger' },
  isento: { rotulo: 'Isento', cor: 'event' },
} as const;

function situacaoCobranca(cobranca: EventoLancamento) {
  const pago = cobranca.valorPago ?? 0;
  if (Number.isFinite(pago) && pago > 0 && cobranca.valor > 0) {
    if (pago >= cobranca.valor) return SITUACOES_COBRANCA.integral;
    return cobranca.status === 'Atrasado' ? SITUACOES_COBRANCA.parcialAtrasado : SITUACOES_COBRANCA.parcial;
  }
  return SITUACOES_COBRANCA[cobranca.status];
}

@Component({
  selector: 'app-evento-detalhes', imports: [A11yModule, FormsModule, CurrencyPipe, NgTemplateOutlet, EventoFormulario, EventoParticipanteFinanceiro],
  templateUrl: './evento-detalhes.html', styleUrl: './evento-detalhes.scss',
})
export class EventoDetalhes implements OnInit, OnChanges {
  @Input() id: string | null = null;
  @Input() data = '';
  @Input() dataMinima = '';
  readonly fechar = output<void>();
  readonly atualizado = output<void>();
  readonly api = inject(EventosService);
  readonly acesso = inject(PermissoesService);
  private readonly usuarios = inject(User);
  private readonly notificacoes = inject(NotificacoesService);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  @ViewChild(CdkTrapFocus) foco!: CdkTrapFocus;
  @ViewChild(EventoFormulario) formulario?: EventoFormulario;
  @ViewChild('continuarEdicao') continuarEdicao?: ElementRef<HTMLButtonElement>;
  @ViewChild('dialogBody') corpo!: ElementRef<HTMLElement>;
  private readonly consulta = new Subject<string>();
  private readonly consultaFinanceira = new Subject<string>();
  readonly financeiro = signal<SituacaoFinanceira>({ estado: 'indisponivel' });
  readonly statusDevolucao: Record<MinhaDevolucao['status'], string> = {
    Pendente: 'Pendente',
    Pago: 'Paga',
    Atrasado: 'Atrasada',
  };
  readonly evento = signal<EventoDto | null>(null);
  readonly fichaParticipanteId = signal<string | null>(null);
  readonly participantes = computed(() => {
    const evento = this.evento();
    if (!evento) return [];

    const inscritos = new Set(evento.membros);
    return this.participantesComHistorico().map(id => {
      const composicao = evento.participantes?.find(p => p.participanteId === id);
      const cobrancas = evento.lancamentos.filter(l => (l.membroId ?? l.visitanteId) === id).map(l => ({
        ...l, situacao: situacaoCobranca(l),
      }));
      const isencoes = (evento.isencoes ?? []).filter(i => i.membroId === id);
      return {
        id, nome: composicao?.nome ?? null, composicao,
        inscrito: inscritos.has(id) || !!composicao, cobrancas, isencoes,
        devolucoes: (evento.devolucoes ?? []).filter(d => d.membroId === id ||
          evento.lancamentos.some(l => l.id === d.lancamentoOrigemId && (l.membroId ?? l.visitanteId) === id)),
        situacao: isencoes.length ? SITUACOES_COBRANCA.isento : cobrancas.length === 1 ? cobrancas[0].situacao : null,
      };
    });
  });
  readonly relacionados = signal<EventoDto[]>([]);
  readonly nomes = signal<Record<string, string>>({});
  readonly carregando = signal(false);
  readonly ocupado = signal(false);
  readonly erro = signal('');
  readonly erroGrupo = signal('');
  readonly conflito = signal(false);
  private readonly operacaoIncerta = signal<OperacaoFinanceira | null>(null);
  readonly incerto = computed(() => this.operacaoIncerta() !== null);
  readonly motivoValido = motivoValido;
  readonly liquidacaoConfirmavel = liquidacaoConfirmavel;
  readonly nomeEvento = nomeEvento;
  readonly formatarData = formatarData;
  readonly fichaParticipante = computed(() => {
    const id = this.fichaParticipanteId();
    return id ? this.fichaFinanceiraParticipante(id) : null;
  });
  readonly tituloFicha = computed(() => this.fichaParticipante()?.nome ?? null);
  modo: 'detalhes' | 'editar' | 'criar' | 'excluir' | 'estornar' = 'detalhes';
  descarte: DestinoSaida | null = null;
  private focoAntesDescarte: HTMLElement | null = null;
  motivo = '';
  confirmaExclusao = false;
  confirmaEstorno = false;
  alvoEstorno: { eventoId: string; membroId: string; versao: string } | null = null;
  private focoAntesEstorno: HTMLElement | null = null;

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['id'] && !changes['id'].firstChange && this.id) this.carregar(this.id);
  }

  ngOnInit(): void {
    merge(
      this.consultaFinanceira,
      this.notificacoes.eventosAlterados$.pipe(
        map(eventoId => ({ eventoId, aberto: this.id })),
        filter(({ eventoId, aberto }) => !!aberto && (eventoId === null || eventoId === aberto)),
        auditTime(0),
        map(({ aberto }) => aberto),
        filter((id): id is string => id !== null && id === this.id),
      ),
    ).pipe(switchMap(id => {
      this.financeiro.set({ estado: 'carregando' });
      return this.api.obterMeuEvento(id).pipe(
        map((evento): SituacaoFinanceira => ({ estado: 'pronta', evento })),
        catchError((erro: unknown) => of<SituacaoFinanceira>({
          estado: erro instanceof HttpErrorResponse && erro.status === 404 ? 'indisponivel' : 'erro',
        })),
      );
    }), takeUntilDestroyed(this.destroyRef)).subscribe(situacao => this.financeiro.set(situacao));

    this.consulta.pipe(switchMap(id => {
      const reconciliando = this.incerto() || this.conflito();
      this.evento.set(null); this.relacionados.set([]);
      this.erro.set(''); this.erroGrupo.set(''); this.modo = 'detalhes';
      this.alvoEstorno = null; this.motivo = ''; this.confirmaExclusao = false; this.confirmaEstorno = false;
      if (!this.acesso.tem('eventos.consultar')) return of(null);
      this.carregando.set(true);
      return this.api.obter(id).pipe(switchMap(evento => {
        this.evento.set(evento);
        this.conflito.set(false);
        this.operacaoIncerta.set(null);
        if (reconciliando) this.atualizado.emit();
        return this.api.listar({ dataInicial: evento.dataEvento, dataFinal: evento.dataEvento }).pipe(
          catchError(e => { this.erroGrupo.set(erroEvento(e)); return of(null); }),
        );
      }), catchError(e => {
        if (this.operacaoIncerta() === 'exclusao' && e instanceof HttpErrorResponse && e.status === 404) {
          this.erro.set('O evento não está disponível para consulta. O servidor pode ter concluído a exclusão, mas o resultado permanece sem confirmação.');
        } else {
          this.erro.set(erroEvento(e));
        }
        return of(null);
      }), finalize(() => this.carregando.set(false)));
    }), takeUntilDestroyed(this.destroyRef)).subscribe(r => {
      if (r) {
        this.dataMinima = r.dataMinimaCadastro;
        this.relacionados.set(r.items.filter(e => e.eventoGrupoId === this.evento()?.eventoGrupoId));
      }
    });
    if (this.id) this.carregar(this.id); else this.modo = 'criar';
    if (this.acesso.tem('eventos.consultar') && this.acesso.tem('membros.consultar') && this.id) this.usuarios.listarMembros().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: m => this.nomes.set(Object.fromEntries(m.map(v => [v.id, v.nome]))),
      // O detalhe continua legível pelos IDs reais quando a consulta de nomes falha.
      error: () => {},
    });
  }
  carregar(id = this.id): void {
    if (!id || this.ocupado()) return;
    if ((this.incerto() || this.conflito()) && (id !== this.id || this.carregando())) return;
    this.id = id;
    this.consulta.next(id);
    this.consultaFinanceira.next(id);
    this.focarInicio();
  }
  abrirFichaFinanceira(participanteId: string): void {
    if (!this.evento() || !this.participantes().some(p => p.id === participanteId) ||
        !this.acesso.tem('eventos.consultar')) return;
    this.fichaParticipanteId.set(participanteId);
    this.focarInicio();
  }
  fecharFichaFinanceira(): void { this.fichaParticipanteId.set(null); }
  recarregarFinanceiro(): void {
    if (this.id && this.financeiro().estado !== 'carregando') this.consultaFinanceira.next(this.id);
  }
  editar(): void {
    if (this.acesso.tem('eventos.editar') && this.evento() && !this.ocupado() && !this.incerto() && !this.conflito() && !this.carregando() && !this.erroGrupo()) { this.modo = 'editar'; this.focarInicio(); }
  }
  pedirExclusao(): void {
    if (!this.evento() || !this.acesso.tem('eventos.excluir') || this.ocupado() || this.carregando() || this.incerto() || this.conflito() || this.exclusaoBloqueada()) return;
    this.erro.set(''); this.motivo = ''; this.confirmaExclusao = false; this.modo = 'excluir';
    this.focarInicio();
  }
  excluir(): void {
    const e = this.evento();
    if (!e || this.modo !== 'excluir' || this.ocupado() || this.conflito() || this.incerto() || !this.confirmaExclusao || !motivoValido(this.motivo) ||
      !this.acesso.tem('eventos.excluir') || this.exclusaoBloqueada()) return;
    this.ocupado.set(true); this.erro.set('');
    this.api.excluir(e.id, e.versao, this.motivo.trim()).pipe(takeUntilDestroyed(this.destroyRef), finalize(() => this.ocupado.set(false))).subscribe({
      next: () => { this.toast.success('Evento excluído. Cobranças em aberto desativadas; histórico de pagamentos preservado.'); this.atualizado.emit(); this.fechar.emit(); },
      error: err => this.falhaFinanceira(err, 'exclusao'),
    });
  }
  exclusaoBloqueada(): boolean {
    return !this.evento() || liquidacaoConfirmavel(this.evento()!) === false;
  }
  participantesComHistorico(): string[] {
    const e = this.evento();
    return e ? [...new Set([
      ...e.membros,
      ...e.lancamentos.flatMap(l => [l.membroId, l.visitanteId].filter((id): id is string => !!id)),
      ...(e.participantes ?? []).map(p => p.participanteId),
      ...(e.devolucoes ?? []).flatMap(d => {
        if (d.membroId) return [d.membroId];
        const origem = e.lancamentos.find(l => l.id === d.lancamentoOrigemId);
        const participanteId = origem?.membroId ?? origem?.visitanteId;
        return participanteId ? [participanteId] : [];
      }),
      ...(e.isencoes ?? []).map(i => i.membroId),
    ])] : [];
  }
  podeEstornar(membroId: string): boolean {
    const e = this.evento();
    return !!e && Array.isArray(e.devolucoes) && this.acesso.tem('eventos.editar') &&
      e.lancamentos.some(l => (l.membroId ?? l.visitanteId) === membroId && l.status === 'Pago');
  }
  pedirEstorno(membroId: string): void {
    const e = this.evento();
    if (!e || !this.podeEstornar(membroId) || this.ocupado() || this.carregando() || this.incerto() || this.conflito()) return;
    this.focoAntesEstorno = document.activeElement as HTMLElement | null;
    this.alvoEstorno = { eventoId: e.id, membroId, versao: e.versao };
    this.motivo = ''; this.confirmaEstorno = false; this.erro.set(''); this.modo = 'estornar'; this.focarInicio();
  }
  cancelarEstorno(): void {
    if (this.ocupado()) return;
    this.modo = 'detalhes'; this.alvoEstorno = null; this.motivo = ''; this.confirmaEstorno = false;
    afterNextRender(() => {
      const botoes = this.corpo.nativeElement.querySelectorAll<HTMLButtonElement>('[data-estorno]');
      const id = this.focoAntesEstorno?.getAttribute('data-estorno');
      Array.from(botoes).find(b => b.getAttribute('data-estorno') === id)?.focus();
    }, { injector: this.injector });
  }
  estornar(): void {
    const alvo = this.alvoEstorno, e = this.evento();
    if (!alvo || !e || this.modo !== 'estornar' || this.ocupado() || this.incerto() || this.conflito() ||
      !this.confirmaEstorno || !this.podeEstornar(alvo.membroId) || !motivoValido(this.motivo) ||
      alvo.eventoId !== e.id || alvo.versao !== e.versao) return;
    this.ocupado.set(true); this.erro.set('');
    this.api.estornarParticipante(alvo.eventoId, alvo.membroId, { motivo: this.motivo.trim(), versao: alvo.versao })
      .pipe(takeUntilDestroyed(this.destroyRef), finalize(() => this.ocupado.set(false)))
      .subscribe({
        next: () => {
          this.toast.success('Solicitação de estorno registrada. A devolução aguarda processamento pela tesouraria.');
          this.ocupado.set(false); this.atualizado.emit(); this.carregar(alvo.eventoId);
        },
        error: err => this.falhaFinanceira(err, 'estorno'),
      });
  }
  private falhaFinanceira(err: unknown, operacao: OperacaoFinanceira): void {
    const mensagem = erroEvento(err);
    this.erro.set(mensagem); this.toast.error(mensagem);
    this.conflito.set(err instanceof HttpErrorResponse && err.status === 409);
    this.operacaoIncerta.set(respostaIncerta(err) ? operacao : null);
    this.confirmaEstorno = false; this.confirmaExclusao = false;
  }
  salvo(evento: EventoDto): void {
    this.ocupado.set(false); this.atualizado.emit();
    // Após editar, o GET é a fonte do estado atual dos detalhes.
    if (this.modo === 'criar') this.fechar.emit();
    else this.carregar(evento.id);
  }
  falhaEdicao(tipo: 'incerta' | 'conflito'): void {
    this.operacaoIncerta.set(tipo === 'incerta' ? 'edicao' : null);
    this.conflito.set(tipo === 'conflito');
  }
  nomeMembro(id: string): string {
    return this.evento()?.participantes?.find(p => p.participanteId === id)?.nome ||
      this.nomes()[id] || `Participante ${id}`;
  }
  fichaFinanceiraParticipante(id: string): EventoFichaFinanceira | null {
    const evento = this.evento();
    if (!evento) return null;
    const composicao = evento.participantes?.find(p => p.participanteId === id);
    if (composicao) {
      return {
        participanteId: composicao.participanteId,
        nome: composicao.nome || this.nomeMembro(id),
        cobrancaId: composicao.cobrancaId,
        rateado: true,
        isento: false,
        motivoIsencao: null,
        status: composicao.status,
        valor: composicao.valor,
        recebido: composicao.recebido,
        saldo: composicao.saldo,
        credito: composicao.credito,
        parcelas: composicao.parcelas,
        extras: composicao.extras,
      };
    }

    const lancamento = evento.lancamentos.find(l => (l.membroId ?? l.visitanteId) === id);
    const isencao = (evento.isencoes ?? []).find(i => i.membroId === id);
    const valor = lancamento?.valor ?? 0;
    const recebido = lancamento
      ? lancamento.valorPago ?? (lancamento.status === 'Pendente' || lancamento.status === 'Atrasado' ? 0 : null)
      : isencao ? 0 : null;
    const saldo = recebido !== null
      ? Math.max(0, valor - recebido)
      : lancamento?.status === 'Pendente' || lancamento?.status === 'Atrasado' ? valor : null;
    return {
      participanteId: id,
      nome: this.nomeMembro(id),
      cobrancaId: lancamento?.id ?? null,
      rateado: false,
      isento: !!isencao,
      motivoIsencao: isencao?.motivo ?? null,
      status: lancamento?.status ?? null,
      valor,
      recebido,
      saldo,
      credito: 0,
      parcelas: [],
      extras: [],
    };
  }
  private focarInicio(): void {
    // O botão de origem sai do DOM na troca de modo; preserva o foco dentro do diálogo.
    afterNextRender(() => {
      this.corpo.nativeElement.scrollTop = 0;
      this.foco.focusTrap.focusInitialElement();
    }, { injector: this.injector });
  }
  @HostListener('document:keydown.escape', ['$event'])
  escape(event: Event): void {
    if (event.defaultPrevented) return;
    event.preventDefault(); event.stopPropagation();
    if (this.descarte) this.continuarEditando();
    else this.sair();
  }
  cliqueBackdrop(event: MouseEvent): void { if (event.target === event.currentTarget) this.sair(); }
  sair(destino: DestinoSaida = 'fechar'): void {
    if (this.ocupado() || this.descarte) return;
    if (this.formulario?.temAlteracoes() || (this.modo === 'estornar' && !!this.motivo.trim())) {
      this.focoAntesDescarte = document.activeElement as HTMLElement | null;
      this.descarte = destino;
      afterNextRender(() => this.continuarEdicao?.nativeElement.focus(), { injector: this.injector });
    } else this.concluirSaida(destino);
  }
  continuarEditando(): void {
    this.descarte = null;
    afterNextRender(() => this.focoAntesDescarte?.focus(), { injector: this.injector });
  }
  descartar(): void {
    if (!this.descarte || this.ocupado()) return;
    const destino = this.descarte;
    this.descarte = null;
    this.concluirSaida(destino);
  }
  private concluirSaida(destino: DestinoSaida): void {
    if (destino === 'estorno') this.cancelarEstorno();
    else if (destino === 'voltar') this.carregar();
    else this.fechar.emit();
  }
}
