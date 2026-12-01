# vini_scrobbler: arquitetura e decisões

Este documento cobre a análise da API do Last.fm, o comparativo com o Open Scrobbler, a arquitetura, o fluxograma, a estrutura de pastas, o modelo de entidades, a estratégia de autenticação e segurança, a estratégia de testes e as melhorias futuras.

> A funcionalidade **Spotify Playlist Scrobbler** (integração OAuth com o Spotify, motor de envio compartilhado e histórico em IndexedDB) está documentada em [SPOTIFY-PLAYLIST-SCROBBLER.md](SPOTIFY-PLAYLIST-SCROBBLER.md).

> **Sobre as fontes.** As páginas de documentação do Last.fm (`last.fm/api/*`) recusam acesso automatizado (HTTP 402) e o openscrobbler.com é renderizado só no cliente. Por isso a análise abaixo vem do conhecimento da API pública 2.0, estável há anos. Os pontos marcados com ⚠️ valem uma conferência manual na documentação oficial. Todos eles são **configuráveis** no código ou tratados pela própria resposta da API, então uma divergência não quebra o app.

---

## 1. Análise da API do Last.fm

### 1.1 Visão geral

- Endpoint único: `https://ws.audioscrobbler.com/2.0/`. O método vai em `method=` (`track.scrobble`, `auth.getSession`…).
- `format=json` para respostas JSON. Sem ele, a resposta vem em XML.
- Leituras (`track.getInfo`, `track.search`, `user.getInfo`) só precisam de `api_key`.
- Escritas (`track.scrobble`, `track.updateNowPlaying`) exigem **POST**, `sk` (session key) e `api_sig`.

### 1.2 Autenticação (Web Auth, fluxo para aplicações web)

1. Redirecionar o usuário para `https://www.last.fm/api/auth/?api_key=KEY&cb=CALLBACK`.
2. O usuário autoriza e o Last.fm redireciona para `CALLBACK` com `token=…`. O token é de uso único e vale **60 minutos**.
3. Chamar `auth.getSession` (assinado) com o `token`. A resposta é `{ session: { name, key, subscriber } }`.
4. A **session key não expira**. Só deixa de valer se o usuário revogar o acesso nas configurações do Last.fm, e aí as chamadas passam a retornar o erro **9**.

### 1.3 Assinatura (`api_sig`)

1. Pegue todos os parâmetros da chamada, **exceto `format` e `callback`**.
2. Ordene **alfabeticamente** pelo nome.
3. Concatene `<nome><valor>` sem separadores.
4. Acrescente o **Shared Secret** ao final.
5. Calcule o **MD5** da string em UTF-8, em hex.

Implementação: [server/src/lastfm/signature.ts](../server/src/lastfm/signature.ts). O Last.fm simulado dos testes refaz a assinatura de forma independente: se ela estiver errada, os testes falham com erro 13, como falharia a API real.

### 1.4 `track.scrobble`

| Parâmetro | Obrigatório | Observação |
|---|---|---|
| `artist[i]`, `track[i]` | ✅ | |
| `timestamp[i]` | ✅ | UNIX em segundos, **UTC**. Momento em que a faixa **começou** a tocar |
| `album[i]`, `albumArtist[i]`, `duration[i]`, `trackNumber[i]`, `mbid[i]`, `chosenByUser[i]` | – | |
| `sk`, `api_key`, `api_sig` | ✅ | POST |

- **No máximo 50 scrobbles por requisição**, em notação de array (`artist[0]`…`artist[49]`).
- A resposta tem `@attr.accepted` e `@attr.ignored`, mais um item por scrobble **na mesma ordem do envio**. Com um item só, `scrobble` vem como **objeto**, não array; o mapper normaliza isso.
- Cada item traz `ignoredMessage.code`:

| Código | Significado | Como o app trata |
|---|---|---|
| 0 | Aceito | ✔ |
| 1 | Artista ignorado (filtro do Last.fm) | Item "Ignorado" com o motivo |
| 2 | Faixa ignorada | Idem |
| 3 | Timestamp antigo demais | Idem. O planejador avisa antes ⚠️ (limite configurável `maxPastDays = 14`) |
| 4 | Timestamp no futuro | Bloqueado antes do envio, no frontend e no BFF |
| 5 | Limite diário atingido | **Interrompe o envio**; o restante fica pendente |

- Regras de scrobbling: a faixa precisa ter **mais de 30 s**. O formulário exige duração ≥ 31 s.
- Limite diário de cerca de **2.800 scrobbles** ⚠️. O planejador avisa quando as últimas 24 h passariam disso.

