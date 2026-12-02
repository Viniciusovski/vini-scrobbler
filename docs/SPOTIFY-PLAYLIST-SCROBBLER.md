# Spotify Playlist Scrobbler

Gera scrobbles no Last.fm a partir de uma playlist do Spotify. O usuário conecta a conta Spotify (vinculada à conta Last.fm já logada), escolhe uma playlist, seleciona as músicas, define quantas vezes a seleção foi ouvida, revisa a prévia completa e envia.

```
Playlist: 10 músicas · Repetições: 5
→ 10 × 5 = 50 scrobbles, em sequência, cada um com a duração real da faixa,
  terminando agora (ou na data/hora escolhida)
```

Complementa o documento geral [ARQUITETURA.md](ARQUITETURA.md).

---

## 1. Análise da documentação do Spotify

Fontes lidas: *Getting started*, *Authorization Code Flow*, *Refreshing tokens*, *Redirect URIs*, *Scopes*, *Rate limits*, *API calls*, *Quota modes*, as referências de `GET /me`, `GET /me/playlists`, `GET /playlists/{id}`, `GET /playlists/{id}/items` e `GET /playlists/{id}/tracks` (obsoleto), o guia de migração de fevereiro de 2026 e os changelogs de março, maio e julho de 2026.

### 1.1 Autorização (OAuth 2.0 Authorization Code)

| Etapa | Detalhe |
|---|---|
| Consentimento | `GET https://accounts.spotify.com/authorize` com `client_id`, `response_type=code`, `redirect_uri` (idêntica à cadastrada), `scope` e `state` |
| Troca do código | `POST https://accounts.spotify.com/api/token`, `application/x-www-form-urlencoded`, `grant_type=authorization_code`, `code`, `redirect_uri` e header `Authorization: Basic base64(client_id:client_secret)` |
| Resposta | `access_token` (Bearer, **1 hora**), `refresh_token`, `expires_in`, `scope` |
| Renovação | Mesmo endpoint, `grant_type=refresh_token`. **O refresh token só às vezes é rotacionado**: "quando não vier, continue usando o atual" |
| Validade do refresh token | ~6 meses para apps do Developer Dashboard. Renovar não estende o prazo. `invalid_grant` → refazer o consentimento |

### 1.2 Redirect URI (regra em vigor desde 2025)

- HTTPS obrigatório, **exceto** em endereço de loopback.
- **`localhost` não é aceito.** É preciso usar o IP explícito: `http://127.0.0.1:PORTA` ou `http://[::1]:PORTA`.

Por isso o app agora roda em **`http://127.0.0.1:4200`** em desenvolvimento.

### 1.3 Escopos usados

| Escopo | Para quê |
|---|---|
| `playlist-read-private` | Listar e ler playlists privadas (`/me/playlists`, `/playlists/{id}`, `/playlists/{id}/items`) |
| `playlist-read-collaborative` | Incluir playlists colaborativas na listagem |
| `user-read-private` | Perfil básico do usuário (vínculo da conta) |

Acesso **somente leitura**. Nenhum escopo de escrita é pedido.

### 1.4 Endpoints

| Endpoint | Paginação | Observações |
|---|---|---|
| `GET /me` | – | Em Development Mode não devolve mais e-mail, país, produto etc.; o app usa só `id`, `display_name`, `images`, `external_urls` |
| `GET /me/playlists` | `limit` ≤ **50**, `offset` | Playlists criadas **ou seguidas**. Contagem em `items.total` (o antigo `tracks.total` está obsoleto) |
| `GET /playlists/{id}` | – | `fields` reduz o payload. `items` só vem para playlists próprias/colaborativas |
| `GET /playlists/{id}/items` | `limit` ≤ **50**, `offset` | Substitui `/tracks` (removido para apps em Development Mode). Cada entrada traz a mídia em `item` (antes `track`), que pode ser `null` (faixa indisponível) ou um `episode` |

