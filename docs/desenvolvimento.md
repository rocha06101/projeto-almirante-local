# Desenvolvimento, autenticação, PWA e testes

## Ambientes (scripts npm)

| Script | Aponta para | Protocolo | Uso |
| --- | --- | --- | --- |
| `npm start` | `proxy.conf.json` → API remota (Render) | HTTP `:4200` | Comportamento histórico. **Não** faz login contra o backend atual (cookies `__Host-` exigem HTTPS). |
| `npm run start:https` | `proxy.conf.json` → API remota (Render) | HTTPS `:4201` | Idem, com HTTPS. |
| **`npm run start:local`** | `proxy.conf.backend-https.json` → **backend local** `https://localhost:8444` | **HTTPS `:4201`** | Desenvolvimento normal contra o backend real do Compose (`compose.https.yaml`). |
| `npm run start:backend` | `proxy.conf.backend.json` → `http://localhost:8090` | HTTP `:4200` | Backend em HTTP (não autentica: o backend exige HTTPS). |
| `npm run start:mock` | `proxy.conf.local.json` → `mock-server.mjs` (`:3333`) | HTTP `:4200` | Sem backend; `node mock-server.mjs` em outro terminal. |

`secure: false` no `proxy.conf.backend-https.json` aceita o certificado **autoassinado do nginx local** e existe
somente para desenvolvimento. Nada disso é usado no build de produção.

Nos modos de desenvolvimento com proxy, o navegador fala com o **mesmo origin** do frontend (`/api/...` e `/hubs/...`);
o proxy encaminha HTTP e WebSocket ao backend. Assim os cookies `__Host-almirante-csrf` e
`__Host-almirante-refresh` (Secure, HttpOnly, SameSite=Strict, sem `Domain`) ficam no site do frontend e o CORS não é
necessário nesses modos. Em produção, os endpoints usam o host calculado por `resolveApiBaseUrl()`.

## Contrato de autenticação (backend `Desbravadores.Backend`)

- `GET /api/Auth/csrf` → `{ "csrfToken": "..." }` e cookie `__Host-almirante-csrf` (HttpOnly).
- `POST /api/Auth/login`, `/refresh`, `/logout` exigem o header **`X-CSRF-TOKEN`** (não é o `XSRF-TOKEN` padrão do Angular)
  e o cookie de CSRF. Login → `{ "token": { "accessToken", "expiresAtUtc" } }` e cookie `__Host-almirante-refresh` (HttpOnly).
- O antiforgery vincula o token ao usuário autenticado no momento da emissão: quando a chamada seguinte leva `Authorization: Bearer`
  (logout), o CSRF é pedido **com** Bearer; login/refresh usam CSRF anônimo.
- Somente o **access token** vive no cliente, **em memória** (`AuthService`). Após recarregar a página a sessão é restaurada com
  `csrf` → `refresh` (cookie) → `Auth/Me`. Nada é gravado em `localStorage`/`sessionStorage` (o token legado `auth_token` é apagado).
- `401` em endpoint de negócio: uma renovação (compartilhada entre chamadas simultâneas e abas via Web Locks) e uma repetição;
  se falhar, a sessão local é encerrada e o usuário volta ao `/login`. `403` **não** encerra a sessão. `429` mostra o `Retry-After`.
- `withCredentials` e `Authorization` são aplicados **apenas** a URLs da API (`core/config/api-base.ts`), nunca a domínios externos.

## Edição administrativa de usuários