### 1.5 `track.updateNowPlaying`

Marca o que o usuário está ouvindo agora. Não gera scrobble e não faz sentido para scrobbles retroativos, por isso não foi usado (ver melhorias futuras).

### 1.6 Rate limit

O Last.fm pede que cada cliente não passe de **~5 requisições por segundo**, na média de 5 minutos ⚠️. Quem abusa recebe o erro **29** e pode ter a API key suspensa (erro **26**). O BFF:

- passa **todas** as chamadas por um limitador global (`RateLimiter`, padrão 4 req/s, configurável com `LASTFM_MAX_RPS`);
- ao receber 29, adia as próximas chamadas e tenta de novo com backoff exponencial;
- limita a entrada por IP (120 req/min), protegendo a API key compartilhada.

No frontend, os lotes de 50 são enviados **em sequência**, com pausa de 400 ms entre eles: 500 scrobbles viram 10 requisições em cerca de 5 s.

### 1.7 Erros

| Código | Significado | HTTP no BFF | Retry? |
|---|---|---|---|
| 4, 9, 14, 15 | Falha de autenticação / sessão inválida / token não autorizado / expirado | 401 (e limpa o cookie) | não |
| 6 | Parâmetros inválidos | 400 | não |
| 8 | Falha na operação | 502 | não |
| 10, 13, 26 | API key inválida, assinatura inválida, key suspensa | 500 (erro de configuração) | não. O envio é interrompido |
| 11, 16 | Serviço offline, erro temporário | 503 | **sim** |
| 29 | Rate limit | 429 + `Retry-After` | **sim** |

Retry só acontece quando há **garantia de que nada foi processado** (11/16/29), para não duplicar scrobbles. Um POST que estoura o timeout **não** é repetido automaticamente.

---

## 2. Open Scrobbler × vini_scrobbler

O Open Scrobbler é um app web, sem backend próprio, para fazer scrobbles manuais no Last.fm: uma faixa por vez, um álbum inteiro ou uma lista colada em texto. O login é o mesmo Web Auth (redireciona ao last.fm). Os scrobbles retroativos usam um horário escolhido pelo usuário ("agora" ou um horário personalizado), e no caso de álbuns os horários das faixas são calculados pelas durações.

| | Open Scrobbler | vini_scrobbler |
|---|---|---|
| Repetir a mesma faixa N vezes | Manual, um clique por vez | **Campo "Quantidade"**: gera N scrobbles de uma vez |
| Distribuição dos horários | Horário único ou sequência de álbum | **Pela duração real** (`track.getInfo`), intervalo opcional, modos **Começando em / Terminando em** |
| Prévia antes de enviar | Limitada | **Prévia completa**, com remoção por item e várias faixas na mesma fila |
| Envio em lote | – | Lotes de 50 (o máximo da API), em sequência, respeitando o rate limit |
| Progresso e resultado | Mensagem geral | **Barra de progresso** e status por item (aceito / ignorado + motivo / falha), com reenvio só das falhas e botão de cancelar |
| Validação prévia | Pouca | Futuro, >14 dias, limite diário, sobreposição e horários duplicados |
| Segredo da API | No cliente | **Só no servidor** (BFF). Sessão em cookie `httpOnly` criptografado |
| Histórico | – | **Histórico local por conta** |

---

## 3. Arquitetura

### 3.1 Visão geral

```mermaid
flowchart LR
  subgraph Browser
    UI[Angular SPA<br/>components + facades]
  end
  subgraph BFF[Servidor Node / Express]
    R[Rotas /api] --> S[LastFmService]
    S --> C[LastFmClient<br/>assinatura · rate limit · retry]
  end
  UI -- "/api (mesma origem)<br/>cookie httpOnly + X-Requested-With" --> R
  C -- "HTTPS + api_sig" --> LFM[(ws.audioscrobbler.com)]
  ENV[[Variáveis de ambiente<br/>LASTFM_API_KEY<br/>LASTFM_SHARED_SECRET]] -.-> BFF
```

**Por que um BFF?** A assinatura `api_sig` exige o Shared Secret. Num app só de frontend, o segredo iria no JavaScript público, e qualquer pessoa poderia usar sua API key ou forjar chamadas. Além disso, o navegador não lê variáveis de ambiente do Windows: elas só poderiam entrar no build, o que também as tornaria públicas. O BFF resolve os dois problemas e ainda:

- mantém a session key do usuário fora do alcance do JavaScript (cookie `httpOnly`), o que neutraliza roubo de sessão via XSS;
- centraliza rate limit, retry e normalização de erros;
- serve o frontend em produção, na mesma origem, sem CORS.

### 3.2 Camadas do frontend (Clean Architecture por feature)

```mermaid
flowchart TB
  subgraph feature[features/scrobbler]
    P[pages / components<br/>apresentação] --> F[application<br/>ScrobblerFacade · TrackLookupService]
    F --> D[domain<br/>models · ScrobblePlanner · ports]
    DA[data<br/>HttpScrobbleRepository] -. implementa .-> D
  end
  F --> H[features/history<br/>HistoryFacade]
  DA --> CORE[core<br/>HttpClient + interceptors]
  APP[app.config.ts<br/>composition root] -. "liga port → adapter" .-> DA
```

| Camada | Responsabilidade | Exemplo |
|---|---|---|
| **domain** | Regras de negócio puras e contratos (ports) | `ScrobblePlanner`, `ScrobbleRepository` (classe abstrata) |
| **data** | Adapters dos ports: HTTP, IndexedDB, localStorage | `HttpScrobbleRepository`, `IndexedDbHistoryRepository`, `HttpSpotifyRepository` |
| **application** | Casos de uso e estado em Signals (**Facade**) e serviços de aplicação | `ScrobblerFacade`, `SpotifyPlaylistFacade`, `LastFmScrobbleService`, `HistoryFacade` |
| **pages / components** | UI. Páginas (smart) conversam com o facade; componentes (presentational) só usam `input()`/`output()` | `ScrobblerPage`, `ScrobblePreviewComponent` |
| **core** | Infraestrutura transversal: interceptors, erros, logging, storage, tema | `retryInterceptor`, `GlobalErrorHandler` |
| **shared** | UI e utilitários reutilizáveis, sem regra de negócio | `StatusBadgeComponent`, `chunk()` |
| **layout** | Casca da aplicação (toolbar + menu lateral responsivo) | `ShellComponent` |

**Aplicação dos princípios:**

- **SRP:** `LastFmClient` só transporta (assinatura, retry, rate limit); `LastFmService` só monta casos de uso; o planejador só calcula horários.
- **OCP / DIP:** as features dependem de **ports** (`AuthRepository`, `ScrobbleRepository`, `TrackCatalogRepository`, `HistoryRepository`). Trocar o armazenamento do histórico (hoje IndexedDB, com fallback para localStorage), ou a API real por um mock, muda só uma linha do `app.config.ts`.
- **ISP:** ports pequenos (o catálogo de faixas é separado do envio de scrobbles).
- **Repository Pattern:** toda integração externa passa por um repositório.
- **Facade Pattern:** componentes nunca chamam `HttpClient`. Leem Signals e disparam intenções (`addToQueue`, `submit`, `cancel`).
- **Sem dependência circular core → feature:** o interceptor avisa "sessão expirou" pelo `SessionEvents` (core), e o `AuthFacade` reage.

### 3.3 Decisões técnicas no Angular

| Decisão | Motivo |
|---|---|
| Angular 22, **zoneless** + `OnPush` em tudo | Menos trabalho de change detection, sem o custo do zone.js |
| **Signals** para estado; RxJS para fluxos assíncronos | Signals para estado síncrono e derivado (`computed`); RxJS onde há tempo envolvido (debounce, lotes sequenciais, cancelamento com `takeUntil`) |
| `input()` / `output()` / `@if` / `@for` / `@let` | APIs modernas e type-safe |
| Rotas e páginas **lazy** | O bundle inicial carrega só o essencial |
| `withComponentInputBinding()` | `?authError=` e `?returnUrl=` chegam como inputs da página |
| **CDK Virtual Scroll** na prévia | Mil ou mais linhas sem travar |
| Material 3 com `theme-type: color-scheme` | Tema escuro padrão e claro opcional, trocados só com CSS (`light-dark()`) |
| `PtBrDateAdapter` | O adapter nativo lê "05/01/2025" como 1º de maio; o customizado lê dd/MM/yyyy |
| `CLOCK`, `ID_GENERATOR`, `PAGE_NAVIGATOR` como tokens de DI | Código dependente de tempo, aleatoriedade e navegação fica determinístico nos testes |
| Tipagem estrita + `noUncheckedIndexedAccess` + `strictTemplates` | Pega erros de índice e de template na compilação |

