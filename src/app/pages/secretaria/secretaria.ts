import { HttpErrorResponse } from '@angular/common/http';
import { CdkMenuModule } from '@angular/cdk/menu';
import { Component, ElementRef, Injector, OnInit, afterNextRender, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { EMPTY, Observable, Subscription, finalize, of, switchMap, take, timer } from 'rxjs';
import { EventoCalendarioItem } from '../../core/models/evento.model';
import { EventosService } from '../../core/services/eventos';
import { RouterLink } from '@angular/router';
import {
  DocumentoListagem, DocumentosService, LIMITE_ARQUIVO_DOCUMENTO,
  ModoImportacao, TIPOS_DOCUMENTO, erroImportacaoDocumento,
} from '../../core/services/documentos';
import { Modal } from '../../shared/components/modal/modal';
import { RefreshButton } from '../../shared/components/refresh-button/refresh-button';
import { ExcluirUsuarioDialog } from '../desbravadores/excluir-usuario-dialog';
import { UsuariosListagem } from '../desbravadores/usuarios-listagem';
import { EventoDetalhes } from '../eventos/detalhes/evento-detalhes';
import { dataCivil, erroEvento, somarDias } from '../eventos/eventos.utils';
import { ProximosEventos } from '../eventos/proximos/proximos-eventos';
import { DocumentoExportacao } from './documento-exportacao';
import { GradeRolavel } from './grade-rolavel';
import { RascunhoDocumentoInicial, modeloDocumento } from './modelos-documento';

const dataDocumento = new Intl.DateTimeFormat('pt-BR', {
  dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo',
});

@Component({
  selector: 'app-secretaria',
  imports: [CdkMenuModule, ExcluirUsuarioDialog, ProximosEventos, EventoDetalhes, RefreshButton, GradeRolavel, RouterLink, Modal, DocumentoExportacao],
  templateUrl: './secretaria.html',
  styleUrl: './secretaria.scss',
})
export class Secretaria extends UsuariosListagem implements OnInit {
  private readonly eventosService = inject(EventosService);
  private readonly documentosService = inject(DocumentosService);
  private readonly injector = inject(Injector);
  private readonly campoBuscaDocumentos = viewChild<ElementRef<HTMLInputElement>>('campoBuscaDocumentos');
  private consultaDocumentos?: Subscription;
  private operacao?: Subscription;
  private selecao = 0;
  private markdownConvertido?: string;
  private readonly chaves = new Map<string, string>();

  readonly criandoDocumento = signal(false);
  readonly modo = signal<ModoImportacao | null>(null);
  readonly tiposDocumento = TIPOS_DOCUMENTO;
  readonly tipo = signal('');
  readonly tipoPersonalizado = signal(false);
  readonly titulo = signal('');
  readonly arquivo = signal<File | null>(null);
  readonly etapa = signal<'leitura' | 'importacao' | 'gravacao' | null>(null);
  readonly avisos = signal<string[]>([]);
  readonly erro = signal('');
  readonly erroArquivo = signal('');
  readonly tentouEnviar = signal(false);
  readonly arrastando = signal(false);
  private readonly modeloSelecionado = computed(() => modeloDocumento(this.tipo().trim()));
  readonly arquivoObrigatorio = computed(() => this.modo() === 'template' || (
    this.modo() === 'documento' && (!!this.arquivo() || this.modeloSelecionado() === undefined)
  ));
  readonly nomeObrigatorio = computed(() => this.modo() === 'documento' && !!this.arquivo());
  readonly tipoInvalido = computed(() => this.tentouEnviar() && !!this.modo() && !this.tipo().trim());
  readonly nomeInvalido = computed(() => this.tentouEnviar() && this.nomeObrigatorio() && !this.titulo().trim());
  readonly mensagemArquivo = computed(() => this.erroArquivo() || (
    this.tentouEnviar() && this.arquivoObrigatorio() && !this.arquivo() && !this.etapa()
      ? 'Selecione um arquivo.' : ''
  ));
  readonly carregandoDocumentos = signal(false);
  readonly erroDocumentos = signal('');
  readonly documentos = signal<DocumentoListagem[]>([]);
  readonly buscaDocumentos = signal('');
  readonly paginaDocumentos = signal(1);
  readonly totalDocumentos = signal(0);
  private readonly tamanhoPaginaDocumentos = 20;
  readonly paginasDocumentos = computed(() => Math.max(1, Math.ceil(this.totalDocumentos() / this.tamanhoPaginaDocumentos)));
  readonly podeConsultarDocumentos = computed(() => this.permissoes.tem('secretaria.documentos.consultar'));
  readonly podeCriarDocumento = computed(() => this.permissoes.tem('secretaria.documentos.criar'));
  readonly podeEditarDocumento = computed(() => this.permissoes.tem('secretaria.documentos.editar'));
  readonly podeExcluirDocumento = computed(() => this.permissoes.tem('secretaria.documentos.excluir'));

  readonly documentoParaExcluir = signal<DocumentoListagem | null>(null);
  readonly justificativaExclusao = signal('');
  readonly excluindoDocumento = signal(false);
  readonly exclusaoIncerta = signal(false);
  readonly erroExclusao = signal('');

  readonly hoje = dataCivil(new Date());
  readonly eventos = signal<EventoCalendarioItem[]>([]);
  readonly carregandoEventos = signal(false);
  readonly erroEventos = signal('');
  readonly dataMinimaEvento = signal('');
  readonly eventoSelecionado = signal<string | null>(null);

  constructor() {
    super();
    effect(() => {
      const podeConsultar = this.podeConsultarDocumentos();
      untracked(() => {
        if (podeConsultar) {
          this.carregarDocumentos();
        } else {
          this.consultaDocumentos?.unsubscribe();
          this.documentos.set([]);
          this.totalDocumentos.set(0);
          this.paginaDocumentos.set(1);
        }
      });
    });
  }

  ngOnInit(): void {
    this.carregarEventos();
  }

  abrirCriacao(): void {
    if (!this.podeCriarDocumento()) return;
    this.criandoDocumento.set(true);
  }

  fecharCriacao(): void {
    this.remover();
    this.modo.set(null);
    this.tipo.set('');
    this.tipoPersonalizado.set(false);
    this.tentouEnviar.set(false);
    this.arrastando.set(false);
    this.criandoDocumento.set(false);
  }

  private abrirTemplate(template: RascunhoDocumentoInicial): void {
    this.fecharCriacao();
    void this.router.navigate(['/secretaria/documentos/novo'], { info: template });
  }

  trocarModo(opcao: ModoImportacao): void {
    const modo = this.modo() === opcao ? null : opcao;
    this.invalidar();
    this.tipo.set('');
    this.tipoPersonalizado.set(false);
    this.modo.set(modo);
    if (this.arquivo()) this.erroArquivo.set('');
    this.titulo.set(modo === 'documento' ? this.arquivo()?.name ?? '' : '');
    this.tentouEnviar.set(false);
  }

  selecionarTipo(valor: string): void {
    this.tipoPersonalizado.set(valor === 'personalizado');
    this.tipo.set(this.tipoPersonalizado() ? '' : valor);
  }

  selecionar(input: HTMLInputElement): void {
    if (input.files?.length) void this.definirArquivo(Array.from(input.files));
    input.value = '';
  }

  soltar(evento: DragEvent): void {
    evento.preventDefault();
    this.arrastando.set(false);
    if (evento.dataTransfer?.files.length) void this.definirArquivo(Array.from(evento.dataTransfer.files));
  }

  remover(): void {
    this.selecao++;
    this.etapa.set(null);
    this.invalidar();
    this.arquivo.set(null);
    this.titulo.set('');
    this.erroArquivo.set('');
  }

  enviar(): void {
    if (!this.podeCriarDocumento() || !this.criandoDocumento() || this.etapa()) return;
    this.tentouEnviar.set(true);
    this.erro.set('');

    const arquivo = this.arquivo();
    const modo = this.modo();
    const tipo = this.tipo().trim();
    const titulo = this.titulo().trim();
    const modelo = this.modeloSelecionado();
    if (!arquivo && this.erroArquivo()) return;
    if (!modo || (modo === 'documento' && !arquivo && modelo !== undefined)) {
      this.abrirTemplate({ tipo, titulo, markdown: modelo ?? '', modeloFixo: modelo !== undefined });
      return;
    }
    if (!arquivo || !tipo || (modo === 'documento' && !titulo)) return;

    this.erroArquivo.set('');
    this.etapa.set('importacao');
    const conversao = this.markdownConvertido === undefined
      ? this.documentosService.importar(arquivo, modo)
      : of({ modo, markdown: this.markdownConvertido, avisos: this.avisos() });

    this.operacao = conversao.pipe(
      switchMap(({ markdown, avisos }) => {
        this.avisos.set(Array.isArray(avisos) ? avisos.filter(aviso => typeof aviso === 'string') : []);
        if (modo === 'template') {
          this.notificarAvisos();
          this.abrirTemplate({ tipo, markdown });
          return EMPTY;
        }

        this.markdownConvertido = markdown;
        this.etapa.set('gravacao');
        const conteudo = { tipo, titulo, markdown };
        const identificador = JSON.stringify([tipo, titulo]);
        const chave = this.chaves.get(identificador) ?? crypto.randomUUID();
        this.chaves.set(identificador, chave);
        return this.documentosService.criar(conteudo, chave);
      }),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe({
      next: () => {
        this.notificarAvisos();
        this.toast.success('Documento criado.');
        this.fecharCriacao();
        this.carregarDocumentos(1);
      },
      error: erro => {
        if (this.etapa() === 'gravacao') {
          this.erro.set(erro instanceof HttpErrorResponse && erro.status === 403
            ? 'Você não tem permissão para criar documentos.'
            : 'Não foi possível salvar o documento. Tente novamente.');
        } else if (erro instanceof HttpErrorResponse && [400, 413, 415, 422].includes(erro.status)) {
          this.erroArquivo.set(erroImportacaoDocumento(erro));
        } else {
          this.erro.set(erroImportacaoDocumento(erro));
        }
        this.etapa.set(null);
      },
    });
  }

  pesquisarDocumentos(busca: string): void {
    if (busca === this.buscaDocumentos()) return;
    this.buscaDocumentos.set(busca);
    this.carregarDocumentos(1, 250);
  }

  irParaPaginaDocumentos(pagina: number): void {
    if (this.carregandoDocumentos() || pagina < 1 || pagina > this.paginasDocumentos()) return;
    this.carregarDocumentos(pagina);
  }

  carregarDocumentos(pagina = this.paginaDocumentos(), atraso = 0): void {
    if (!this.podeConsultarDocumentos()) return;
    this.consultaDocumentos?.unsubscribe();
    this.carregandoDocumentos.set(true);
    this.erroDocumentos.set('');
    this.paginaDocumentos.set(pagina);
    const busca = this.buscaDocumentos().trim();
    this.consultaDocumentos = (atraso ? timer(atraso) : of(0)).pipe(
      switchMap(() => this.consultarPaginaDocumentos(pagina, busca)),
      takeUntilDestroyed(this.destroyRef),
      finalize(() => this.carregandoDocumentos.set(false)),
    ).subscribe({
      next: ({ items, total }) => {
        this.documentos.set(items);
        this.totalDocumentos.set(total);
      },
      error: (erro: unknown) => {
        this.erroDocumentos.set(erro instanceof HttpErrorResponse && erro.status === 403
          ? 'Você não tem permissão para consultar os documentos.'
          : 'Não foi possível atualizar o acervo.');
      },
    });
  }

  private consultarPaginaDocumentos(pagina: number, busca: string): Observable<{ items: DocumentoListagem[]; total: number }> {
    return this.documentosService.listar(pagina, this.tamanhoPaginaDocumentos, busca).pipe(
      switchMap(resposta => {
        const ultima = Math.max(1, Math.ceil(resposta.total / this.tamanhoPaginaDocumentos));
        if (pagina <= ultima) return of(resposta);
        this.paginaDocumentos.set(ultima);
        return resposta.total ? this.consultarPaginaDocumentos(ultima, busca) : of(resposta);
      }),
    );
  }

  formatarDataDocumento(utc: string): string {
    return dataDocumento.format(new Date(utc));
  }

  ativarDocumentoPorEspaco(evento: KeyboardEvent): void {
    if (evento.code !== 'Space' || evento.repeat) return;
    evento.preventDefault();
    (evento.currentTarget as HTMLElement).click();
  }

  abrirExclusaoDocumento(documento: DocumentoListagem, botao: HTMLButtonElement): void {
    if (!this.podeExcluirDocumento()) return;
    botao.focus();
    this.justificativaExclusao.set('');
    this.erroExclusao.set('');
    this.exclusaoIncerta.set(false);
    this.documentoParaExcluir.set(documento);
  }

  fecharExclusaoDocumento(): void {
    if (this.excluindoDocumento()) return;
    if (this.exclusaoIncerta()) this.reconciliarExclusaoDocumento();
    else this.documentoParaExcluir.set(null);
  }

  confirmarExclusaoDocumento(): void {
    const documento = this.documentoParaExcluir();
    const justificativa = this.justificativaExclusao().trim();
    if (!documento || !justificativa || justificativa.length > 255 || this.excluindoDocumento()
        || this.exclusaoIncerta() || !this.podeExcluirDocumento()) return;

    this.erroExclusao.set('');
    this.excluindoDocumento.set(true);
    this.documentosService.excluir(documento.id, documento.versao, justificativa).pipe(
      takeUntilDestroyed(this.destroyRef),
      finalize(() => this.excluindoDocumento.set(false)),
    ).subscribe({
      next: () => {
        this.toast.success('Documento excluído.');
        this.reconciliarExclusaoDocumento();
      },
      error: (erro: unknown) => {
        const status = erro instanceof HttpErrorResponse ? erro.status : 0;
        if (status === 409 || status === 404) {
          this.toast.warning(status === 409
            ? 'O documento mudou. Confira os dados atualizados e confirme novamente para excluir.'
            : 'O documento já não está disponível.');
          this.reconciliarExclusaoDocumento();
        } else if (status === 0 || status >= 500) {
          this.exclusaoIncerta.set(true);
          this.erroExclusao.set('Não foi possível confirmar a exclusão. Consulte o estado do documento antes de tentar novamente.');
        } else {
          this.erroExclusao.set(status === 403
            ? 'Você não tem permissão para excluir este documento.'
            : 'Não foi possível excluir o documento. Confira a justificativa e tente novamente.');
        }
      },
    });
  }

  private reconciliarExclusaoDocumento(): void {
    this.documentoParaExcluir.set(null);
    this.carregarDocumentos();
    afterNextRender(() => this.campoBuscaDocumentos()?.nativeElement.focus({ preventScroll: true }), {
      injector: this.injector,
    });
  }

  carregarEventos(): void {
    if (this.carregandoEventos()) return;

    const dataFinal = somarDias(this.hoje, 365);
    const consulta: Observable<{ items: EventoCalendarioItem[]; dataMinimaCadastro?: string }> = this.permissoes.tem('eventos.consultar')
      ? this.eventosService.listar({ dataInicial: this.hoje, dataFinal })
      : this.eventosService.listarMeusEventos();

    this.carregandoEventos.set(true);
    this.erroEventos.set('');
    consulta.pipe(
      take(1),
      takeUntilDestroyed(this.destroyRef),
      finalize(() => this.carregandoEventos.set(false)),
    ).subscribe({
      next: resposta => {
        this.dataMinimaEvento.set(resposta.dataMinimaCadastro ?? '');
        this.eventos.set(resposta.items.filter(evento =>
          evento.dataEvento >= this.hoje && evento.dataEvento <= dataFinal,
        ).sort((a, b) => a.dataEvento.localeCompare(b.dataEvento) || a.id.localeCompare(b.id)));
      },
      error: erro => this.erroEventos.set(erroEvento(erro)),
    });
  }

  private async definirArquivo(arquivos: File[]): Promise<void> {
    this.remover();
    const selecao = this.selecao;
    const [arquivo] = arquivos;
    if (arquivos.length !== 1) {
      this.erroArquivo.set('Selecione somente um arquivo.');
    } else if (!/\.(docx|xlsx|pdf)$/i.test(arquivo.name)) {
      this.erroArquivo.set('Selecione um arquivo DOCX, XLSX ou PDF.');
    } else if (arquivo.size > LIMITE_ARQUIVO_DOCUMENTO) {
      this.erroArquivo.set('O arquivo excede o limite de 1 MB.');
    } else {
      this.etapa.set('leitura');
      try {
        if (!arquivo.size) throw new Error('Arquivo vazio.');
        await arquivo.arrayBuffer();
        if (this.selecao !== selecao) return;
        this.arquivo.set(arquivo);
        if (this.modo() === 'documento') this.titulo.set(arquivo.name);
      } catch {
        if (this.selecao === selecao) this.erroArquivo.set('Não foi possível ler o arquivo.');
      } finally {
        if (this.selecao === selecao) this.etapa.set(null);
      }
    }
  }

  private invalidar(): void {
    this.operacao?.unsubscribe();
    this.operacao = undefined;
    if (this.etapa() !== 'leitura') this.etapa.set(null);
    this.markdownConvertido = undefined;
    this.chaves.clear();
    this.avisos.set([]);
    this.erro.set('');
  }

  private notificarAvisos(): void {
    if (this.avisos().length) this.toast.warning(this.avisos().join(' '));
  }
}
