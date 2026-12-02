export interface EventoItemAdicional {
  titulo: string;
  valor: number;
}

/** Contrato de EventoDtos.cs. Datas civis e rowversion opaca, sem conversão UTC. */
export interface EventoConteudo {
  dataEvento: string;
  local: string;
  transporte: { valor: number; ehGratis: boolean };
  alimentacao: { individual: boolean; valor: number };
  seguroObrigatorio: number;
  membros: string[];
  /** Ausente em registros anteriores à #225; quando presente, representa a composição completa. */
  itensAdicionais?: EventoItemAdicional[];
}

export interface CriarEvento extends EventoConteudo {
  titulo: string;
  descricao: string | null;
  eventoReferenciaId?: string | null;
}

export interface EditarEvento extends EventoConteudo {
  titulo: string;
  descricao: string | null;
  versao: string;
  motivo?: string;
}

export interface EventoLancamento {
  id: string;
  membroId: string | null;
  valor: number;
  valorPago?: number | null;
  valorAjustado?: boolean;
  visitanteId?: string | null;
  status: 'Pendente' | 'Pago' | 'Atrasado';
}

export interface EventoParcela {
  itemId: string;
  titulo: string;
  modalidade: 'PorParticipante' | 'TotalFixo';
  elegivel: boolean;
  valorFixado: number | null;
  valor: number;
  recebido: number;
  saldo: number;
}

export interface EventoExtra {
  id: string;
  titulo: string;
  valor: number;
  recebido: number;
  saldo: number;
}

export interface EventoParticipanteComposicao {
  participanteId: string;
  tipo: 'Membro' | 'Visitante';
  membroId: string | null;
  visitanteId: string | null;
  nome: string | null;
  cobrancaId: string | null;
  status: EventoLancamento['status'] | null;
  valor: number;
  recebido: number;
  saldo: number;
  credito: number;
  parcelas: EventoParcela[];
  extras: EventoExtra[];
}

export interface EventoFichaFinanceira {
  participanteId: string;
  nome: string;
  cobrancaId: string | null;
  rateado: boolean;
  isento: boolean;
  motivoIsencao: string | null;
  status: EventoLancamento['status'] | null;
  valor: number;
  recebido: number | null;
  saldo: number | null;
  credito: number;
  parcelas: EventoParcela[];
  extras: EventoExtra[];
}

export interface EventoCusto {
  id: string;
  ordem: number;
  titulo: string;
  modalidade: 'PorParticipante' | 'TotalFixo';
  valor: number;
  custo: number;
  elegiveis: number;
  compromissado: number;
  pago: number;
}

export interface ImpactoParcela {
  participanteId: string;
  nome: string | null;
  valorAntes: number;
  valorDepois: number;
  diferenca: number;
}

export interface AjusteParticipanteInput {
  versao: string;
  motivo: string;
  itens: Array<{ itemId: string; elegivel: boolean; valorFixado: number | null }>;
  extras: Array<{ id?: string; titulo: string; valor: number }>;
}

export interface AjusteParticipanteResponse {
  confirmado: boolean;
  versao: string;
  participante: EventoParticipanteComposicao;
  impactos: ImpactoParcela[];
  indicadores: EventoIndicadores;
}

export interface EventoIndicadores {
  custo: number;
  totalCobrado: number;
  recebido: number;
  saldoAReceber: number;
  devolvido: number;
  aguardandoDevolucao: number;
  despesasCompromissadas: number;
  despesasPagas: number;
  saldoAPagar: number;
}

export interface RecebimentoDistribuicao {
  itemId: string | null;
  extraId: string | null;
  titulo: string | null;
  valor: number;
}

export interface RecebimentoEvento {
  id: string;
  data: string;
  valor: number;
  origem: string;
  ativo: boolean;
  registradoPorUsuarioId: string;
  registradoEmUtc: string;
  estornoMotivo: string | null;
  estornadoPorUsuarioId: string | null;
  estornadoEmUtc: string | null;
  itens: RecebimentoDistribuicao[];
}

