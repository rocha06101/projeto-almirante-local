
export interface TesourariaCompetencia {
  ano: number;
  mes: number;
  entradas: number;
  saidas: number;
}

export interface TesourariaResumoResponse {
  saldoEmCaixa: number;
  receitaMes: number;
  despesasMes: number;
  mensalidadesPendentes: number;
  receitasDespesas: TesourariaCompetencia[];
}