### 1.5 Restrições de 2026 para apps em **Development Mode**

> Todo app novo começa nesse modo. O *Extended Quota* exige empresa com mais de 250 mil usuários ativos por mês.

- **Só é possível ler as músicas de playlists que o usuário criou ou nas quais colabora.** Para as demais, `/items` responde **403**. O app explica isso ao usuário: o erro `spotify_playlist_forbidden` sugere copiar as faixas para uma playlist própria.
- Até **5 usuários** por app, cadastrados em *Dashboard → app → Settings → User Management*. Contas fora da lista recebem **403**, e o app mostra o motivo (`not_allowlisted`).
- O **dono do app precisa ter Spotify Premium**. Se a assinatura cair, o app para de funcionar.

### 1.6 Rate limit e erros

- Limite calculado numa **janela móvel de 30 s**, sem valor publicado. O 429 traz `Retry-After` em segundos.
- Erros da Web API: `{ "error": { "status", "message" } }`. Erros OAuth: `{ "error", "error_description" }`.
- Recomendação oficial seguida: guardar o `snapshot_id` para não baixar de novo uma playlist que não mudou (o app mantém a seleção quando o snapshot é o mesmo).

### 1.7 Regras do Last.fm que limitam o recurso

As páginas `last.fm/api/*` recusam leitura automatizada (HTTP 402). As regras abaixo vêm da implementação já validada em produção no app (ver [ARQUITETURA.md §1](ARQUITETURA.md)):

- `track.scrobble`: **até 50 itens por requisição**, POST assinado (`api_sig`) com `sk`.
- Timestamp = início da execução, UNIX UTC. Itens no **futuro** (código 4) ou com **mais de ~14 dias** (código 3) são ignorados.
- **~2.800 scrobbles por dia**. Acima disso vem o código 5, e o envio é interrompido.
- Faixas com **30 s ou menos** não contam.
- Erros temporários **11, 16 e 29** são seguros para repetir; o erro **9** indica sessão revogada.

> **Uso responsável.** Scrobbles devem representar o que você de fato ouviu. Gerar reproduções que não aconteceram pode contrariar os termos de uso do Last.fm e distorcer suas estatísticas. A ferramenta é para registrar audições reais que não foram scrobbladas (outro dispositivo, modo offline etc.).

---

## 2. Arquitetura

```mermaid
flowchart LR
  subgraph Browser[Navegador · Angular 22]
    PAGE[SpotifyPlaylistPage<br/>stepper] --> FAC[SpotifyPlaylistFacade]
    FAC --> AUTH[SpotifyAuthService]
    FAC --> PLS[SpotifyPlaylistService<br/>cache LRU + TTL]
    FAC --> PLAN[PlaylistScrobblePlanner<br/>domínio puro]
    FAC --> ENG[LastFmScrobbleService<br/>fila · lotes · retry]
    FAC --> HIST[HistoryFacade → IndexedDB]
    AUTH & PLS --> REPO[HttpSpotifyRepository]
    ENG --> SREPO[HttpScrobbleRepository]
  end
  subgraph BFF[BFF · Node + Express]
    SR[/api/spotify/*/] --> SS[SpotifyService] --> SAPI[SpotifyApiClient<br/>retry · Retry-After · timeout]
    SR --> SAUTH[SpotifyAuthClient<br/>code ↔ tokens · refresh]
    SR --> SC[SpotifySessionCipher<br/>cookie AES-256-GCM]
    LR[/api/scrobbles/] --> LFM[LastFmService → LastFmClient<br/>assinatura · rate limit · retry]
  end
  REPO -- "cookies httpOnly" --> SR
  SREPO --> LR
  SAPI --> SPAPI[(api.spotify.com)]
  SAUTH --> SPACC[(accounts.spotify.com)]
  LFM --> LASTFM[(ws.audioscrobbler.com)]
```

### 2.1 Decisões arquiteturais

