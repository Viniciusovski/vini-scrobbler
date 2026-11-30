# vini_scrobbler

Scrobbles manuais **em massa** para o Last.fm. Você informa a faixa, a data/hora e **quantas vezes** ela foi ouvida; o app calcula os horários de cada execução, mostra uma prévia editável e envia tudo ao Last.fm em lotes, com progresso e resultado por item.

```
Artista: Metallica · Música: Nothing Else Matters · Álbum: Metallica
Data/Hora: 01/01/2025 20:00 · Quantidade: 5
→ 20:00, 20:06, 20:12, 20:19, 20:25  (espaçados pela duração real da faixa: 6:28)
```

- **Frontend:** Angular 20 (standalone, zoneless, Signals, OnPush), Angular Material 3 (tema escuro por padrão), RxJS
- **BFF:** Node.js + Express 5 + TypeScript. Guarda o *Shared Secret*, assina as chamadas e mantém a sessão em cookie `httpOnly` criptografado
- **Testes:** Jasmine + Karma (frontend) e `node:test` (BFF), com um mock da API do Last.fm. Cobertura mínima de 80% verificada pelo Karma

A arquitetura, o fluxograma, o modelo de dados e as decisões técnicas estão em [docs/ARQUITETURA.md](docs/ARQUITETURA.md).

---

## Pré-requisitos

| Ferramenta | Versão |
|---|---|
| Node.js | 20.19+ (testado com 22.12) |
| npm | 10+ |
| Google Chrome | qualquer versão recente (para `ng test`) |
| Conta de API do Last.fm | https://www.last.fm/api/account/create |

Ao criar a conta de API no Last.fm, o campo **Callback URL** pode ficar em branco: o app envia o callback em cada login (`cb=`).

## Credenciais: variáveis de ambiente

As credenciais **não ficam no código** e **não vão para o bundle do navegador**. Só o servidor (BFF) as lê, do ambiente do sistema operacional.

| Variável | Obrigatória | Descrição |
|---|---|---|
| `LASTFM_API_KEY` | ✅ | "API key" da sua conta de API |
| `LASTFM_SHARED_SECRET` | ✅ | "Shared secret" da sua conta de API |
| `SESSION_SECRET` | – | Chave para criptografar o cookie de sessão. Se ausente, é derivada do Shared Secret |
| `APP_BASE_URL` | – | URL pública do app. Padrão: `http://localhost:4200` em dev, `http://localhost:PORT` em produção |
| `PORT` | – | Porta do BFF (padrão `3000`) |
| `LOG_LEVEL` | – | `debug` \| `info` \| `warn` \| `error` (padrão `info`) |
| `LASTFM_MAX_RPS` | – | Teto de requisições por segundo ao Last.fm (padrão `4`) |

### Windows (permanente, para o seu usuário)

```powershell
setx LASTFM_API_KEY "sua-api-key"
setx LASTFM_SHARED_SECRET "seu-shared-secret"
```

> `setx` só vale para terminais abertos **depois** do comando. Feche e reabra o terminal (ou o VS Code).

Para conferir: `echo $env:LASTFM_API_KEY` (PowerShell) ou `echo %LASTFM_API_KEY%` (CMD).

### Linux / macOS

```bash
export LASTFM_API_KEY="sua-api-key"
export LASTFM_SHARED_SECRET="seu-shared-secret"
```

Se alguma variável obrigatória faltar, o servidor não sobe e mostra qual variável definir.

## Instalação

```bash
npm install
```

## Executando em desenvolvimento

```bash
npm start
```

Esse comando sobe dois processos:

- **api** – BFF em `http://localhost:3000` (recarrega a cada alteração)
- **web** – Angular em `http://localhost:4200`, com `/api` redirecionado ao BFF (`proxy.conf.json`)

Abra **http://localhost:4200** e clique em **Conectar com Last.fm**.

Também dá para subir cada parte separadamente: `npm run start:api` e `npm run start:web`.

## Build e execução em produção

```bash
npm run build        # Angular → dist/vini-scrobbler/browser ; BFF → server/dist
npm run start:prod   # BFF serve a API e o frontend na mesma origem (porta 3000)
```

Atrás de HTTPS, defina `APP_BASE_URL=https://seu-dominio`. O cookie de sessão recebe `Secure` automaticamente.

## Testes

| Comando | O que roda |
|---|---|
| `npm test` | Testes do Angular em modo watch (Chrome) |
| `npm run test:ci` | Testes do Angular uma vez, Chrome headless, **com cobertura** (falha abaixo de 80%) |
| `npm run test:api` | Testes unitários e de integração do BFF contra o Last.fm simulado |
| `npm run test:all` | Os dois acima |
| `npm run typecheck` | Checagem de tipos do frontend e do BFF |

Relatório de cobertura: `coverage/vini-scrobbler/index.html`.

Última execução: **122 testes de frontend e 43 do BFF passando**. Cobertura do frontend: 97,7% statements · 93,8% branches · 97,4% functions · 98,8% lines.

## Como usar

1. **Conecte** sua conta: você é levado ao last.fm, autoriza e volta já logado.
2. Digite a **música** (há autocomplete). O app busca no Last.fm a **duração** e o **álbum**, e você pode editar os dois.
3. Escolha **data, hora e quantidade**:
   - **Começando em**: a data/hora é o início da primeira execução.
   - **Terminando em**: a data/hora é o fim da última execução. O botão **Acabei de ouvir** usa o momento atual.
4. Clique em **Adicionar Scrobbles**. Os horários aparecem na **prévia**. Dá para adicionar várias faixas e remover itens.
5. Clique em **Enviar**. O progresso aparece em tempo real, cada item mostra se foi aceito, ignorado (com o motivo do Last.fm) ou falhou. Itens com falha podem ser reenviados.
6. Cada envio fica salvo no **Histórico** deste navegador.

## Scripts

| Script | Descrição |
|---|---|
| `start` | BFF + Angular em modo dev |
| `start:web` / `start:api` | Cada parte separada |
| `build` / `build:api` | Build de produção |
| `start:prod` | Sobe o build de produção |
| `test`, `test:ci`, `test:api`, `test:all` | Testes |
| `typecheck` | Checagem de tipos |

## Solução de problemas

| Sintoma | Causa provável |
|---|---|
| `Missing environment variable LASTFM_API_KEY` | Variável não definida, ou terminal aberto antes do `setx` |
| Login volta com "token inválido" | API key e Shared Secret não pertencem à mesma conta de API |
| "Falha de configuração da integração com o Last.fm" | Last.fm respondeu erro 10/13/26 (API key inválida, assinatura inválida ou key suspensa) |
| Itens "Data muito antiga para o Last.fm" | O Last.fm ignora scrobbles antigos demais (código 3). O app avisa quando o plano passa de 14 dias |
| Envio para com "Limite diário" | O Last.fm aceita cerca de 2.800 scrobbles por dia. Os itens restantes ficam pendentes para enviar depois |
