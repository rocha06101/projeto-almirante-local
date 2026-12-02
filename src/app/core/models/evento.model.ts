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
  membroId: string;
  valor: number;
  valorPago?: number | null;
  valorAjustado?: boolean;
  status: 'Pendente' | 'Pago' | 'Atrasado';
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
  membroId: string;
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