| Decisão | Alternativa considerada | Justificativa |
|---|---|---|
| **Authorization Code com client secret no BFF** | PKCE no navegador | O BFF já existe e já guarda segredos. Com ele, o `client_secret`, o access token e o refresh token **nunca chegam ao JavaScript**, e um XSS não consegue roubá-los. O refresh acontece no servidor, de forma transparente |
| **Tokens em cookie `httpOnly` criptografado** (`vs_spotify`, `Path=/api`, AES-256-GCM, chave HKDF própria) | localStorage / IndexedDB | Armazenamento no navegador é legível por qualquer script injetado. O cookie é selado, não pode ser forjado, só trafega para `/api` e mantém o servidor *stateless* (sem banco de sessões) |
| **Vínculo das contas pelo campo `owner`** do cookie (usuário Last.fm) | Tabela de usuários | Sem banco. Se outra conta Last.fm entrar no mesmo navegador, a conexão Spotify da anterior é ignorada. O logout do Last.fm também desvincula o Spotify |
| **Refresh deduplicado** (`SpotifyTokenRefresher`) | Um refresh por requisição | Requisições simultâneas com o mesmo token vencendo compartilham uma única chamada, já que o Spotify pode rotacionar o refresh token |
| **Motor de envio compartilhado** (`LastFmScrobbleService`) | Duplicar o loop de envio na nova feature | O scrobbler manual e o de playlists usam a mesma fila, ritmo, retry e regras de interrupção (DRY, SRP). O `ScrobblerFacade` foi refatorado para usá-lo sem mudar o comportamento |
| **Histórico em IndexedDB** com fallback para localStorage | Continuar só com localStorage | Uma execução de playlist pode ter ~2.800 itens; o localStorage tem ~5 MB, é síncrono e só guarda texto. O histórico antigo é migrado automaticamente na primeira leitura |
| **Planejador como domínio puro** | Calcular horários no componente | Regras de timestamp (RN12) testáveis sem UI e sem HTTP |
| **`fields` nas chamadas ao Spotify** e leitura de **todas as páginas** (50 itens cada) | Limitar a 100 músicas | Sem limite de negócio; só um teto técnico de 20 mil itens contra laços infinitos. A lista de músicas é paginada (50 por página) para manter o DOM leve |
| **Estrutura de pastas `domain / data / application / components / pages`** | `models / repositories / services / facades` sugerido | Mantém a convenção já usada pelas outras features (consistência). O mapeamento é direto: models → `domain`, repositories → `data` (+ porta em `domain`), services e facades → `application` |

### 2.2 Camadas da feature

| Camada | Arquivos | Papel |
|---|---|---|
| domain | `spotify.models.ts`, `spotify.repository.ts` (porta), `playlist-reference.ts`, `playlist-scrobble-planner.ts` | Modelos, contrato e regras puras |
| data | `http-spotify.repository.ts` | Adapter HTTP para o BFF |
| application | `spotify-auth.service.ts` (**SpotifyAuthService**), `spotify-playlist.service.ts` (**SpotifyPlaylistService**), `spotify-playlist.facade.ts` | Estado em Signals, cache, orquestração |
| components | `spotify-connect-card`, `playlist-picker`, `track-selection`, `playlist-options` | Apresentação (só `input()`/`output()`, OnPush) |
| pages | `spotify-playlist.page.*` | Container com `mat-stepper` |
| reuso | `LastFmScrobbleService`, `ScrobblePreviewComponent`, `SubmissionProgressComponent`, `HistoryFacade`, `SkeletonComponent` | Compartilhados com as outras features |

---

## 3. Fluxograma da funcionalidade

