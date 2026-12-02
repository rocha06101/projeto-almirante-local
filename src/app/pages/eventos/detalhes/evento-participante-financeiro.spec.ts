import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import {
  AjusteParticipanteResponse, EventoDto, EventoFichaFinanceira, RecebimentosEvento,
} from '../../../core/models/evento.model';
import { EventosService } from '../../../core/services/eventos';
import { PermissoesService } from '../../../core/services/permissoes';
import { ToastService } from '../../../core/services/toast.service';
import { EventoParticipanteFinanceiro } from './evento-participante-financeiro';

const evento: EventoDto = {
  id: 'e1', eventoGrupoId: 'g1', eventoReferenciaId: null, dataEvento: '2026-12-20', local: 'Sítio',
  membros: ['m1'], quantidadeMembros: 1, transporte: { valor: 0, ehGratis: true },
  alimentacao: { individual: true, valor: 0 }, seguroObrigatorio: 0, valorPorMembro: 150,
  total: 150, versao: 'versao-1', ativo: true, lancamentos: [],
};

const participante: EventoFichaFinanceira = {
  participanteId: 'm1', nome: 'Ana', cobrancaId: 'l1', rateado: true, isento: false, motivoIsencao: null,
  status: 'Pendente', valor: 150, recebido: 0, saldo: 150, credito: 0,
  parcelas: [
    { itemId: 'transporte', titulo: 'Transporte', modalidade: 'TotalFixo', elegivel: true, valorFixado: null, valor: 100, recebido: 0, saldo: 100 },
    { itemId: 'inscricao', titulo: 'Inscrição', modalidade: 'PorParticipante', elegivel: true, valorFixado: null, valor: 50, recebido: 0, saldo: 50 },
  ],
  extras: [],
};

const recebimentos: RecebimentosEvento = {
  lancamentoId: 'l1', valor: 150, recebido: 0, saldo: 150, credito: 0, status: 'Pendente',
  pagamentoSemDados: false, recebimentos: [], itens: [
    { itemId: 'transporte', extraId: null, titulo: 'Transporte', valor: 100, recebido: 0, saldo: 100, situacao: 'EmAberto' },
    { itemId: 'inscricao', extraId: null, titulo: 'Inscrição', valor: 50, recebido: 0, saldo: 50, situacao: 'EmAberto' },
  ],
};