export interface SituacaoItemCobranca {
  itemId: string | null;
  extraId: string | null;
  titulo: string;
  valor: number;
  recebido: number;
  saldo: number;
  situacao: 'EmAberto' | 'Parcial' | 'Quitado';
}

export interface RecebimentosEvento {
  lancamentoId: string;
  valor: number;
  recebido: number;
  saldo: number;
  credito: number;
  status: EventoLancamento['status'];
  pagamentoSemDados: boolean;
  recebimentos: RecebimentoEvento[];
  itens: SituacaoItemCobranca[];
}

export interface RegistrarRecebimentoInput {
  data: string;
  valor: number;
  itens: Array<{ itemId?: string; extraId?: string; valor: number }>;
}

export interface RegistrarRecebimentoResponse {
  criado: boolean;
  recebimentoId: string;
  situacao: RecebimentosEvento;
}

export interface EventoIsencao {
  membroId: string;
  lancamentoId: string;
  motivo: string;
  isentoPorUsuarioId: string;
  isentoEmUtc: string;
}

/** EventoDevolucaoDto: Saída separada da cobrança original, nunca editada pelo evento. */
export interface EventoDevolucao {
  id: string;
  membroId: string | null;
  lancamentoOrigemId: string;
  valor: number;
  vencimento: string;
  status: 'Pendente' | 'Pago' | 'Atrasado';
  valorDevolvido: number | null;
  dataDevolucao: string | null;
  motivo: string | null;
  justificativa: string | null;
}

export interface EstornarParticipante { motivo: string; versao: string }

export interface EventoDto extends EventoConteudo {
  // Versões anteriores da API não devolvem estes campos.
  titulo?: string;
  descricao?: string | null;
  id: string;
  eventoGrupoId: string;
  eventoReferenciaId: string | null;
  quantidadeMembros: number;
  valorPorMembro: number;
  total: number;
  totalEstimado?: number | null;
  totalPago?: number | null;
  valorAReceber?: number | null;
  totalDevolvido?: number | null;
  ativo: boolean;
  versao: string;
  lancamentos: EventoLancamento[];
  modalidadeCobranca?: 'PorMembro' | 'RateioPorItem';
  custos?: EventoCusto[];
  participantes?: EventoParticipanteComposicao[];
  indicadores?: EventoIndicadores;
  /** Ausente em APIs anteriores à #209; não significa uma lista vazia confirmada. */
  devolucoes?: EventoDevolucao[];
  isencoes?: EventoIsencao[];
}

export interface PeriodoEventos { dataInicial: string; dataFinal: string }
export interface EventosResponse extends PeriodoEventos {
  items: EventoDto[];
  dataMinimaCadastro: string;
}

/** Autoatendimento (AutoatendimentoDtos.cs). Datas civis no formato YYYY-MM-DD. */
export interface MinhaDevolucao {
  valor: number;
  vencimento: string;
  status: EventoLancamento['status'];
  valorDevolvido?: number | null;
  dataDevolucao?: string | null;
  justificativa?: string | null;
}

export interface EventoParticipante extends Pick<EventoConteudo,
  'dataEvento' | 'local' | 'transporte' | 'alimentacao' | 'seguroObrigatorio' | 'itensAdicionais'> {
  id: string;
  /** Ausentes na API anterior aos títulos de eventos. */
  titulo?: string | null;
  descricao?: string | null;
  valorPorMembro: number;
  minhaCobranca: Pick<MinhaDevolucao, 'valor' | 'vencimento' | 'status'> | null;
  minhasDevolucoes?: MinhaDevolucao[] | null;
}

export interface MeusEventosResponse { items: EventoParticipante[] }

export type EventoCalendarioItem = Pick<EventoParticipante, 'id' | 'titulo' | 'local' | 'dataEvento'> &
  Partial<Pick<EventoDto, 'eventoGrupoId' | 'quantidadeMembros'>>;