```mermaid
flowchart TD
  A[Usuário logado no Last.fm abre /spotify] --> B{Spotify conectado?}
  B -- não --> C[Conectar Spotify → OAuth] --> B
  B -- servidor sem credenciais --> X[Explica como configurar SPOTIFY_CLIENT_ID/SECRET]
  B -- sim --> D[Lista playlists — páginas de 50<br/>ou cola link / URI / ID]
  D --> E[Carrega playlist: metadados + todos os itens, páginas de 50]
  E -- 403 --> E1[Explica: só playlists próprias/colaborativas]
  E -- 404 --> E2[Playlist não encontrada]
  E --> G[Seleção de músicas RN05 · lista paginada de 50]
  G --> H[Repetições RN06 + horário:<br/>terminando agora / terminando em / começando em]
  H --> I[Estimativa ao vivo: N músicas × R = total RN08]
  I --> J{Plano válido? RN09 · RN12}
  J -- não --> H
  J -- sim --> K[Gerar prévia completa RN07]
  K --> L[Confirmação em diálogo]
  L --> M[Revalida timestamps e limites agora]
  M -- inválido --> H
  M --> N[Fila: lotes de 50, pausa entre lotes RN10]
  N --> O{Resultado do lote}
  O -- erro temporário --> P[Retry com backoff / Retry-After RN11] --> N
  O -- sessão expirada / limite diário --> Q[Interrompe · restante fica pendente]
  O -- ok --> R[Progresso em tempo real RN13]
  R --> N
  N -- cancelar --> S[Para após o lote atual RN14]
  Q & R & S --> T[Registra no histórico RN15]
```

---

## 4. Fluxo de autenticação Spotify

```mermaid
sequenceDiagram
  autonumber
  participant U as Navegador (SPA)
  participant B as BFF /api/spotify
  participant A as accounts.spotify.com
  participant W as api.spotify.com
  U->>B: GET /login?returnUrl=/spotify (cookie vs_session do Last.fm)
  B-->>U: 302 para /authorize + Set-Cookie vs_spotify_state (state, 10 min)
  U->>A: Consentimento (escopos de leitura)
  A-->>U: 302 /api/spotify/callback?code&state
  U->>B: GET /callback (cookies vs_session + vs_spotify_state)
  B->>B: Confere state (tempo constante) e sessão Last.fm
  B->>A: POST /api/token (Basic client_id:secret, code)
  A-->>B: access_token (1 h) + refresh_token
  B->>W: GET /me (403 → conta fora da allowlist)
  B-->>U: 302 /spotify?spotifyStatus=connected + Set-Cookie vs_spotify (selado, owner = usuário Last.fm)
  Note over U,B: Chamadas seguintes
  U->>B: GET /playlists (cookie vs_spotify)
  alt token vence em < 60 s
    B->>A: POST /api/token (grant_type=refresh_token), deduplicado
    A-->>B: novo access_token (+ refresh_token opcional)
    B-->>U: Set-Cookie vs_spotify rotacionado
  end
  B->>W: GET /me/playlists (Bearer)
  W-->>B: página
  B-->>U: JSON normalizado (sem tokens)
```

Quando o grant é revogado (`invalid_grant` no refresh ou 401 da Web API), o BFF apaga o cookie e responde `401 spotify_unauthenticated`. O frontend volta ao passo "Conectar" **sem** deslogar do Last.fm: o `errorInterceptor` ignora 401 com códigos `spotify_*`.

---

## 5. Estrutura de pastas (novos arquivos em destaque)