---

## 4. Fluxograma da solução

### 4.1 Login

```mermaid
sequenceDiagram
  actor U as Usuário
  participant A as Angular
  participant B as BFF
  participant L as Last.fm
  U->>A: "Conectar com Last.fm"
  A->>B: GET /api/auth/login?returnUrl=/scrobble
  B->>B: gera state aleatório → cookie vs_oauth_state (10 min)
  B-->>U: 302 last.fm/api/auth/?api_key&cb=/api/auth/callback?state=…
  U->>L: autoriza o app
  L-->>U: 302 /api/auth/callback?state=…&token=…
  U->>B: GET callback
  B->>B: confere state (timing-safe)
  B->>L: auth.getSession(token) + api_sig
  L-->>B: { name, key }
  B->>B: AES-256-GCM(name, sk) → cookie vs_session (httpOnly)
  B-->>U: 302 /scrobble
  A->>B: GET /api/auth/me (APP_INITIALIZER)
  B->>L: user.getInfo
  B-->>A: { name, avatar, playCount } (sem a session key)
```

### 4.2 Criar e enviar scrobbles

```mermaid
flowchart TD
  A[Formulário: artista, música, álbum,<br/>data, hora, quantidade, duração] --> B{Formulário válido?}
  B -- não --> A
  B -- sim --> C[ScrobblePlanner.plan]
  C --> D{Algum erro?<br/>futuro · quantidade · fila cheia}
  D -- sim --> E[Mostra o erro; fila inalterada]
  D -- não --> F[Adiciona N itens à prévia, ordenados<br/>+ avisos: >14 dias, limite diário, sobreposição]
  F --> G[Usuário revisa e remove itens]
  G --> H[Enviar]
  H --> I[Divide pendentes + falhas em lotes de 50]
  I --> J[POST /api/scrobbles]
  J --> K{Resposta}
  K -- 200 --> L[Cada item: aceito / ignorado + motivo]
  K -- "429/503 retryable" --> R[Retry com backoff] --> J
  K -- "401" --> X[Interrompe e redireciona ao login]
  K -- "outro erro" --> M[Lote marcado 'falhou'; segue o próximo]
  L --> N{Código 5?<br/>limite diário}
  N -- sim --> Y[Interrompe; restante fica pendente]
  N -- não --> O{Há mais lotes?}
  M --> O
  O -- sim --> P[Pausa 400 ms] --> J
  O -- não --> Z[Resumo + notificação + registro no histórico]
  Y --> Z
  X --> Z
```

### 4.3 Cálculo dos horários

Com `step = max(duração, 31 s) + intervalo`:

- **Começando em** (data/hora = início da 1ª execução): `tᵢ = âncora + i·step`
- **Terminando em** (data/hora = fim da última): `tᵢ = âncora − (N − i)·step`

O plano é **rejeitado** se `t_último > agora` e **sinalizado** se `t_primeiro < agora − 14 dias`.

---

## 5. Estrutura de pastas

```
vini-scrobbler/
├── server/                          # BFF (Node + Express 5 + TS)
│   ├── src/
│   │   ├── config/env.ts            # leitura e validação das variáveis de ambiente
│   │   ├── contracts/api.contracts.ts   # DTOs compartilhados com o frontend
│   │   ├── http/                    # cookies, validação, middlewares (CSRF, rate limit, erros, logs)
│   │   ├── lastfm/                  # signature, client (retry/timeout), rate-limiter, service, mapper, tipos, erros
│   │   ├── logging/logger.ts        # logs JSON estruturados, com redação de segredos
│   │   ├── routes/                  # auth.routes.ts, scrobble.routes.ts
│   │   ├── session/session-cipher.ts    # cookie de sessão AES-256-GCM
│   │   ├── app.ts                   # composition root do Express
│   │   └── main.ts                  # bootstrap + desligamento gracioso
│   └── test/                        # node:test (unit + integração) + fakes/fake-lastfm.ts
├── src/
│   ├── app/                         # app.ts, app.config.ts (DI root), app.routes.ts
│   ├── core/
│   │   ├── auth/session-events.ts
│   │   ├── browser/browser.tokens.ts    # CLOCK, ID_GENERATOR, PAGE_NAVIGATOR
│   │   ├── config/app-config.ts     # regras configuráveis (lote, limites, retry)
│   │   ├── errors/                  # AppError, toAppError, GlobalErrorHandler
│   │   ├── http/                    # api, logging, error, retry interceptors + HttpContext tokens
│   │   ├── i18n/pt-br-date-adapter.ts
│   │   ├── logging/                 # Logger com sinks plugáveis
│   │   ├── notifications/           # NotificationService (snackbar)
│   │   ├── storage/                 # StorageService versionado
│   │   └── theme/                   # ThemeService (escuro/claro)
│   ├── shared/
│   │   ├── pipes/duration.pipe.ts
│   │   ├── ui/                      # status-badge, empty-state, confirm-dialog
│   │   └── utils/                   # array.utils, time.utils
│   ├── features/
│   │   ├── auth/       { domain, data, application, guards, pages/login }
│   │   ├── scrobbler/  { domain, data, application, components/{scrobble-form, scrobble-preview, submission-progress}, pages }
│   │   └── history/    { domain, data, application, pages }
│   ├── layout/shell/                # toolbar, navegação, menu do usuário, skip link
│   ├── environments/                # environment(.development).ts — sem segredos
│   ├── testing/                     # test-providers, http-testing, lastfm-api.mock
│   ├── index.html · main.ts · styles.scss
├── docs/ARQUITETURA.md
├── proxy.conf.json · jest.config.cjs · eslint.config.mjs · angular.json · tsconfig*.json · package.json
```

