import { Injectable, inject, signal } from '@angular/core';
import { map } from 'rxjs';
import { ApiService } from './api';
import {
  AjusteParticipanteInput, AjusteParticipanteResponse, CriarEvento, EditarEvento, EstornarParticipante,
  EventoDto, EventoParticipante, EventosResponse, MeusEventosResponse, MinhaDevolucao, PeriodoEventos,
  RecebimentosEvento, RegistrarRecebimentoInput, RegistrarRecebimentoResponse,
} from '../models/evento.model';

function dataCivilValida(valor: unknown): boolean {
  if (typeof valor !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(valor)) return false;
  const data = new Date(valor);
  return Number.isFinite(data.getTime()) && data.toISOString().slice(0, 10) === valor;
}

function resumoPessoalValido(evento: EventoParticipante | null): boolean {
  return !!evento && typeof evento.id === 'string' && typeof evento.local === 'string' &&
    dataCivilValida(evento.dataEvento) && (evento.titulo == null || typeof evento.titulo === 'string');
}

function lancamentoPessoalValido(lancamento: Pick<MinhaDevolucao, 'valor' | 'vencimento' | 'status'>): boolean {
  return !!lancamento && Number.isFinite(lancamento.valor) && dataCivilValida(lancamento.vencimento) &&
    ['Pendente', 'Pago', 'Atrasado'].includes(lancamento.status);
}

function devolucaoValida(devolucao: MinhaDevolucao): boolean {
  return lancamentoPessoalValido(devolucao) &&
    (devolucao.valorDevolvido == null || Number.isFinite(devolucao.valorDevolvido)) &&
    (devolucao.dataDevolucao == null || dataCivilValida(devolucao.dataDevolucao)) &&
    (devolucao.justificativa == null || typeof devolucao.justificativa === 'string');
}

function itensAdicionaisValidos(itens: unknown): boolean {
  return itens == null || (Array.isArray(itens) &&
    itens.every(item => item != null &&
      typeof item === 'object' &&
      typeof (item as { titulo?: unknown }).titulo === 'string' &&
      (item as { titulo: string }).titulo.trim().length > 0 &&
      typeof (item as { valor?: unknown }).valor === 'number' &&
      Number.isFinite((item as { valor: number }).valor) &&
      (item as { valor: number }).valor > 0 &&
      Number.isSafeInteger(Math.round((item as { valor: number }).valor * 100))));
}

function ajusteParticipanteValido(resposta: AjusteParticipanteResponse): boolean {
  return !!resposta && typeof resposta.confirmado === 'boolean' &&
    typeof resposta.versao === 'string' && !!resposta.participante &&
    typeof resposta.participante.participanteId === 'string' &&
    Number.isFinite(resposta.participante.valor) &&
    Number.isFinite(resposta.participante.recebido) &&
    Number.isFinite(resposta.participante.saldo) &&
    Number.isFinite(resposta.participante.credito) &&
    Array.isArray(resposta.participante.parcelas) && resposta.participante.parcelas.every(item =>
      typeof item.itemId === 'string' && typeof item.titulo === 'string' &&
      Number.isFinite(item.valor) && Number.isFinite(item.recebido) && Number.isFinite(item.saldo)) &&
    Array.isArray(resposta.participante.extras) && resposta.participante.extras.every(item =>
      typeof item.id === 'string' && typeof item.titulo === 'string' &&
      Number.isFinite(item.valor) && Number.isFinite(item.recebido) && Number.isFinite(item.saldo)) &&
    Array.isArray(resposta.impactos) && resposta.impactos.every(item =>
      typeof item.participanteId === 'string' && Number.isFinite(item.valorAntes) &&
      Number.isFinite(item.valorDepois) && Number.isFinite(item.diferenca)) &&
    !!resposta.indicadores && Number.isFinite(resposta.indicadores.totalCobrado);
}

function recebimentosValidos(resposta: RecebimentosEvento): boolean {
  return !!resposta && typeof resposta.lancamentoId === 'string' &&
    Number.isFinite(resposta.valor) && Number.isFinite(resposta.recebido) &&
    Number.isFinite(resposta.saldo) && Number.isFinite(resposta.credito) &&
    ['Pendente', 'Pago', 'Atrasado'].includes(resposta.status) &&
    typeof resposta.pagamentoSemDados === 'boolean' &&
    Array.isArray(resposta.recebimentos) && resposta.recebimentos.every(item =>
      typeof item.id === 'string' && dataCivilValida(item.data) && Number.isFinite(item.valor) &&
      typeof item.ativo === 'boolean' && Array.isArray(item.itens) && item.itens.every(distribuicao =>
        Number.isFinite(distribuicao.valor))) &&
    Array.isArray(resposta.itens) && resposta.itens.every(item =>
      typeof item.titulo === 'string' && Number.isFinite(item.valor) &&
      Number.isFinite(item.recebido) && Number.isFinite(item.saldo) &&
      ['EmAberto', 'Parcial', 'Quitado'].includes(item.situacao));
}

@Injectable({ providedIn: 'root' })
export class EventosService {
  private readonly api = inject(ApiService);
  // Mantido apenas em memória para reabrir o formulário após uma resposta incerta.
  readonly cadastroPendente = signal<{ conteudo: CriarEvento; chave: string } | null>(null);