```
server/src/
├── config/env.ts                    # + SpotifyConfig, validação de redirect URI (sem localhost, HTTPS, mesma origem)
├── contracts/api.contracts.ts       # + DTOs Spotify
├── routes/spotify.routes.ts         # ★ /status /login /callback /logout /playlists /playlists/:id
├── session/sealed-box.ts            # ★ AES-256-GCM genérico (chave por finalidade)
└── spotify/                         # ★
    ├── spotify-auth.client.ts       #   OAuth: authorize URL, code → tokens, refresh
    ├── spotify-api.client.ts        #   Web API: bearer, timeout, retry, Retry-After
    ├── spotify-session.ts           #   cookie selado + refresher deduplicado
    ├── spotify.service.ts           #   casos de uso (perfil, listagem, playlist completa)
    ├── spotify.mapper.ts · spotify.types.ts · spotify-error.ts
server/test/
├── spotify.spec.ts                  # ★ unidade + integração HTTP
└── fakes/fake-spotify.ts            # ★ accounts + Web API simulados

src/
├── features/
│   ├── spotify-playlist/            # ★
│   │   ├── domain/        spotify.models · spotify.repository · playlist-reference · playlist-scrobble-planner
│   │   ├── data/          http-spotify.repository
│   │   ├── application/   spotify-auth.service · spotify-playlist.service · spotify-playlist.facade
│   │   ├── components/    spotify-connect-card · playlist-picker · track-selection · playlist-options
│   │   └── pages/         spotify-playlist.page
│   ├── scrobbler/
│   │   ├── application/lastfm-scrobble.service.ts   # ★ motor de envio compartilhado
│   │   └── domain/submission.models.ts             # ★ eventos, progresso, resumo
│   └── history/data/indexed-db-history.repository.ts  # ★
├── shared/ui/skeleton/                              # ★
├── layout/shell/                                    # menu lateral (mat-sidenav) responsivo
└── testing/spotify-api.mock.ts                      # ★ fixtures + repositório fake
```

---

## 6. Modelagem dos dados

```mermaid
classDiagram
  class SpotifyConnection { configured: boolean; connected: boolean; profile: SpotifyProfile? }
  class SpotifyProfile { id; displayName; imageUrl?; profileUrl? }
  class PlaylistSummary { id; name; imageUrl?; owner; trackCount?; isOwner; collaborative; public?; snapshotId }
  class PlaylistPage { items[]; total; offset; limit; nextOffset? }
  class PlaylistDetails { id; name; description?; owner; snapshotId; totalItems; tracks[]; itemLimit; truncated; skipped }
  class PlaylistTrack { position; id?; name; artists[]; album?; albumArtist?; durationMs; imageUrl?; isLocal; explicit }
  class PlaylistScrobbleOptions { repetitions; mode: end-now|end-at|start-at; anchor?; gapSeconds }
  class PlaylistScrobblePlan { items: ScrobbleItem[]; issues: PlanIssue[]; valid; stats }
  class ScrobbleItem { id; artist; track; album?; albumArtist?; timestamp; durationSeconds; status; message?; corrected }
  class HistoryEntry { id; createdAt; source: manual|spotify-playlist; label?; total; accepted; ignored; failed; notSent; haltReason?; items[] }
  PlaylistPage o-- PlaylistSummary
  PlaylistDetails o-- PlaylistTrack
  PlaylistScrobblePlan o-- ScrobbleItem
  HistoryEntry o-- HistoryItem
```

| Dado | Onde fica | Formato |
|---|---|---|
| Sessão Last.fm | Cookie `vs_session` (`httpOnly`, `Path=/`, 30 dias) | `{ name, sk, iat }` selado |
| Sessão Spotify | Cookie `vs_spotify` (`httpOnly`, `Path=/api`, 180 dias) | `{ owner, profile, accessToken, refreshToken, expiresAt, scope, iat }` selado |
| `state` do OAuth | Cookie `vs_spotify_state` (`Path=/api/spotify`, 10 min) | `state\|returnUrl` |
| Histórico | IndexedDB `vini_scrobbler` → store `history`, chave `owner` | `{ owner, entries: HistoryEntry[] }` (até 100 execuções × 3.000 itens) |
| Preferências | localStorage `vini_scrobbler:spotify-playlist:settings` (versão 1) | `{ repetitions, mode, gapSeconds }`. A data/hora **não** é salva, porque uma data antiga cairia fora da janela de 14 dias |
| Tema | localStorage `vini_scrobbler:theme` | `dark` / `light` |

---

## 7. Regras de negócio → implementação

