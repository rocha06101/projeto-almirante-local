import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { DocumentosService } from './documentos';

describe('DocumentosService', () => {
  let service: DocumentosService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(DocumentosService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('lista a página sem enviar busca vazia e inclui busca informada', () => {
    service.listar(2, 20, '').subscribe(resposta => expect(resposta).toEqual({ items: [], total: 0 }));
    const semBusca = http.expectOne('/api/Secretaria/Documentos?page=2&pageSize=20');
    expect(semBusca.request.method).toBe('GET');
    semBusca.flush({ items: [], total: 0 });

    service.listar(1, 20, 'reunião').subscribe();
    const comBusca = http.expectOne('/api/Secretaria/Documentos?page=1&pageSize=20&busca=reuni%C3%A3o');
    comBusca.flush({ items: [], total: 0 });
  });

  it('mapeia conteudo para markdown no detalhe e rejeita dados inválidos', async () => {
    const documento = {
      id: 'doc-1', titulo: 'Ata', tipo: 'Reunião', conteudo: '# Texto',
      versao: 'v1', formatosExportacao: ['pdf', 'md'],
      autor: { id: 'autor', nome: 'Érica' },
      criadoEmUtc: '2026-11-23T10:15:00Z', atualizadoEmUtc: '2026-11-23T14:45:00Z',
    };
    const obtido = firstValueFrom(service.obter('doc-1'));
    http.expectOne('/api/Secretaria/Documentos/doc-1').flush(documento);
    const resposta = await obtido;
    expect(resposta.markdown).toBe('# Texto');
    expect(resposta).not.toHaveProperty('conteudo');

    const invalido = firstValueFrom(service.obter('doc-2'));
    http.expectOne('/api/Secretaria/Documentos/doc-2').flush({ ...documento, id: 'doc-2', conteudo: 42 });
    await expect(invalido).rejects.toThrow('Dados do documento inválidos.');
  });

  it('cria com o contrato conteudo e chave de idempotência', () => {
    service.criar({ titulo: 'Ata', tipo: 'Reunião', markdown: '# Texto' }, 'chave-1').subscribe();
    const requisicao = http.expectOne({ method: 'POST', url: '/api/Secretaria/Documentos' });
    expect(requisicao.request.body).toEqual({ titulo: 'Ata', tipo: 'Reunião', conteudo: '# Texto' });
    expect(requisicao.request.headers.get('Idempotency-Key')).toBe('chave-1');
    requisicao.flush({ id: 'doc-1', versao: 'v1' });
  });

  it('edita o conteudo e a versão da linha', () => {
    service.editar('doc-1', 'v1', { titulo: 'Ata', tipo: 'Reunião', markdown: '# Revisado' }).subscribe();
    const requisicao = http.expectOne({ method: 'PUT', url: '/api/Secretaria/Documentos/doc-1' });
    expect(requisicao.request.body).toEqual({
      titulo: 'Ata', tipo: 'Reunião', conteudo: '# Revisado', versao: 'v1',
    });
    requisicao.flush({ versao: 'v2' });
  });

  it('exclui enviando justificativa e versão no corpo do DELETE', () => {
    service.excluir('doc-1', 'v1', 'Documento duplicado').subscribe();
    const requisicao = http.expectOne({ method: 'DELETE', url: '/api/Secretaria/Documentos/doc-1' });
    expect(requisicao.request.body).toEqual({ justificativa: 'Documento duplicado', versao: 'v1' });
    requisicao.flush(null);
  });

  it('exporta com o formato como query e recebe uma resposta binária autenticada pelo cliente', () => {
    service.exportar('doc-1', 'xlsx').subscribe(resposta => {
      expect(resposta.body).toEqual(new Blob(['arquivo']));
      expect(resposta.headers.get('Content-Type')).toContain('spreadsheetml');
    });
    const requisicao = http.expectOne('/api/Secretaria/Documentos/doc-1/exportar?formato=xlsx');
    expect(requisicao.request.method).toBe('GET');
    expect(requisicao.request.responseType).toBe('blob');
    requisicao.flush(new Blob(['arquivo'], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }), {
      headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
    });
  });
});
