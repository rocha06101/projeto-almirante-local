import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { PermissoesService } from '../../core/services/permissoes';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { BaseChartDirective, provideCharts, withDefaultRegisterables } from 'ng2-charts';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { of, Subject } from 'rxjs';

import { routes } from '../../app.routes';
import { TesourariaResumoResponse } from '../../core/models/tesouraria.model';
import { ToastService } from '../../core/services/toast.service';
import { AuthService } from '../../core/services/auth';
import { TesourariaService } from '../../core/services/tesouraria';
import { Treasury } from './treasury';

describe('Treasury', () => {
  let fixture: ComponentFixture<Treasury>;
  let pagina: HTMLElement;
  let resposta: Subject<TesourariaResumoResponse>;
  const obterResumo = vi.fn();
  const mostrarErro = vi.fn();
  const resumo: TesourariaResumoResponse = {
    saldoEmCaixa: -1234.56,
    receitaMes: 890.12,
    despesasMes: 345.67,
    mensalidadesPendentes: 12,
    receitasDespesas: [
      { ano: 2025, mes: 9, entradas: 120, saidas: 80 },
      { ano: 2025, mes: 10, entradas: 150, saidas: 90 },
      { ano: 2025, mes: 11, entradas: 0, saidas: 35 },
      { ano: 2025, mes: 12, entradas: 250, saidas: 0 },
      { ano: 2026, mes: 1, entradas: 300, saidas: 110 },
      { ano: 2026, mes: 2, entradas: 890.12, saidas: 345.67 },
    ],
  };

  function valorDoCartao(titulo: string): string | undefined {
    const cartao = Array.from(pagina.querySelectorAll('app-kpi-component'))
      .find(elemento => elemento.querySelector('.title')?.textContent?.trim() === titulo);
    return cartao?.querySelector('.value')?.textContent?.trim().replace(/\u00a0/g, ' ');
  }

  function responder(dados: TesourariaResumoResponse): void {
    resposta.next(dados);
    fixture.detectChanges();
  }

  beforeEach(async () => {
    resposta = new Subject<TesourariaResumoResponse>();
    obterResumo.mockReset().mockReturnValue(resposta);
    mostrarErro.mockReset();
    await TestBed.configureTestingModule({
      imports: [Treasury],
      providers: [
        provideCharts(withDefaultRegisterables()),
        {
          provide: PermissoesService,
          useValue: { tem: (permissao: string) => permissao === 'financeiro.tesouraria.consultar' },
        },
        { provide: TesourariaService, useValue: { obterResumo } },
        { provide: ToastService, useValue: { error: mostrarErro } },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(Treasury);
    pagina = fixture.nativeElement;
    fixture.detectChanges();
  });

  it('carrega o resumo uma vez e exibe os valores por cartão e as seis competências', () => {
    responder(resumo);

    expect(obterResumo).toHaveBeenCalledTimes(1);
    expect(valorDoCartao('Saldo em caixa')).toBe('-R$ 1.234,56');
    expect(valorDoCartao('Receita do mês')).toBe('R$ 890,12');
    expect(valorDoCartao('Despesas do mês')).toBe('R$ 345,67');
    expect(valorDoCartao('Mensalidades pendentes')).toBe('12');
    expect(pagina.querySelector('canvas')).not.toBeNull();

    const diretiva = fixture.debugElement.query(By.directive(BaseChartDirective))
      .injector.get(BaseChartDirective);
    const grafico = diretiva.chart?.data ?? diretiva.data;
    expect(grafico).toBeDefined();
    expect(grafico?.labels).toEqual([
      'Set/2025', 'Out/2025', 'Nov/2025', 'Dez/2025', 'Jan/2026', 'Fev/2026',
    ]);
    expect(grafico?.datasets.map(({ label, data }) => ({ label, data }))).toEqual([
      { label: 'Receitas', data: [120, 150, 0, 250, 300, 890.12] },
      { label: 'Despesas', data: [80, 90, 35, 0, 110, 345.67] },
    ]);
  });

  it('exibe os quatro zeros da API mesmo com o gráfico vazio', () => {
    responder({
      saldoEmCaixa: 0, receitaMes: 0, despesasMes: 0, mensalidadesPendentes: 0,
      receitasDespesas: [],
    });

    expect(valorDoCartao('Saldo em caixa')).toBe('R$ 0,00');
    expect(valorDoCartao('Receita do mês')).toBe('R$ 0,00');
    expect(valorDoCartao('Despesas do mês')).toBe('R$ 0,00');
    expect(valorDoCartao('Mensalidades pendentes')).toBe('0');
    expect(pagina.querySelector('[role="status"]')?.textContent)
      .toContain('Nenhum dado financeiro disponível para o período.');
    expect(pagina.querySelector('canvas')).toBeNull();
  });

  it.each([undefined, null, '', '345.67', NaN, Infinity])(
    'exibe apenas a despesa como indisponível quando o campo contém %s',
    despesasMes => {
      const { despesasMes: _despesasMes, ...demaisCampos } = resumo;
      const payload = despesasMes === undefined ? demaisCampos : { ...demaisCampos, despesasMes };
      responder(payload as TesourariaResumoResponse);

      expect(valorDoCartao('Saldo em caixa')).toBe('-R$ 1.234,56');
      expect(valorDoCartao('Receita do mês')).toBe('R$ 890,12');
      expect(valorDoCartao('Despesas do mês')).toBe('Indisponível');
      expect(valorDoCartao('Mensalidades pendentes')).toBe('12');
      expect(pagina.querySelector('canvas')).not.toBeNull();
    },
  );

  it.each([-1, 1.5, '12', null])('rejeita a contagem de mensalidades %s', mensalidadesPendentes => {
    responder({ ...resumo, mensalidadesPendentes } as TesourariaResumoResponse);

    expect(valorDoCartao('Mensalidades pendentes')).toBe('Indisponível');
    expect(valorDoCartao('Saldo em caixa')).toBe('-R$ 1.234,56');
    expect(valorDoCartao('Receita do mês')).toBe('R$ 890,12');
    expect(valorDoCartao('Despesas do mês')).toBe('R$ 345,67');
  });

  it('exibe o carregamento antes da resposta, sem valores nos cartões', () => {
    expect(pagina.querySelector('[role="status"]')?.textContent)
      .toContain('Carregando dados financeiros...');
    expect(pagina.querySelectorAll('app-kpi-component .value')).toHaveLength(0);
    expect(pagina.querySelector('canvas')).toBeNull();
  });

  it.each([
    [500, 'Não foi possível carregar o resumo da tesouraria.'],
    [403, 'Você não possui permissão para consultar o resumo da tesouraria.'],
  ])('trata HTTP %s e remove os valores anteriores', (status, mensagem) => {
    responder(resumo);
    resposta.error(new HttpErrorResponse({ status }));
    fixture.detectChanges();

    expect(pagina.querySelector('[role="alert"]')?.textContent).toContain(mensagem);
    expect(pagina.querySelectorAll('app-kpi-component .value')).toHaveLength(0);
    expect(pagina.querySelector('canvas')).toBeNull();
    if (status === 500) {
      expect(mostrarErro).toHaveBeenCalledExactlyOnceWith(mensagem);
    } else {
      expect(mostrarErro).not.toHaveBeenCalled();
    }
  });
});

@Component({ template: '' })
class PerfilDeTeste {}

describe('Permissões da rota da tesouraria', () => {
  const rotaTesouraria = routes.find(route => route.path === '')!.children!
    .find(route => route.path === 'treasury')!;

  let harness: RouterTestingHarness;
  let http: HttpTestingController;

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([rotaTesouraria, { path: 'perfil', component: PerfilDeTeste }]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: { isLoggedIn: () => true, validateSession: () => of(true) } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create();
  });

  afterEach(() => http.verify());

  it.each([
    ['ADM', true], ['DIR', true], ['DIRA', true], ['TES', true], ['SEC', false],
  ] as const)('aguarda a autorização de %s ao acessar a URL direta', async (role, autorizado) => {
    const navegacao = harness.navigateByUrl('/treasury');
    const autorizacao = await vi.waitFor(() => http.expectOne('/api/Me/Permissoes'));
    expect(harness.routeNativeElement).toBeNull();
    http.expectNone(req => req.url === '/api/Lancamentos');

    autorizacao.flush({
      cargo: { id: 'c1', role, nome: role },
      permissoes: autorizado ? ['financeiro.lancamentos.consultar'] : [],
      permissoesPorDesignacao: [],
      versaoAutorizacao: 1,
    });
    await navegacao;
    expect(TestBed.inject(Router).url).toBe(autorizado ? '/treasury' : '/perfil');

    if (autorizado) {
      http.expectOne(req => req.method === 'GET' && req.url === '/api/Lancamentos')
        .flush({ items: [], total: 0, page: 1, pageSize: 10, totalPages: 1 });
      harness.detectChanges();
      expect(harness.routeNativeElement?.textContent).toContain('Nenhum lançamento encontrado.');
      expect(harness.routeNativeElement?.textContent).not.toContain('Você não tem permissão');
    } else {
      http.expectNone(req => req.url === '/api/Lancamentos');
    }

    http.expectNone({ method: 'GET', url: '/api/Tesouraria/Resumo' });
    http.expectNone('/api/Me/Permissoes');
  });
});