| Regra | Onde |
|---|---|
| RN01 só playlists acessíveis | O BFF usa o token do próprio usuário; 403/404 viram erros explicados (`spotify_playlist_forbidden`, `spotify_not_found`) |
| RN02 públicas e privadas | Escopos `playlist-read-private` + `playlist-read-collaborative` |
| RN03 tamanho da playlist | **Sem limite** (alterado a pedido). O BFF lê todas as páginas; `PLAYLIST_ITEM_LIMIT` (20 mil) é só um teto técnico. O total de scrobbles continua limitado pelo teto diário do Last.fm |
| RN04 aviso | Só aparece se a playlist passar do teto técnico (`PlaylistDetails.truncated` → `limitWarning`) |
| RN05 seleção manual | `toggleTrack` / `selectAll` / `clearSelection` + filtro na lista |
| RN06 repetições | `PlaylistOptionsComponent` (1–50, configurável) |
| RN07 prévia completa | `generatePreview()` → `ScrobblePreviewComponent` (virtual scroll); itens podem ser removidos |
| RN08 total | Estimativa ao vivo (`facade.estimate`) e cartões de resumo na prévia |
| RN09 limites do Last.fm | Planejador (limite diário, janela de 14 dias) e `LastFmScrobbleService.validate()` logo antes do envio |
| RN10 fila | `LastFmScrobbleService.submit`: lotes ≤ 50 em sequência (`concatMap`) com pausa entre lotes; no BFF, `RateLimiter` global (4 req/s) |
| RN11 retry | 1º nível: `retryInterceptor` (HTTP). 2º nível: retry do lote com backoff exponencial ou `Retry-After`, até `batchRetries`. No BFF: retry de códigos 11/16/29 e de 5xx/429 curtos do Spotify |
| RN12 timestamps válidos | Planejador bloqueia futuro e > 14 dias (com margem de 30 min); revalidação no envio; validação final no BFF |
| RN13 progresso | `SubmissionProgressComponent` alimentado por eventos `sending` / `retrying` / `settled` |
| RN14 cancelamento | `cancel()` → `takeUntil`; itens não enviados ficam pendentes, e os interrompidos recebem aviso para conferir no Last.fm |
| RN15 histórico | `HistoryFacade.record({ source: 'spotify-playlist', label })`; exibido na aba **Histórico de scrobbles** do Scrobbler (paginada, com **Limpar**). A antiga página `/history` redireciona para essa aba |

---

## 8. Estratégia global de erros

| Situação | BFF | Frontend |
|---|---|---|
| Falha de autenticação Spotify / grant revogado | Apaga `vs_spotify`; `401 spotify_unauthenticated` | Volta ao passo "Conectar", **sem** sair do Last.fm |
| Token expirado | Refresh automático antes da chamada (janela de 60 s) | Transparente |
| Playlist não encontrada | `404 spotify_not_found` | Mensagem no passo "Músicas" + "Escolher outra playlist" |
| Playlist sem permissão | `403 spotify_playlist_forbidden` (Development Mode) | Explica a restrição e sugere copiar para uma playlist própria |
| Conta fora da allowlist | Callback → `?spotifyError=not_allowlisted` | Explica o *User Management* do Dashboard |
| Limites da API Spotify | Espera `Retry-After` ≤ 5 s; acima disso devolve `429` + `Retry-After` | `retryInterceptor` respeita o `Retry-After` |
| Spotify não configurado | `501 spotify_not_configured` (não é repetido) | Cartão explicando as variáveis |
| Erros Last.fm | Mapeados por código (`lastfm_auth`, `lastfm_rate-limit`...) | Itens marcados como falha/ignorado com o motivo; interrupção em 401/500/limite diário |
| Erros de rede | `503` retryable | Retry HTTP + retry de lote; mensagem amigável |
| Qualquer outro | `500 internal_error` com log estruturado | `GlobalErrorHandler` + snackbar |

---

## 9. Performance