describe('Ficha financeira de participante de evento', () => {
  let fixture: ComponentFixture<EventoParticipanteFinanceiro>;
  let http: HttpTestingController;
  const acesso = { tem: vi.fn((permissao: string) => [
    'eventos.editar', 'financeiro.lancamentos.consultar', 'financeiro.pagamentos.registrar',
  ].includes(permissao)) };

  beforeEach(() => {
    acesso.tem.mockImplementation(permissao => [
      'eventos.editar', 'financeiro.lancamentos.consultar', 'financeiro.pagamentos.registrar',
    ].includes(permissao));
    TestBed.configureTestingModule({
      imports: [EventoParticipanteFinanceiro],
      providers: [
        provideHttpClient(), provideHttpClientTesting(),
        { provide: PermissoesService, useValue: acesso },
        { provide: ToastService, useValue: { success: vi.fn(), error: vi.fn() } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(EventoParticipanteFinanceiro);
    fixture.componentRef.setInput('evento', evento);
    fixture.componentRef.setInput('participante', participante);
    fixture.detectChanges();
    http.expectOne('/api/Lancamentos/l1/Recebimentos').flush(recebimentos);
    fixture.detectChanges();
  });

  afterEach(() => http.verify());

  it('exige distribuição exata e permite um Pix distribuído entre dois itens', () => {
    const c = fixture.componentInstance;
    c.abrirRecebimento();
    c.valorRecebimento.set(150.001);
    c.definirAlocacao('item:transporte', 100);
    c.definirAlocacao('item:inscricao', 50);
    expect(c.podeRegistrarRecebimento).toBe(false);
    c.valorRecebimento.set(150);
    c.definirAlocacao('item:inscricao', 25);
    expect(c.podeRegistrarRecebimento).toBe(false);
    c.registrarRecebimento();
    http.expectNone(request => request.method === 'POST');

    c.definirAlocacao('item:inscricao', 50);
    expect(c.podeRegistrarRecebimento).toBe(true);
    c.registrarRecebimento();
    const request = http.expectOne('/api/Lancamentos/l1/Recebimentos');
    expect(request.request.headers.get('Idempotency-Key')).toBeTruthy();
    expect(request.request.body).toEqual({
      data: c.dataRecebimento(), valor: 150,
      itens: [{ itemId: 'transporte', valor: 100 }, { itemId: 'inscricao', valor: 50 }],
    });
    request.flush({ criado: true, recebimentoId: 'r1', situacao: { ...recebimentos, recebido: 150, saldo: 0 } });
    expect(TestBed.inject(ToastService).success).toHaveBeenCalledWith('Recebimento registrado.');
  });

  it('registra Pix parciais sucessivos sem reutilizar a chave de idempotência', () => {
    const c = fixture.componentInstance;
    c.abrirRecebimento();
    c.dataRecebimento.set('2026-11-18');
    c.valorRecebimento.set(50);
    c.definirAlocacao('item:transporte', 50);
    c.registrarRecebimento();
    const primeiro = http.expectOne('/api/Lancamentos/l1/Recebimentos');
    const primeiraChave = primeiro.request.headers.get('Idempotency-Key');
    primeiro.flush({
      criado: true, recebimentoId: 'r1',
      situacao: { ...recebimentos, recebido: 50, saldo: 100, recebimentos: [{
        id: 'r1', data: '2026-11-18', valor: 50, origem: 'Recebimento', ativo: true,
        registradoPorUsuarioId: 'u1', registradoEmUtc: '2026-11-18T12:00:00Z',
        estornoMotivo: null, estornadoPorUsuarioId: null, estornadoEmUtc: null,
        itens: [{ itemId: 'transporte', extraId: null, titulo: 'Transporte', valor: 50 }],
      }] },
    });

    fixture.componentRef.setInput('participante', {
      ...participante, recebido: 50, saldo: 100,
      parcelas: [
        { ...participante.parcelas[0], recebido: 50, saldo: 50 },
        participante.parcelas[1],
      ],
    });
    fixture.detectChanges();
    c.abrirRecebimento();
    c.dataRecebimento.set('2026-12-02');
    c.valorRecebimento.set(100);
    c.definirAlocacao('item:transporte', 50);
    c.definirAlocacao('item:inscricao', 50);
    c.registrarRecebimento();
    const segundo = http.expectOne('/api/Lancamentos/l1/Recebimentos');
    expect(segundo.request.headers.get('Idempotency-Key')).not.toBe(primeiraChave);
    expect(segundo.request.body).toEqual({
      data: '2026-12-02', valor: 100,
      itens: [{ itemId: 'transporte', valor: 50 }, { itemId: 'inscricao', valor: 50 }],
    });
    segundo.flush({ criado: true, recebimentoId: 'r2', situacao: {
      ...recebimentos, recebido: 150, saldo: 0, status: 'Pago',
      recebimentos: [
        ...c.recebimentos()!.recebimentos,
        {
          id: 'r2', data: '2026-12-02', valor: 100, origem: 'Recebimento', ativo: true,
          registradoPorUsuarioId: 'u1', registradoEmUtc: '2026-12-02T12:00:00Z',
          estornoMotivo: null, estornadoPorUsuarioId: null, estornadoEmUtc: null,
          itens: [
            { itemId: 'transporte', extraId: null, titulo: 'Transporte', valor: 50 },
            { itemId: 'inscricao', extraId: null, titulo: 'Inscrição', valor: 50 },
          ],
        },
      ],
    } });
    expect(c.recebimentos()?.recebimentos).toHaveLength(2);
  });

  it('bloqueia reenvio durante a requisição e preserva os valores em conflito', () => {
    const c = fixture.componentInstance;
    c.abrirRecebimento();
    c.valorRecebimento.set(50);
    c.definirAlocacao('item:transporte', 50);
    c.registrarRecebimento();
    c.registrarRecebimento();
    const request = http.expectOne('/api/Lancamentos/l1/Recebimentos');
    expect(c.ocupado()).toBe(true);
    request.flush({ detail: 'Conflito' }, { status: 409, statusText: 'Conflict' });

    expect(http.match('/api/Lancamentos/l1/Recebimentos')).toHaveLength(0);
    expect(c.valorRecebimento()).toBe(50);
    expect(c.alocacoes()['item:transporte']).toBe(50);
    expect(c.conflito()).toBe(true);
    expect(c.erro()).toContain('preservados');
    expect(TestBed.inject(ToastService).success).not.toHaveBeenCalled();

    c.atualizarDados();
    http.expectOne('/api/Eventos/e1').flush({ ...evento, participantes: [participante] });
    http.expectOne('/api/Lancamentos/l1/Recebimentos').flush(recebimentos);
    expect(c.valorRecebimento()).toBe(50);
    expect(c.alocacoes()['item:transporte']).toBe(50);
    expect(c.conflito()).toBe(false);
  });

  it('reconcilia uma resposta incerta e reutiliza a chave sem duplicar o Pix', () => {
    const c = fixture.componentInstance;
    c.abrirRecebimento();
    c.valorRecebimento.set(50);
    c.definirAlocacao('item:transporte', 50);
    c.registrarRecebimento();
    const primeira = http.expectOne('/api/Lancamentos/l1/Recebimentos');
    const chave = primeira.request.headers.get('Idempotency-Key');
    primeira.flush({ detail: 'Indisponível' }, { status: 500, statusText: 'Server Error' });

    expect(c.conflito()).toBe(true);
    expect(c.valorRecebimento()).toBe(50);
    expect(c.alocacoes()['item:transporte']).toBe(50);
    c.atualizarDados();
    http.expectOne('/api/Eventos/e1').flush({ ...evento, participantes: [participante] });
    http.expectOne('/api/Lancamentos/l1/Recebimentos').flush(recebimentos);

    c.registrarRecebimento();
    const repeticao = http.expectOne('/api/Lancamentos/l1/Recebimentos');
    expect(repeticao.request.headers.get('Idempotency-Key')).toBe(chave);
    repeticao.flush({ criado: true, recebimentoId: 'r1', situacao: { ...recebimentos, recebido: 50, saldo: 100 } });
    expect(TestBed.inject(ToastService).success).toHaveBeenCalledOnce();
  });

  it('mostra o impacto da prévia e confirma o ajuste com a versão retornada', () => {
    const c = fixture.componentInstance;
    c.abrirAjuste(true);
    c.motivoAjuste.set('Isenção de transporte');
    c.atualizarElegibilidade(0, false);
    c.atualizarExtra(0, 'titulo', 'Taxa individual');
    c.atualizarExtra(0, 'valor', 25);
    c.preverAjuste();
    const previewRequest = http.expectOne('/api/Eventos/e1/Participantes/m1/Ajuste/Previa');
    expect(previewRequest.request.body).toEqual({
      versao: 'versao-1', motivo: 'Isenção de transporte',
      itens: [
        { itemId: 'transporte', elegivel: false, valorFixado: null },
        { itemId: 'inscricao', elegivel: true, valorFixado: null },
      ],
      extras: [{ titulo: 'Taxa individual', valor: 25 }],
    });
    const previa: AjusteParticipanteResponse = {
      confirmado: false, versao: 'versao-previa',
      participante: {
        participanteId: 'm1', tipo: 'Membro', membroId: 'm1', visitanteId: null, nome: 'Ana',
        cobrancaId: 'l1', status: 'Pendente', valor: 75, recebido: 0, saldo: 75, credito: 0,
        parcelas: participante.parcelas, extras: [],
      },
      impactos: [{ participanteId: 'm2', nome: 'Beto', valorAntes: 100, valorDepois: 150, diferenca: 50 }],
      indicadores: {
        custo: 200, totalCobrado: 225, recebido: 0, saldoAReceber: 225, devolvido: 0,
        aguardandoDevolucao: 0, despesasCompromissadas: 0, despesasPagas: 0, saldoAPagar: 0,
      },
    };
    previewRequest.flush(previa);
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Beto');
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('150,00');

    c.confirmarAjuste();
    const confirmRequest = http.expectOne('/api/Eventos/e1/Participantes/m1/Ajuste');
    expect(confirmRequest.request.body.versao).toBe('versao-previa');
    confirmRequest.flush({ ...previa, confirmado: true });
    expect(TestBed.inject(ToastService).success).toHaveBeenCalledWith('Cobrança individual atualizada.');
  });

  it('não permite registrar pagamento sem permissão financeira', () => {
    acesso.tem.mockReturnValue(false);
    const c = fixture.componentInstance;
    c.abrirRecebimento();
    c.valorRecebimento.set(50);
    c.definirAlocacao('item:transporte', 50);
    expect(c.podeRegistrarRecebimento).toBe(false);
    c.registrarRecebimento();
    http.expectNone(request => request.method === 'POST');
  });

  it('registra devolução de crédito somente com motivo e confirmação', () => {
    fixture.componentRef.setInput('participante', { ...participante, credito: 25 });
    fixture.detectChanges();
    const c = fixture.componentInstance;
    c.abrirDevolucaoCredito();
    c.creditoMotivo.set('Crédito excedente');
    c.devolverCredito();
    http.expectNone(request => request.url.includes('/Credito/Devolucao'));

    c.confirmaDevolucao.set(true);
    c.devolverCredito();
    const request = http.expectOne('/api/Eventos/e1/Participantes/m1/Credito/Devolucao');
    expect(request.request.body).toEqual({ versao: 'versao-1', motivo: 'Crédito excedente' });
    request.flush(evento);
    expect(TestBed.inject(ToastService).success).toHaveBeenCalledWith(
      'Devolução do crédito registrada para processamento pela tesouraria.',
    );
  });
});