  listar(periodo: PeriodoEventos) {
    return this.api.get<EventosResponse>('/Eventos', { params: { ...periodo } }).pipe(map(resposta => {
      if (!resposta || !Array.isArray(resposta.items) ||
          !resposta.items.every(evento => itensAdicionaisValidos(evento?.itensAdicionais))) {
        throw new Error('Resposta inválida ao consultar eventos.');
      }
      return resposta;
    }));
  }
  listarMeusEventos() {
    return this.api.get<MeusEventosResponse>('/Me/Eventos').pipe(map(resposta => {
      if (!Array.isArray(resposta?.items) || !resposta.items.every(resumoPessoalValido)) {
        throw new Error('Resposta inválida ao consultar meus eventos.');
      }
      return resposta;
    }));
  }
  obterMeuEvento(id: string) {
    return this.api.get<EventoParticipante>(`/Me/Eventos/${encodeURIComponent(id)}`).pipe(map(evento => {
      if (!resumoPessoalValido(evento) || evento.id !== id || !Number.isFinite(evento.valorPorMembro) ||
          (evento.itensAdicionais !== undefined && (!Array.isArray(evento.itensAdicionais) ||
            !evento.itensAdicionais.every(item => item && typeof item.titulo === 'string' && Number.isFinite(item.valor)))) ||
          (evento.descricao != null && typeof evento.descricao !== 'string') ||
          (evento.minhaCobranca !== null && !lancamentoPessoalValido(evento.minhaCobranca)) ||
          (evento.minhasDevolucoes != null &&
            (!Array.isArray(evento.minhasDevolucoes) || !evento.minhasDevolucoes.every(devolucaoValida)))) {
        throw new Error('Resposta inválida ao consultar a situação financeira.');
      }
      return evento;
    }));
  }
  obter(id: string) {
    // De volta à tela de Eventos, o detalhe consulta o cadastro novamente após mudanças na Tesouraria.
    return this.api.get<EventoDto>(`/Eventos/${encodeURIComponent(id)}`).pipe(map(evento => {
      if (!evento || !itensAdicionaisValidos(evento.itensAdicionais)) {
        throw new Error('Resposta inválida ao consultar o evento.');
      }
      return evento;
    }));
  }
  criar(conteudo: CriarEvento, chave: string) {
    return this.api.post<EventoDto>('/Eventos', conteudo, { headers: { 'Idempotency-Key': chave } }).pipe(map(evento => {
      if (!evento || !itensAdicionaisValidos(evento.itensAdicionais)) {
        throw new Error('Resposta inválida ao cadastrar o evento.');
      }
      return evento;
    }));
  }
  editar(id: string, conteudo: EditarEvento) {
    return this.api.put<EventoDto>(`/Eventos/${encodeURIComponent(id)}`, conteudo).pipe(map(evento => {
      if (!evento || !itensAdicionaisValidos(evento.itensAdicionais)) {
        throw new Error('Resposta inválida ao atualizar o evento.');
      }
      return evento;
    }));
  }
  estornarParticipante(id: string, membroId: string, conteudo: EstornarParticipante) {
    return this.api.post<EventoDto>(`/Eventos/${encodeURIComponent(id)}/Participantes/${encodeURIComponent(membroId)}/Estorno`, conteudo);
  }
  obterRecebimentos(lancamentoId: string) {
    return this.api.get<RecebimentosEvento>(`/Lancamentos/${encodeURIComponent(lancamentoId)}/Recebimentos`).pipe(map(resposta => {
      if (!recebimentosValidos(resposta) || resposta.lancamentoId !== lancamentoId) {
        throw new Error('Resposta inválida ao consultar os recebimentos.');
      }
      return resposta;
    }));
  }
  registrarRecebimento(lancamentoId: string, conteudo: RegistrarRecebimentoInput, chave: string) {
    return this.api.post<RegistrarRecebimentoResponse>(
      `/Lancamentos/${encodeURIComponent(lancamentoId)}/Recebimentos`,
      conteudo,
      { headers: { 'Idempotency-Key': chave } },
    ).pipe(map(resposta => {
      if (!resposta || typeof resposta.criado !== 'boolean' || typeof resposta.recebimentoId !== 'string' ||
          !recebimentosValidos(resposta.situacao) || resposta.situacao.lancamentoId !== lancamentoId) {
        throw new Error('Resposta inválida ao registrar o recebimento.');
      }
      return resposta;
    }));
  }
  preverAjusteParticipante(eventoId: string, participanteId: string, conteudo: AjusteParticipanteInput) {
    return this.api.post<AjusteParticipanteResponse>(
      `/Eventos/${encodeURIComponent(eventoId)}/Participantes/${encodeURIComponent(participanteId)}/Ajuste/Previa`,
      conteudo,
    ).pipe(map(resposta => {
      if (!ajusteParticipanteValido(resposta) || resposta.confirmado) {
        throw new Error('Resposta inválida ao pré-visualizar o ajuste.');
      }
      return resposta;
    }));
  }
  ajustarParticipante(eventoId: string, participanteId: string, conteudo: AjusteParticipanteInput) {
    return this.api.put<AjusteParticipanteResponse>(
      `/Eventos/${encodeURIComponent(eventoId)}/Participantes/${encodeURIComponent(participanteId)}/Ajuste`,
      conteudo,
    ).pipe(map(resposta => {
      if (!ajusteParticipanteValido(resposta) || !resposta.confirmado) {
        throw new Error('Resposta inválida ao confirmar o ajuste.');
      }
      return resposta;
    }));
  }
  devolverCredito(eventoId: string, participanteId: string, versao: string, motivo: string) {
    return this.api.post<EventoDto>(
      `/Eventos/${encodeURIComponent(eventoId)}/Participantes/${encodeURIComponent(participanteId)}/Credito/Devolucao`,
      { versao, motivo },
    );
  }
  excluir(id: string, versao: string, motivo: string) {
    return this.api.delete<void>(`/Eventos/${encodeURIComponent(id)}`, { body: { versao, motivo } });
  }
}
