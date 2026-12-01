import { HttpErrorResponse } from '@angular/common/http';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';
import { DocumentoListagem, DocumentosService } from '../../core/services/documentos';
import { EventosService } from '../../core/services/eventos';
import { PermissoesService } from '../../core/services/permissoes';
import { ToastService } from '../../core/services/toast.service';
import { User } from '../../core/services/user';
import { Secretaria } from './secretaria';

const registro = (id: string, versao = 'v1'): DocumentoListagem => ({
  id,
  titulo: `Documento ${id}`,
  tipo: 'Ata',
  autor: { id: 'autor-1', nome: 'Érica Prado' },
  criadoEmUtc: '2026-11-23T10:15:00Z',
  atualizadoEmUtc: '2026-11-23T14:45:00Z',
  versao,
  formatosExportacao: ['pdf', 'md', 'docx'],
});

describe('Secretaria: exclusão do acervo', () => {
  let documentos: {
    listar: ReturnType<typeof vi.fn>;
    excluir: ReturnType<typeof vi.fn>;
  };
  let toast: { success: ReturnType<typeof vi.fn>; warning: ReturnType<typeof vi.fn>; error: ReturnType<typeof vi.fn> };
  let fixture: ComponentFixture<Secretaria> | undefined;

  beforeEach(() => {
    documentos = {
      listar: vi.fn((_pagina: number, _tamanho: number, _busca: string) =>
        of<{ items: DocumentoListagem[]; total: number }>({ items: [], total: 0 })),
      excluir: vi.fn((_id: string, _versao: string, _justificativa: string) => of(void 0)),
    };
    toast = { success: vi.fn(), warning: vi.fn(), error: vi.fn() };
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: DocumentosService, useValue: documentos },
        { provide: EventosService, useValue: { listar: vi.fn(() => of({ items: [] })), listarMeusEventos: vi.fn(() => of({ items: [] })) } },
        { provide: PermissoesService, useValue: { tem: vi.fn((permissao: string) => [
          'secretaria.documentos.consultar', 'secretaria.documentos.excluir',
        ].includes(permissao)) } },
        { provide: ToastService, useValue: toast },
        { provide: User, useValue: { listarUsuarios: vi.fn(() => of([])), listarMembros: vi.fn(() => of([])) } },
      ],
    });
    TestBed.overrideComponent(Secretaria, { set: { template: '' } });
  });

  afterEach(() => fixture?.destroy());

  function criarPagina(): Secretaria {
    fixture = TestBed.createComponent(Secretaria);
    fixture.detectChanges();
    return fixture.componentInstance;
  }

  function solicitarExclusao(pagina: Secretaria, documento: DocumentoListagem): void {
    pagina.abrirExclusaoDocumento(documento, document.createElement('button'));
    pagina.justificativaExclusao.set('Documento substituído');
  }

  it.each([
    [409, 'O documento mudou.'],
    [404, 'O documento já não está disponível.'],
  ])('reconcilia a lista quando a exclusão retorna %s', (status, mensagem) => {
    const pagina = criarPagina();
    const documento = registro('doc-1');
    documentos.excluir.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: Number(status) })));
    solicitarExclusao(pagina, documento);

    pagina.confirmarExclusaoDocumento();

    expect(pagina.documentoParaExcluir()).toBeNull();
    expect(pagina.exclusaoIncerta()).toBe(false);
    expect(toast.warning).toHaveBeenCalledWith(expect.stringContaining(String(mensagem)));
    expect(documentos.listar).toHaveBeenCalledTimes(2);
  });

  it('mantém a confirmação aberta e informa falta de permissão em 403', () => {
    const pagina = criarPagina();
    const documento = registro('doc-1');
    documentos.excluir.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 403 })));
    solicitarExclusao(pagina, documento);

    pagina.confirmarExclusaoDocumento();

    expect(pagina.documentoParaExcluir()).toBe(documento);
    expect(pagina.erroExclusao()).toBe('Você não tem permissão para excluir este documento.');
    expect(pagina.exclusaoIncerta()).toBe(false);
    expect(documentos.listar).toHaveBeenCalledTimes(1);
  });

  it.each([0, 500])('marca a exclusão como incerta para erro %s e consulta ao fechar', status => {
    const pagina = criarPagina();
    const documento = registro('doc-1');
    documentos.excluir.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status })));
    solicitarExclusao(pagina, documento);

    pagina.confirmarExclusaoDocumento();

    expect(pagina.exclusaoIncerta()).toBe(true);
    expect(pagina.documentoParaExcluir()).toBe(documento);
    expect(pagina.erroExclusao()).toContain('Não foi possível confirmar a exclusão');
    expect(documentos.listar).toHaveBeenCalledTimes(1);

    pagina.fecharExclusaoDocumento();

    expect(pagina.documentoParaExcluir()).toBeNull();
    expect(pagina.exclusaoIncerta()).toBe(true);
    expect(documentos.listar).toHaveBeenCalledTimes(2);
  });

  it('recalcula a última página e atualiza os dados após excluir seu último registro', () => {
    let registros = Array.from({ length: 21 }, (_, indice) => registro(String(indice + 1)));
    documentos.listar.mockImplementation((pagina: number, tamanho: number) => of({
      items: registros.slice((pagina - 1) * tamanho, pagina * tamanho),
      total: registros.length,
    }));
    documentos.excluir.mockImplementation((id: string) => {
      registros = registros.filter(documento => documento.id !== id);
      return of(void 0);
    });
    const pagina = criarPagina();
    expect(pagina.documentos().map(documento => documento.id)).toHaveLength(20);

    pagina.irParaPaginaDocumentos(2);
    const alvo = pagina.documentos()[0];
    expect(alvo.id).toBe('21');
    solicitarExclusao(pagina, alvo);
    pagina.confirmarExclusaoDocumento();

    expect(pagina.paginaDocumentos()).toBe(1);
    expect(pagina.totalDocumentos()).toBe(20);
    expect(pagina.documentos().map(documento => documento.id)).toEqual(
      Array.from({ length: 20 }, (_, indice) => String(indice + 1)),
    );
    expect(documentos.listar.mock.calls.map(([numero]) => numero)).toEqual([1, 2, 2, 1]);
    expect(toast.success).toHaveBeenCalledWith('Documento excluído.');
    expect(pagina.documentoParaExcluir()).toBeNull();
  });
});