---

## 6. Modelo de entidades

```mermaid
classDiagram
  class AuthUser {
    name: string
    realName: string?
    profileUrl: string?
    avatarUrl: string?
    playCount: number?
  }
  class ScrobblePlanRequest {
    artist, track: string
    album, albumArtist: string?
    anchor: Date
    quantity: number
    durationSeconds: number
    gapSeconds: number
    mode: forward | backward
  }
  class ScrobbleItem {
    id: string
    artist, track: string
    album, albumArtist: string?
    timestamp: number  (UNIX s, UTC)
    durationSeconds: number
    status: pending|sending|accepted|ignored|failed
    message: string?
    corrected: boolean
  }
  class ScrobblePlan {
    items: ScrobbleItem[]
    issues: PlanIssue[]
    valid: boolean
  }
  class PlanIssue {
    severity: error | warning
    code: future|too-old|quantity|queue-full|daily-limit|overlap|duplicate-timestamp
    message: string
  }
  class ScrobbleBatchResult {
    accepted, ignored: number
    results: ScrobbleItemResult[]
  }
  class ScrobbleItemResult {
    index: number
    accepted: boolean
    ignoredCode: 0..5
    ignoredMessage: string?
    corrected: boolean
  }
  class HistoryEntry {
    id, createdAt: string
    total, accepted, ignored, failed, notSent: number
    haltReason: string?
    tracks: string[]
    items: HistoryItem[]
    itemsTruncated: boolean
  }
  ScrobblePlanRequest --> ScrobblePlan : ScrobblePlanner.plan()
  ScrobblePlan "1" *-- "*" ScrobbleItem
  ScrobblePlan "1" *-- "*" PlanIssue
  ScrobbleBatchResult "1" *-- "*" ScrobbleItemResult
  ScrobbleItemResult ..> ScrobbleItem : atualiza status
  HistoryEntry "1" *-- "*" HistoryItem
  AuthUser "1" -- "*" HistoryEntry : escopo por conta
```

Os itens são **imutáveis**: toda mudança de status cria um objeto novo, o que combina com Signals e OnPush.

---

## 7. Autenticação e segurança

| Ameaça / requisito | Medida |
|---|---|
| Vazamento do Shared Secret | Só existe no processo do BFF, lido de variável de ambiente; nunca vai para o bundle nem para os logs |
| Roubo da session key (XSS) | Fica num cookie `httpOnly` que o JS não lê. O frontend só conhece o nome e o avatar |
| Cookie forjado ou alterado | AES-256-GCM (criptografado e autenticado), chave derivada por HKDF, expira em 30 dias |
| CSRF | `SameSite=Lax`, header obrigatório `X-Requested-With: vini-scrobbler` e checagem de `Sec-Fetch-Site` nas rotas que alteram estado |
| CSRF no login / troca de conta | Parâmetro `state` aleatório num cookie de curta duração, comparado em tempo constante |
| Open redirect | `returnUrl` aceita só caminhos relativos (`/…`, sem `//`) |
| Sessão revogada no last.fm | Erro 9 → 401 → o BFF limpa o cookie → o interceptor avisa → o `AuthFacade` leva ao login |
| Abuso da API key | Rate limit de entrada por IP e de saída global |
| Clickjacking / sniffing | `X-Frame-Options: DENY`, `nosniff`, CSP restritiva em produção, `Referrer-Policy` |
| Entrada maliciosa | Validação no BFF: tamanho dos textos, timestamps inteiros entre 2002 e agora+5 min, lote de 1 a 50, JSON ≤ 256 KB |
| Logs | JSON estruturado; chaves `sk`, `token`, `api_sig`, `api_key`, `cookie`… são redigidas no BFF e no frontend |