- **Lazy loading / code splitting:** a página é um chunk próprio (`spotify-playlist-page`, cerca de 28 kB transferidos).
- **OnPush + Signals + zoneless** em todos os componentes; estado derivado com `computed`.
- **Cache de playlists** (`SpotifyPlaylistService`): LRU de 20 itens com TTL de 5 min; requisições concorrentes compartilham o mesmo `shareReplay`; falhas não entram no cache.
- **Concorrência RxJS:** `switchMap` cancela o carregamento anterior ao abrir outra playlist; `concatMap` garante lotes sequenciais; `takeWhile` para a fila ao interromper; `takeUntil` cancela.
- **Paginação do Spotify:** `limit=50` com "Carregar mais"; `fields` reduz o payload.
- **Virtual scroll** na prévia (até 2.800 linhas).
- **Skeleton loading** no cartão de conexão, na lista de playlists, nas músicas e no histórico.

---

## 10. Testes

| Suíte | Ferramenta | Destaques |
|---|---|---|
| `server/test/spotify.spec.ts` | `node:test` + `FakeSpotify` | Configuração (localhost, HTTPS, origem), SealedBox (separação de chaves), OAuth (Basic auth, `invalid_grant`, `invalid_client`, rotação opcional), Web API (Retry-After curto/longo, backoff, rede), mapper (episódios, itens nulos, arquivos locais), leitura de todas as páginas e teto técnico, 403 explicado, refresh deduplicado, fluxo HTTP completo (login → callback → status → playlists → refresh → revogação → logout) |
| `domain.spec.ts` | Jest | Parser de links (`intl-pt`, URI, ID) e planejador: 10 × 5 = 50, durações reais, modos de horário, futuro, 14 dias, limite diário, faixas ≤ 30 s |
| `application.spec.ts` | Jest + fakes | `SpotifyAuthService`, `SpotifyPlaylistService` (cache, TTL, LRU, falhas) e `SpotifyPlaylistFacade` (RN03 a RN15, cancelamento, revalidação, `switchMap`) |
| `lastfm-scrobble.service.spec.ts` | Jest | Lotes, ignorados, retry com `Retry-After`, desistência, interrupções, validação |
| `http-spotify.repository.spec.ts` | `HttpTestingController` + interceptors reais | Contrato HTTP; **401 do Spotify não expira a sessão Last.fm**; 501 não é repetido |
| `components.spec.ts` / `spotify-playlist.page.spec.ts` | **Angular Testing Library** + `user-event` | Interações reais por papel/rótulo acessível; fluxo completo da página até o envio |
| `history.spec.ts` | Jest + `fake-indexeddb` | IndexedDB, migração do localStorage, fallback, corrida entre carregamento e gravação |

Mocks completos: [server/test/fakes/fake-spotify.ts](../server/test/fakes/fake-spotify.ts) (servidor) e [src/testing/spotify-api.mock.ts](../src/testing/spotify-api.mock.ts) (cliente).

---

## 11. Melhorias futuras

1. **Playlists que passam do limite diário** divididas em execuções agendadas em dias seguidos, com fila persistente no servidor.
2. **Ordem aleatória** (*shuffle*) e intervalos variáveis entre faixas, para uma linha do tempo mais natural.
3. **Conferir duplicatas** com `user.getRecentTracks` antes de enviar.
4. **Correção de metadados** com `track.getCorrection` / `track.getInfo` do Last.fm antes de gerar a prévia.
5. **Histórico de reproduções reais do Spotify** (`GET /me/player/recently-played`, escopo `user-read-recently-played`) como fonte alternativa, mais fiel que repetir playlists.
6. **ETag / `If-None-Match`** e cache por `snapshot_id` no BFF, conforme recomendado pelo Spotify.
7. **Revogação explícita** no Spotify ao desconectar (hoje o token é apenas esquecido; a revogação definitiva é feita pelo usuário em spotify.com/account/apps).
8. **Edição de horário** de itens individuais na prévia.
