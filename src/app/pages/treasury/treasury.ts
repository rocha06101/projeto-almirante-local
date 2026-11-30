import { PermissoesService } from '../../core/services/permissoes';
import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { KpiComponent } from "../../shared/components/kpi-component/kpi-component";
import { FinancialEntriesComponent } from "../../shared/components/financial-entries-component/financial-entries-component";
import { ChartConfiguration, ChartData } from 'chart.js';
import { BaseChartDirective } from 'ng2-charts';
import { ThemeService } from '../../core/services/theme';
import { TesourariaService } from '../../core/services/tesouraria';
import { TesourariaCompetencia, TesourariaResumoResponse } from '../../core/models/tesouraria.model';
import { ToastService } from '../../core/services/toast.service';

const moeda = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

function formatarMoeda(valor: unknown): string {
  return typeof valor === 'number' && Number.isFinite(valor)
    ? moeda.format(valor)
    : 'Indisponível';
}

@Component({
  selector: 'app-treasury',
  imports: [ KpiComponent, BaseChartDirective, FinancialEntriesComponent ],
  templateUrl: './treasury.html',
  styleUrl: './treasury.scss',
})
export class Treasury implements OnInit {
  readonly permissoes = inject(PermissoesService);

  private readonly theme = inject(ThemeService);
  private readonly tesourariaService = inject(TesourariaService);
  readonly carregandoResumo = signal(false);
  readonly erroResumo = signal<string | null>(null);
  readonly acessoNegadoResumo = signal(false);
  private readonly resumo = signal<TesourariaResumoResponse | null>(null);
  readonly indicadores = computed(() => {
    const resumo = this.resumo();
    if (!resumo) {
      return null;
    }

    const mensalidades = resumo.mensalidadesPendentes;
    return {
      saldoEmCaixa: formatarMoeda(resumo.saldoEmCaixa),
      receitaMes: formatarMoeda(resumo.receitaMes),
      despesasMes: formatarMoeda(resumo.despesasMes),
      mensalidadesPendentes: Number.isInteger(mensalidades) && mensalidades >= 0
        ? String(mensalidades)
        : 'Indisponível',
    };
  });

  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);

  readonly barChartData: ChartData<'bar'> = {
    labels: [],
    datasets: [
      {
        label: 'Receitas',
        data: [],
        backgroundColor: () => this.theme.isDark() ? '#93B4FF' : '#2F00FC',
        borderRadius: 6,
        maxBarThickness: 32,
      },
      {
        label: 'Despesas',
        data: [],
        backgroundColor: () => this.theme.isDark() ? '#FCA5A5' : '#FF0000',
        borderRadius: 6,
        maxBarThickness: 32,
      },
    ],
  };

  readonly barChartOptions = computed<ChartConfiguration<'bar'>['options']>(() => {
    const dark = this.theme.isDark();
    const labelColor = dark ? '#F9FAFB' : '#666';

    return {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        tooltip: dark ? {
          backgroundColor: '#111827',
          titleColor: labelColor,
          bodyColor: labelColor,
          borderColor: '#8493AE',
          borderWidth: 1,
        } : undefined,
        legend: {
          display: true,
          position: 'top',
          align: 'end',
          labels: {
            color: labelColor,
            usePointStyle: false,
            boxWidth: 12,
            boxHeight: 12,
            padding: 16,
          },
        },
      },
      scales: {
        x: {
          ticks: { color: labelColor },
          grid: { display: false, drawTicks: false },
          border: { display: false },
        },
        y: {
          beginAtZero: true,
          ticks: {
            color: labelColor,
            callback: (value) => `R$ ${value}`,
          },
          grid: { display: false, drawTicks: false },
          border: { display: false },
        },
      },
    };
  });

  ngOnInit(): void {
    if (!this.permissoes.tem('financeiro.tesouraria.consultar')) {
      return;
    }

    this.carregandoResumo.set(true);
    this.erroResumo.set(null);
    this.acessoNegadoResumo.set(false);

    this.tesourariaService.obterResumo()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (resumo) => {
          this.resumo.set(resumo);
          this.atualizarGrafico(resumo.receitasDespesas ?? []);
          this.carregandoResumo.set(false);
        },
        error: (erro) => {
          this.resumo.set(null);
          this.atualizarGrafico([]);
          this.carregandoResumo.set(false);

          if (erro.status === 403) {
            this.acessoNegadoResumo.set(true);
          } else {
            const mensagem = 'Não foi possível carregar o resumo da tesouraria.';
            this.erroResumo.set(mensagem);
            this.toast.error(mensagem);
          }
        },
      });
  }

  private atualizarGrafico(competencias: TesourariaCompetencia[]): void {
    const meses = [
      'Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun',
      'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez',
    ];

    this.barChartData.labels = competencias.map(
      competencia => `${meses[competencia.mes - 1]}/${competencia.ano}`,
    );

    this.barChartData.datasets[0].data = competencias.map(
      competencia => competencia.entradas,
    );

    this.barChartData.datasets[1].data = competencias.map(
      competencia => competencia.saidas,
    );
  }
}
