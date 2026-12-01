export interface CargoAutorizacao {
  id: string;
  role: string;
  nome: string;
}

export interface MinhasPermissoes {
  cargo: CargoAutorizacao;
  permissoes: string[];
  permissoesPorDesignacao: string[];
  versaoAutorizacao: number;
}

export const PERMISSOES_ACESSO_TESOURARIA = ['financeiro.tesouraria.consultar', 'financeiro.lancamentos.consultar'];