- A edição usa `PATCH /api/Usuarios/{id}` da [issue #193](https://github.com/LucasDevolps/Desbravadores.Backend/issues/193).
  Em desenvolvimento, confirme a operação PATCH no Swagger em `https://localhost:8444/swagger/index.html`.
  Se a rota estiver ausente, use uma revisão do backend que contenha o [PR #216](https://github.com/LucasDevolps/Desbravadores.Backend/pull/216)
  e reconstrua a API local com `docker compose -f compose.yaml -f compose.https.yaml up -d --build api` no repositório do backend.
- A remoção completa do endereço fica restrita à API. A tela de edição mantém o CEP obrigatório quando já existe endereço
  e permite limpar número e complemento separadamente. Com um novo CEP, o PATCH segue a regra da API de limpar número e
  complemento omitidos.

## Notificações em tempo real

- O `NotificacoesService` mantém uma única conexão `/hubs/notificacoes` enquanto há sessão autenticada. O access token
  vem do `AuthService` em memória; a API REST continua sendo a fonte dos dados (`GET /api/Notificacoes/Pendentes?pageSize=20`).
- O proxy de desenvolvimento encaminha `/hubs` com suporte a WebSocket para o mesmo backend de `/api`. O modo mock não
  oferece SignalR; use `npm run start:local` contra o backend real.
- Para testar: inicie o backend e `npm run start:local`, autentique um usuário destinatário e abra outra aba na mesma
  conta. Em uma sessão de gestão, gere uma notificação para esse usuário (por exemplo, registre uma Entrada para ele ou
  inclua-o como participante de um evento). A notificação e o contador devem aparecer sem recarregar a página.
- Marque-a como lida na outra aba: ela deve sair da lista e o contador deve atualizar também na aba original. Em
  DevTools → Network, confirme o handshake em `/hubs/notificacoes` e as consultas REST no início/reconexão; não copie
  nem compartilhe URLs/parâmetros do handshake, pois o navegador pode transportar o token de autenticação na query do
  WebSocket.

## PWA

- `public/manifest.webmanifest` (standalone, ícones `any` e `maskable` 192/512) + `apple-touch-icon`. Ícones gerados por
  `node scripts/generate-pwa-icons.mjs` a partir de `public/images/logo.png`.
- `ngsw-config.json`: **somente o shell e assets estáticos** (JS/CSS/fontes/imagens/ícones). Não há `dataGroups`: nenhuma resposta da
  API (auth, usuários, financeiro…) é armazenada pelo service worker, e `/api/**` fica fora das navegações do SW.
- Service worker só existe no **build de produção** (`provideServiceWorker`, `enabled: !isDevMode()`).
- Atualização: ao detectar uma versão nova o app mostra um aviso ("Há uma nova versão… Atualizar agora / Depois"); nada recarrega
  sozinho, para não interromper um formulário em uso. Também confere atualização quando o app volta ao primeiro plano.
- Instalação exige origem confiável: `localhost` (HTTP) em desenvolvimento ou HTTPS com certificado válido em produção.
  Chrome **não registra** service worker em HTTPS com certificado autoassinado não confiável.

## Testes

```bash
npm test                      # unitários (Vitest, via ng test)
npm run build                 # build de produção (gera ngsw.json)
npm run test:e2e              # E2E de layout/shell (Chrome do sistema; sobe `npm run start:local`; API interceptada)
npm run test:e2e:pwa          # PWA sobre dist/ (rode `npm run build` antes)
E2E_EMAIL=... E2E_PASSWORD=... npx playwright test --project=real-backend   # login/refresh/logout reais
```

- `e2e/responsive.spec.ts`: 17 viewports (celulares, tablets retrato/paisagem, notebooks, desktop) × login, cadastro, home, desbravadores,
  cadastro de membro e tesouraria (incluindo a grid de lançamentos): sem overflow horizontal global, navegação/menus dentro da viewport, alvos de toque,
  dropdowns dentro da viewport, ausência de erros de console. Screenshots em `test-results/screens/` (`E2E_FULL=0` para só a viewport).
- `e2e/shell.spec.ts`: sidebar (completa/trilho/barra inferior), cliques de navegação, logout, teclado, rotação.
- `e2e/auth.real.spec.ts`: contra `https://localhost:8444` (o backend limita login a 3/min por IP: não repita em rajada).
- `e2e/lancamentos.real.spec.ts`: Tesouraria e ida e volta real na API (registrar → detalhe → editar → excluir com motivo).
  Cria um lançamento com descrição `E2E-TESTE` e o exclui; remove resíduos de execuções interrompidas.

## Lançamentos (`/api/Lancamentos`, política GestaoFinanceira: só diretoria; 403 para os demais)

| Operação | Chamada |
| --- | --- |
| Listar | `GET /api/Lancamentos?page&pageSize&search&status&finalidade&vencimento` → `{ items, total, page, pageSize, totalPages }` |
| Detalhe | `GET /api/Lancamentos/{id}` |
| Registrar | `POST /api/Lancamentos/Registrar` (201 individual; 200 em lote com `aplicarATodosOsMembros` + header `Idempotency-Key`) |
| Editar | `PUT /api/Lancamentos/{id}` (campos opcionais) |
| Excluir | `DELETE /api/Lancamentos/{id}` com corpo `{ "motivo": "..." }` |

Regras da API refletidas na UI: `finalidade` é lista fechada (Mensalidade, Campori, Acampamento, Uniflash, Doação, Evento, Outros);
`categoria` Evento/Clube; `tipoFluxo` Entrada/Saida; vencimento (`yyyy-MM-dd`) não pode estar no passado ao registrar;
lançamentos de eventos legados (`eventoId`) só se alteram em `/api/Eventos`. O beneficiário vem de `GET /api/Usuarios`.
O menu lateral lista apenas destinos com página: Dashboard, Desbravadores e Tesouraria. A rota antiga `/lancamentos` redireciona para Tesouraria.

### Ficha financeira de eventos rateados

No modal de Eventos, cada card de participante abre a ficha no mesmo diálogo. Eventos `RateioPorItem` exibem itens,
valores atribuídos, recebidos, em aberto e histórico. Eventos legados mostram o resumo conhecido e informam que não têm
histórico itemizado nem recebimentos parciais. Para rateados, a UI usa `GET /api/Lancamentos/{id}/Recebimentos`
(`financeiro.lancamentos.consultar`); recebimentos parciais exigem distribuição exata entre os itens e são enviados a
`POST /api/Lancamentos/{id}/Recebimentos` com `Idempotency-Key` (`financeiro.pagamentos.registrar`).

Os ajustes usam `POST /api/Eventos/{id}/Participantes/{participanteId}/Ajuste/Previa` antes da confirmação por
`PUT .../Ajuste`; a prévia contém o impacto nos demais participantes. Adicionais exclusivos também são enviados nesse
ajuste. Crédito resultante permanece explícito e pode ser devolvido pelo fluxo da tesouraria em
`POST .../Credito/Devolucao`. Essas operações exigem `eventos.editar`; após sucesso, o modal consulta o evento novamente.

### Alteração de e-mail do titular

Use uma instância do backend que inclua as rotas `/api/Auth/troca-email` da #196 e a migration `AddTrocaEmail`.
Confira a instância no Swagger antes de abrir o modal. A consulta autenticada retorna `200` com
`{"expiraEmUtc":null}` quando não há pendência. Um `404` indica que a rota não está disponível no destino consultado.

Para testar contra um backend da branch de implementação em outra porta, use
`API_TARGET=https://localhost:18444 npm start -- --port 14200`. O comando `npm run start:local`
usa o proxy fixo da porta 8444. Em `Development`, configure `TrocaEmail__DiretorioDesenvolvimento`
no backend com um diretório privado existente para receber os dois arquivos EML de uma conta de teste.
