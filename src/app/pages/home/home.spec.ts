import { ComponentFixture, TestBed } from '@angular/core/testing';

import { provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { PermissoesService } from '../../core/services/permissoes';
import { Home } from './home';

describe('Home', () => {
  let component: Home;
  let fixture: ComponentFixture<Home>;
  const permissoes = signal<string[]>([]);

  beforeEach(async () => {
    permissoes.set([]);
    await TestBed.configureTestingModule({
      imports: [Home],
      providers: [
        provideRouter([]),
        { provide: PermissoesService, useValue: { tem: (chave: string) => permissoes().includes(chave) } },
      ],
    })
    .compileComponents();

    fixture = TestBed.createComponent(Home);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it.each(['financeiro.tesouraria.consultar', 'financeiro.lancamentos.consultar'])(
    'só mostra o atalho com acesso à Tesouraria (%s)', chave => {
      const atalho = () => fixture.nativeElement.querySelector('a[href="/treasury"]');
      fixture.detectChanges();
      expect(atalho()).toBeNull();
      permissoes.set([chave]);
      fixture.detectChanges();
      expect(atalho()).toBeTruthy();
    },
  );
});
