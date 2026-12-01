import { CurrencyPipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, ElementRef, Injector, Input, OnInit, afterNextRender, computed, inject, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { Subject, catchError, distinctUntilChanged, finalize, of, switchMap } from 'rxjs';
import { CriarEvento, EditarEvento, EventoDto, EventoItemAdicional } from '../../../core/models/evento.model';
import { MembroResumo } from '../../../core/models/user.model';
import { EventosService } from '../../../core/services/eventos';
import { PermissoesService } from '../../../core/services/permissoes';
import { ToastService } from '../../../core/services/toast.service';
import { User } from '../../../core/services/user';
import { temPagamentos, erroEvento, motivoValido, nomeEvento, podeRemoverMembro, respostaIncerta } from '../eventos.utils';

import { cabeEmWindows1252 } from '../../../shared/validators/texto-varchar';

type CampoAdicional = keyof EventoItemAdicional;
type LinhaAdicional = Omit<EventoItemAdicional, 'valor'> & { id: number; valor: number | null };
type GrupoParticipantes = 'desbravadores' | 'diretoria' | 'todos';
type ModeloEvento = Omit<CriarEvento, 'transporte' | 'alimentacao' | 'seguroObrigatorio' | 'itensAdicionais'> & {
  transporte: { ehGratis: boolean; valor: number | null };
  alimentacao: { individual: boolean; valor: number | null };
  seguroObrigatorio: number | null;
  itensAdicionais: LinhaAdicional[];
};
const ROLE_DESBRAVADOR = 'DS';
// Caracteres graváveis nas colunas varchar do backend, incluindo as extensões do Windows-1252.
const TEXTO_EVENTO = /^[\r\n\x20-\x7E\xA0-\xFF€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]*$/u;

@Component({
  selector: 'app-evento-formulario', imports: [FormsModule, CurrencyPipe],
  templateUrl: './evento-formulario.html', styleUrl: './evento-formulario.scss',
})
export class EventoFormulario implements OnInit {
  @Input() evento: EventoDto | null = null;
  @Input() data = '';
  @Input() dataMinima = '';
  @Input() grupoCompartilhado = false;
  readonly salvo = output<EventoDto>();
  readonly cancelar = output<void>();
  readonly recarregar = output<void>();
  readonly falhaEdicao = output<'incerta' | 'conflito'>();
  readonly ocupacao = output<boolean>();
  readonly api = inject(EventosService);
  readonly acesso = inject(PermissoesService);
  private readonly usuarios = inject(User);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly elemento = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly errosAdicionais = signal<Record<string, string>>({});
  private proximaLinha = 0;
  readonly limiteAdicionais = 20;
  private readonly datas = new Subject<string>();
  readonly membros = signal<MembroResumo[]>([]);
  readonly grupos = [
    { id: 'desbravadores', nome: 'Desbravadores' },
    { id: 'diretoria', nome: 'Diretoria' },
    { id: 'todos', nome: 'Todos' },
  ] as const;
  readonly idsPorGrupo = computed(() => {
    const desbravadores: string[] = [];
    const diretoria: string[] = [];
    for (const membro of this.membros()) {
      const role = membro.role?.trim().toUpperCase();
      if (!role) continue;
      (role === ROLE_DESBRAVADOR ? desbravadores : diretoria).push(membro.id);
    }
    return { desbravadores, diretoria, todos: [...desbravadores, ...diretoria] };
  });
  readonly carregandoMembros = signal(false);
  readonly erroMembros = signal('');
  readonly feedbackSelecao = signal('');
  readonly referencias = signal<EventoDto[]>([]);
  readonly carregandoReferencias = signal(false);
  readonly erroReferencias = signal('');
  readonly erro = signal('');
  readonly salvando = signal(false);
  readonly conflito = signal(false);
  readonly incerto = signal(false);
  readonly eventoExistenteId = signal('');
  readonly rejeitado = signal(false);
  readonly nomeEvento = nomeEvento;
  readonly tituloMaximo = 150;
  readonly descricaoMaxima = 2000;
  modelo: ModeloEvento = {
    titulo: '', descricao: null, dataEvento: '', local: '', membros: [],
    transporte: { ehGratis: true, valor: null }, alimentacao: { individual: true, valor: null },
    seguroObrigatorio: null, eventoReferenciaId: null, itensAdicionais: [],
  };
  seguroAtivo = false;
  motivo = '';
  busca = '';
  confirmando = false;
  confirmado = false;
  private estadoInicial = '';
  private estadoRevisado = '';

  ngOnInit(): void {
    const e = this.evento;
    const pendente = !e && this.api.cadastroPendente();
    this.proximaLinha = 0;
    const itensAdicionais = ((pendente ? pendente.conteudo.itensAdicionais : e?.itensAdicionais) ?? [])
      .map(item => ({ titulo: item.titulo, valor: item.valor, id: this.proximaLinha++ }));
    this.modelo = pendente ? { ...structuredClone(pendente.conteudo), itensAdicionais } : e ? {
      titulo: e.titulo ?? '', descricao: e.descricao ?? null,
      dataEvento: e.dataEvento, local: e.local, membros: [...new Set(e.membros)],
      transporte: { ...e.transporte }, alimentacao: { ...e.alimentacao }, seguroObrigatorio: e.seguroObrigatorio, itensAdicionais,
    } : { ...this.modelo, dataEvento: this.data };
    this.seguroAtivo = (this.modelo.seguroObrigatorio ?? 0) > 0;
    this.estadoInicial = this.estadoEditavel();
    if (pendente) this.estadoRevisado = this.estadoEditavel();
    if (pendente) { this.confirmando = true; this.erro.set('Um cadastro aguarda confirmação. Reenvie a mesma operação para consultar o resultado com segurança.'); }
    this.carregarMembros();
    this.datas.pipe(distinctUntilChanged(), switchMap(data => {
      this.referencias.set([]); this.erroReferencias.set(''); this.carregandoReferencias.set(true);
      return this.api.listar({ dataInicial: data, dataFinal: data }).pipe(
        catchError(e => { this.erroReferencias.set(erroEvento(e)); return of(null); }),
        finalize(() => this.carregandoReferencias.set(false)),
      );
    }), takeUntilDestroyed(this.destroyRef)).subscribe(r => {
      if (r) { this.referencias.set(r.items); this.dataMinima = r.dataMinimaCadastro; }
    });
    if (!e && !pendente && this.modelo.dataEvento) this.datas.next(this.modelo.dataEvento);
  }
  podeAlterarAdicionais(): boolean {
    return this.podeSalvar() && !this.confirmando && !this.salvando() && !this.incerto() && !this.conflito();
  }
  adicionarCobranca(): void {
    if (!this.podeAlterarAdicionais() || this.modelo.itensAdicionais.length >= this.limiteAdicionais) return;
    const id = this.proximaLinha++;
    this.modelo.itensAdicionais.push({ id, titulo: '', valor: null });
    this.focarCobranca(id);
  }
  removerCobranca(id: number): void {
    if (!this.podeAlterarAdicionais()) return;
    const itens = this.modelo.itensAdicionais;
    const indice = itens.findIndex(item => item.id === id);
    if (indice < 0) return;
    itens.splice(indice, 1);
    this.focarCobranca((itens[indice] ?? itens[indice - 1])?.id);
  }
  private focarCobranca(id?: number): void {
    afterNextRender(() => {
      const seletor = id === undefined ? '[data-adicionar-cobranca]' : `[data-titulo-adicional="${id}"]`;
      this.elemento.nativeElement.querySelector<HTMLElement>(seletor)?.focus();
    }, { injector: this.injector });
  }
  private tituloAdicional(titulo: string): string {
    // Char.IsWhiteSpace do .NET também inclui NEL e exclui BOM.
    return titulo.replace(/[\p{Z}\x09-\x0D\x85]+/gu, ' ').replace(/^ | $/g, '');
  }
  private validarAdicional(item: LinhaAdicional, campo: CampoAdicional): string {
    if (campo === 'titulo') {
      const titulo = this.tituloAdicional(item.titulo);
      if (!titulo || titulo.length > 100) return 'Informe um título de 1 a 100 caracteres.';
      if (!cabeEmWindows1252(titulo)) return 'Use caracteres latinos e símbolos compatíveis, sem emojis.';
      return '';
    }
    const valor = item.valor;
    if (valor == null) return 'Informe o valor por participante.';
    if (valor <= 0 || !Number.isSafeInteger(Math.round(valor * 100)) || !/^\d+(\.\d{1,2})?$/.test(String(valor))) {
      return 'Informe um valor positivo, com até duas casas decimais e dentro do limite monetário.';
    }
    return '';
  }
  erroAdicional(item: LinhaAdicional, campo: CampoAdicional): string {
    return this.errosAdicionais()[`${item.id}.${campo}`] || this.validarAdicional(item, campo);
  }
  alterarAdicional<C extends CampoAdicional>(item: LinhaAdicional, campo: C, valor: LinhaAdicional[C]): void {
    item[campo] = valor;
    const chave = `${item.id}.${campo}`;
    if (this.errosAdicionais()[chave]) this.errosAdicionais.update(erros => ({ ...erros, [chave]: '' }));
  }
  private mapearErrosAdicionais(problema: { errors?: Record<string, unknown> } | null, ids: number[]): void {
    const erros: Record<string, string> = {};
    for (const [chave, mensagens] of Object.entries(problema?.errors ?? {})) {
      const campo = /^(?:\$\.)?itensadicionais\[(\d+)\]\.(titulo|valor)$/i.exec(chave);
      if (!campo) continue;
      const id = ids[Number(campo[1])];
      const mensagem = [mensagens].flat().filter(v => typeof v === 'string').join(' ');
      if (id !== undefined && mensagem) erros[`${id}.${campo[2].toLowerCase()}`] = mensagem;
    }
    this.errosAdicionais.set(erros);
  }
  revisaoAdicionais() {
    const atuais = this.modelo.itensAdicionais;
    const anteriores = this.evento?.itensAdicionais ?? [];
    return atuais.map(item => {
      const antes = anteriores.at(item.id);
      const titulo = this.tituloAdicional(item.titulo);
      const acao = !antes ? 'Inclusão' : antes.titulo !== titulo
        ? (antes.valor === item.valor ? 'Renomeação' : 'Renomeação e alteração de valor')
        : antes.valor !== item.valor ? 'Alteração de valor' : '';
      return { id: item.id, acao, titulo, anterior: antes?.titulo, antes: antes?.valor, depois: item.valor };
    }).concat(anteriores.flatMap((item, id) => atuais.some(linha => linha.id === id) ? [] : [{
      id, acao: 'Remoção', titulo: item.titulo, anterior: undefined, antes: item.valor, depois: null,
    }]));
  }
  private estadoEditavel(): string {
    return JSON.stringify({ ...this.modelo, descricao: this.modelo.descricao || null,
      eventoId: this.evento?.id, versao: this.evento?.versao, membros: [...this.modelo.membros].sort(), seguroAtivo: this.seguroAtivo, motivo: this.motivo });
  }
  temAlteracoes(): boolean { return this.estadoEditavel() !== this.estadoInicial; }
  carregarMembros(): void {
    if (!this.acesso.tem('membros.consultar')) {
      this.erroMembros.set('A consulta de participantes exige a permissão membros.consultar. Participantes atuais serão preservados.'); return;
    }
    this.carregandoMembros.set(true); this.erroMembros.set('');
    this.usuarios.listarMembros().pipe(takeUntilDestroyed(this.destroyRef), finalize(() => this.carregandoMembros.set(false)))
      .subscribe({
        next: membros => this.membros.set([...new Map(membros.map(m => [m.id, m])).values()]),
        error: e => this.erroMembros.set(erroEvento(e)),
      });
  }
  mudarData(): void { this.modelo.eventoReferenciaId = null; if (!this.evento && this.modelo.dataEvento) this.datas.next(this.modelo.dataEvento); }
  referenciasCompativeis(): EventoDto[] {
    const normalizar = (local: string) => local.trim().replace(/\s+/g, ' ').toLocaleLowerCase('pt-BR');
    return this.referencias().filter(e => normalizar(e.local) === normalizar(this.modelo.local));
  }
  membrosVisiveis(): MembroResumo[] {
    const conhecidos = this.membros();
    const ids = new Set([...(this.evento?.membros ?? []), ...this.modelo.membros]);
    for (const membro of conhecidos) ids.delete(membro.id);
    const ausentes = [...ids].map(id => ({ id, nome: `Participante ${id}`, cargo: '', role: '' }));
    const busca = this.busca.trim().toLocaleLowerCase('pt-BR');
    return [...conhecidos, ...ausentes].filter(m => m.nome.toLocaleLowerCase('pt-BR').includes(busca));
  }
  estadoGrupo(grupo: GrupoParticipantes): 'vazio' | 'parcial' | 'completo' {
    const ids = this.idsPorGrupo()[grupo];
    const selecionados = new Set(this.modelo.membros);
    const quantidade = ids.filter(id => selecionados.has(id)).length;
    if (quantidade === 0) return 'vazio';
    return quantidade === ids.length ? 'completo' : 'parcial';
  }
  grupoMarcado(grupo: GrupoParticipantes, estado = this.estadoGrupo(grupo)): boolean {
    if (estado !== 'parcial') return estado === 'completo';
    const selecionados = new Set(this.modelo.membros);
    // Um grupo misto que não pode receber mais participantes ainda pode ser desmarcado.
    return !this.idsPorGrupo()[grupo].some(id => !selecionados.has(id) && this.podeAlterarMembro(id, true));
  }
  mudarSelecaoGrupo(grupo: GrupoParticipantes, caixa: HTMLInputElement): void {
    this.selecionarGrupo(grupo, caixa.checked);
    const estado = this.estadoGrupo(grupo);
    caixa.checked = this.grupoMarcado(grupo, estado);
    caixa.indeterminate = estado === 'parcial';
  }
  selecionarGrupo(grupo: GrupoParticipantes, marcado: boolean): void {
    if (!this.podeSelecionarMembros()) return;
    const selecionados = new Set(this.modelo.membros);
    let bloqueados = 0;
    for (const id of this.idsPorGrupo()[grupo]) {
      if (selecionados.has(id) !== marcado && !this.podeAlterarMembro(id, marcado)) {
        bloqueados++;
        continue;
      }
      if (marcado) {
        selecionados.add(id);
      } else {
        selecionados.delete(id);
      }
    }
    this.modelo.membros = [...selecionados];
    this.feedbackSelecao.set(this.mensagemSelecao(bloqueados, marcado));
  }
  private mensagemSelecao(bloqueados: number, marcado: boolean): string {
    if (!bloqueados) return '';
    const pessoas = bloqueados === 1 ? '1 participante' : `${bloqueados} participantes`;
    const verbo = bloqueados === 1 ? 'não foi' : 'não foram';
    if (marcado) return `${pessoas} ${verbo} incluído${bloqueados === 1 ? '' : 's'} porque o evento já tem pagamentos registrados.`;
    return `${pessoas} ${verbo} removido${bloqueados === 1 ? '' : 's'} porque há pagamentos que exigem estorno concluído.`;
  }
  mudarSelecaoMembro(id: string, caixa: HTMLInputElement): void {
    this.selecionarMembro(id, caixa.checked);
    caixa.checked = this.modelo.membros.includes(id);
  }
  selecionarMembro(id: string, marcado: boolean): void {
    if (!this.podeSelecionarMembros()) return;
    if (!this.podeAlterarMembro(id, marcado)) {
      this.feedbackSelecao.set(this.mensagemSelecao(1, marcado));
      return;
    }
    this.feedbackSelecao.set('');
    this.modelo.membros = marcado ? [...new Set([...this.modelo.membros, id])] : this.modelo.membros.filter(m => m !== id);
  }
  podeSelecionarMembros(): boolean {
    return !this.salvando() && !this.confirmando && !this.incerto() && !this.conflito() &&
      this.podeSalvar() && this.acesso.tem('membros.consultar') &&
      !this.carregandoMembros() && !this.erroMembros();
  }
  temPagamentos(): boolean { return temPagamentos(this.evento); }
  podeAlterarMembro(id: string, marcado: boolean): boolean {
    return !this.motivoBloqueioMembro(id, marcado);
  }
  motivoBloqueioMembro(id: string, marcado: boolean): string {
    if (!this.evento) return '';
    if (marcado && this.temPagamentos() && !this.evento.membros.includes(id))
      return 'Inclusão bloqueada porque o evento já tem pagamentos registrados.';
    if (!marcado && !podeRemoverMembro(this.evento, id))
      return 'A remoção antes do evento exige que a tesouraria conclua o estorno.';
    return '';
  }
  exigeMotivo(): boolean { return this.removeMembros() || this.cancelaCobrancas() || this.reducaoComPagamento(); }
  reducaoComPagamento(): boolean {
    return this.temPagamentos() && Math.round(this.porMembro() * 100) < Math.round(this.evento!.valorPorMembro * 100);
  }
  componentes(): { nome: string; antes: number; depois: number }[] {
    const e = this.evento;
    const [transporte, alimentacao, seguro] = this.valoresCustos();
    return [
      { nome: 'Transporte', antes: e?.transporte.ehGratis ? 0 : e?.transporte.valor ?? 0, depois: transporte ?? 0 },
      { nome: 'Alimentação', antes: e?.alimentacao.individual ? 0 : e?.alimentacao.valor ?? 0, depois: alimentacao ?? 0 },
      { nome: 'Seguro', antes: e?.seguroObrigatorio ?? 0, depois: seguro ?? 0 },
    ];
  }
  private erroRegrasEdicao(): string {
    const e = this.evento;
    if (!e) return '';
    if (this.grupoCompartilhado && (this.modelo.dataEvento !== e.dataEvento || this.modelo.local.trim() !== e.local))
      return 'Data e local são compartilhados com outros grupos e não podem ser alterados.';
    if (!this.temPagamentos()) return '';
    if (this.modelo.dataEvento !== e.dataEvento || this.modelo.membros.some(id => !e.membros.includes(id)))
      return 'Com pagamento registrado, não é possível alterar a data nem adicionar participantes.';
    // A API compara o multiconjunto de valores, independentemente dos títulos e da ordem.
    const valoresAnteriores = (e.itensAdicionais ?? []).map(item => item.valor).sort((a, b) => a - b);
    const valoresAtuais = this.modelo.itensAdicionais.map(item => item.valor ?? 0).sort((a, b) => a - b);
    const adicionaisMudaram = valoresAnteriores.length !== valoresAtuais.length ||
      valoresAnteriores.some((valor, i) => valor !== valoresAtuais[i]);
    const custoMudou = adicionaisMudaram || Math.round(this.porMembro() * 100) !== Math.round(e.valorPorMembro * 100) || this.componentes().some(c => Math.round(c.antes * 100) !== Math.round(c.depois * 100)) ||
      this.modelo.transporte.ehGratis !== e.transporte.ehGratis || this.modelo.alimentacao.individual !== e.alimentacao.individual;
    if (custoMudou && !this.reducaoComPagamento())
      return 'Com pagamento registrado, o custo por participante precisa diminuir. Aumento ou troca de componentes mantendo o mesmo total não são permitidos.';
    if (e.membros.some(id => !this.modelo.membros.includes(id) && !podeRemoverMembro(e, id)))
      return 'Antes da data do evento, o participante pago só pode ser removido após o estorno concluído. Solicite o estorno nos detalhes e aguarde a baixa pela tesouraria.';
    return '';
  }
  removeMembros(): boolean { return !!this.evento?.membros.some(id => !this.modelo.membros.includes(id)); }
  cancelaCobrancas(): boolean {
    return !!this.evento?.lancamentos.some(l => l.status !== 'Pago') && this.evento.valorPorMembro > 0 && this.porMembro() === 0;
  }
  private valoresCustos(): [number | null, number | null, number | null] {
    const { transporte, alimentacao, seguroObrigatorio } = this.modelo;
    return [
      transporte.ehGratis ? 0 : transporte.valor,
      alimentacao.individual ? 0 : alimentacao.valor,
      this.seguroAtivo ? seguroObrigatorio : 0,
    ];
  }
  porMembro(): number {
    const adicionais = this.modelo.itensAdicionais
      .filter(item => !this.validarAdicional(item, 'titulo') && !this.validarAdicional(item, 'valor'))
      .map(item => item.valor);
    return [...this.valoresCustos(), ...adicionais]
      .reduce<number>((centavos, valor) => centavos + Math.round((valor ?? 0) * 100), 0) / 100;
  }
  total(): number { return Math.round(this.porMembro() * 100) * this.modelo.membros.length / 100; }
  podeSalvar(): boolean { return this.acesso.tem(this.evento ? 'eventos.editar' : 'eventos.criar'); }
  private normalizarTextos() {
    return {
      titulo: this.modelo.titulo.trim().replace(/\s+/g, ' '),
      descricao: this.modelo.descricao?.replace(/\r\n?/g, '\n').trim() || null,
    };
  }
  revisar(): void {
    if (!this.podeSalvar() || this.salvando() || this.incerto() || this.conflito()) return;
    this.confirmando = false; this.confirmado = false; this.estadoRevisado = '';
    this.erro.set('');
    const { titulo, descricao } = this.normalizarTextos();
    if (!titulo || titulo.length > this.tituloMaximo) {
      this.erro.set(`Informe um título de até ${this.tituloMaximo} caracteres.`); return;
    }
    if (descricao && descricao.length > this.descricaoMaxima) {
      this.erro.set(`A descrição deve ter até ${this.descricaoMaxima} caracteres.`); return;
    }
    if (!TEXTO_EVENTO.test(titulo) || (descricao && !TEXTO_EVENTO.test(descricao))) {
      this.erro.set('Título e descrição contêm caracteres não suportados. Use letras do alfabeto latino, com ou sem acentos, e evite emojis.'); return;
    }
    if (!this.modelo.local.trim() || !this.modelo.dataEvento || !this.modelo.membros.length) {
      this.erro.set('Informe data, local e pelo menos um participante.'); return;
    }
    if (this.modelo.membros.length > 1000) {
      this.erro.set('Selecione até 1000 participantes.'); return;
    }
    if (!this.evento && (!this.dataMinima || this.modelo.dataEvento < this.dataMinima)) {
      this.erro.set('Selecione uma data a partir da data mínima de cadastro informada pelo servidor.'); return;
    }
    if (this.modelo.itensAdicionais.length > this.limiteAdicionais ||
        this.modelo.itensAdicionais.some(item => this.erroAdicional(item, 'titulo') || this.erroAdicional(item, 'valor'))) {
      this.erro.set('Confira os títulos e valores das cobranças adicionais.'); return;
    }
    if (this.exigeMotivo() && !motivoValido(this.motivo)) {
      this.erro.set('Informe o motivo com 1 a 255 caracteres, sem emojis, tabulações ou quebras de linha.'); return;
    }
    const valores = this.valoresCustos();
    if (valores.some(v => v == null || !Number.isFinite(v) || v < 0 || Math.abs(v * 100 - Math.round(v * 100)) > 0.00001) || !Number.isSafeInteger(Math.round(this.total() * 100))) {
      this.erro.set('Informe custos válidos, positivos ou zero, com até duas casas decimais.'); return;
    }
    const regra = this.erroRegrasEdicao();
    if (regra) { this.erro.set(regra); return; }
    this.estadoRevisado = this.estadoEditavel();
    this.confirmando = true; this.confirmado = false;
  }
  salvar(): void {
    if (!this.confirmando || !this.confirmado || this.salvando() || this.conflito() || this.incerto() || this.eventoExistenteId() || !this.podeSalvar()) return;
    if (this.estadoRevisado !== this.estadoEditavel() || this.erroRegrasEdicao()) {
      this.confirmando = false; this.confirmado = false;
      this.erro.set('Os dados mudaram após a revisão. Revise novamente antes de confirmar.'); return;
    }
    this.erro.set(''); this.salvando.set(true); this.ocupacao.emit(true);
    const { eventoReferenciaId, itensAdicionais, ...base } = this.modelo;
    const idsAdicionais = itensAdicionais.map(item => item.id);
    const [transporte, alimentacao, seguro] = this.valoresCustos();
    const conteudo = { ...structuredClone(base), ...this.normalizarTextos(), local: base.local.trim(), membros: [...new Set(base.membros)].sort(),
      itensAdicionais: itensAdicionais.map(({ titulo, valor }) => ({ titulo: this.tituloAdicional(titulo), valor: valor! })),
      seguroObrigatorio: seguro ?? 0,
      transporte: { ...base.transporte, valor: transporte ?? 0 },
      alimentacao: { ...base.alimentacao, valor: alimentacao ?? 0 } };
    let requisicao;
    if (this.evento) {
      const informarMotivo = this.exigeMotivo();
      const payload: EditarEvento = { ...conteudo, versao: this.evento.versao, ...(informarMotivo ? { motivo: this.motivo.trim() } : {}) };
      requisicao = this.api.editar(this.evento.id, payload);
    } else {
      if (!this.api.cadastroPendente()) this.api.cadastroPendente.set({ conteudo: { ...conteudo, eventoReferenciaId: eventoReferenciaId || null }, chave: crypto.randomUUID() });
      const pendente = this.api.cadastroPendente()!;
      requisicao = this.api.criar(pendente.conteudo, pendente.chave);
    }
    requisicao.pipe(takeUntilDestroyed(this.destroyRef), finalize(() => { this.salvando.set(false); this.ocupacao.emit(false); }))
      .subscribe({ next: e => {
        if (!this.evento) this.api.cadastroPendente.set(null);
        if (e.titulo?.trim()) {
          this.toast.success(this.evento ? 'Evento atualizado.' : 'Evento cadastrado.');
        } else {
          this.toast.warning('Evento salvo, mas a API não confirmou o título. Verifique a versão do backend.');
        }
        this.salvo.emit(e);
      }, error: (e: unknown) => {
        const status = e instanceof HttpErrorResponse ? e.status : 0;
        const problema = e instanceof HttpErrorResponse ? e.error : null;
        this.incerto.set(!!this.evento && respostaIncerta(e));
        const mensagem = erroEvento(e); this.erro.set(mensagem); this.toast.error(mensagem);
        this.conflito.set(!!this.evento && status === 409);
        if (status === 400 || status === 409) this.mapearErrosAdicionais(problema, idsAdicionais);
        if (this.evento && (status === 400 || (status === 409 && Object.keys(this.errosAdicionais()).length))) {
          this.confirmando = false;
          this.confirmado = false;
        }
        if (this.incerto()) this.falhaEdicao.emit('incerta');
        if (this.conflito()) this.falhaEdicao.emit('conflito');
        if (!this.evento && status === 409) {
          if (problema?.codigo === 'EVENTO_IDEMPOTENCIA_SEM_RESPOSTA_ORIGINAL' && typeof problema?.eventoId === 'string') {
            this.eventoExistenteId.set(problema.eventoId);
          } else {
            this.rejeitado.set(true);
          }
        }
        // Rejeições explícitas permitem corrigir o formulário; rede/5xx/409 preservam a operação.
        if (!this.evento && [400, 401, 403, 404].includes(status)) { this.api.cadastroPendente.set(null); this.confirmando = false; this.confirmado = false; }
      } });
  }
  corrigirRejeitado(): void {
    if (!this.rejeitado() || this.salvando()) return;
    this.api.cadastroPendente.set(null); this.rejeitado.set(false); this.confirmando = false; this.confirmado = false;
  }
  consultarExistente(): void {
    if (!this.eventoExistenteId() || this.salvando()) return;
    this.salvando.set(true); this.ocupacao.emit(true);
    this.api.obter(this.eventoExistenteId()).pipe(takeUntilDestroyed(this.destroyRef), finalize(() => { this.salvando.set(false); this.ocupacao.emit(false); }))
      .subscribe({ next: e => { this.api.cadastroPendente.set(null); this.salvo.emit(e); }, error: e => this.erro.set(erroEvento(e)) });
  }
}