**Interceptors do frontend** (ordem: de fora para dentro):

1. `apiInterceptor`: `withCredentials` e o header anti-CSRF, só para `/api`.
2. `loggingInterceptor`: método, URL sem query, status e latência.
3. `errorInterceptor`: converte o erro em `AppError` e avisa quando a sessão expira.
4. `retryInterceptor`: backoff exponencial com jitter e `Retry-After`. Repete GET em 0/429/502/503/504; repete POST **só** quando o BFF marca `retryable: true`.

O `GlobalErrorHandler` pega o que escapar, registra no log e mostra uma notificação.

---

## 8. Estratégia de testes

| Nível | Ferramenta | O que cobre |
|---|---|---|
| Domínio | Jest | `ScrobblePlanner`: distribuição, modos, mínimo de 30 s, futuro, >14 dias, limite diário, sobreposição |
| Facades e serviços | Jest + fakes | Lotes de 50, ignorados, falha parcial, reenvio, sessão expirada, limite diário, cancelamento, histórico |
| Repositórios / interceptors | `HttpTestingController` com a cadeia real de interceptors | Payloads, headers, 404→null, retry seguro, `AppError`, sessão expirada |
| Componentes e páginas | Angular Testing Library + TestBed (zoneless) | Formulário (validação, autocomplete, preenchimento automático), prévia virtualizada, progresso, páginas, shell, acessibilidade |
| BFF | `node:test` + **FakeLastFm** | Assinatura (vetores conhecidos e UTF-8), cookie, mapper, validação, rate limiter, retry, e o fluxo HTTP completo: login → callback → me → scrobble → erros 9/29 → logout |

**Mock da API do Last.fm:**

- [server/test/fakes/fake-lastfm.ts](../server/test/fakes/fake-lastfm.ts): imita `ws.audioscrobbler.com`, inclusive validando `api_sig`, os códigos de erro e o formato objeto/array das respostas.
- [src/testing/lastfm-api.mock.ts](../src/testing/lastfm-api.mock.ts): fixtures e repositórios fake no contrato do BFF, para os testes do Angular.

A cobertura mínima de **80%** (statements, branches, functions e lines) é verificada pelo `jest.config.cjs` (frontend) e pelo `npm run test:api:coverage` (BFF); os dois falham abaixo disso.

---

## 9. Melhorias futuras recomendadas

1. **Importar listas**: colar texto ou CSV (`Artista - Música`), playlists do Deezer ou YouTube, ou um álbum inteiro via `album.getInfo`. (Playlists do **Spotify** já são suportadas: ver [SPOTIFY-PLAYLIST-SCROBBLER.md](SPOTIFY-PLAYLIST-SCROBBLER.md).)
2. **Editar itens na prévia**: mudar o horário de um item e arrastar para reordenar, recalculando os seguintes.
3. **Histórico sincronizado**: hoje é local (IndexedDB). Poderia ir para um banco (SQLite/Postgres) no BFF, com exportação CSV/JSON.
4. **Fila persistente**: guardar a prévia em `sessionStorage`/IndexedDB para sobreviver a um refresh no meio do envio.
5. **Envio em segundo plano**: fila no servidor (BullMQ/Redis) para lotes muito grandes, retomando de onde parou e respeitando o limite diário ao longo dos dias.
6. **Conferir duplicatas** com `user.getRecentTracks` antes de reenviar itens interrompidos.
7. **"Agora tocando"** com `track.updateNowPlaying` num modo ao vivo.
8. **Vários usuários em produção**: rate limit e sessão em Redis, métricas Prometheus/OpenTelemetry, envio de logs para Sentry (o `LogSink` já está preparado).
9. **E2E** com Playwright, subindo o BFF real ligado ao FakeLastFm (o `createApp` já aceita um `fetchFn` injetado).
10. **i18n** (`@angular/localize`) para inglês, **PWA** para instalar no celular e **Docker** + CI (GitHub Actions rodando `test:all` e `build`).
