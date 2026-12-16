# sf-regressao

Testes de regressão de interface (Playwright) para a sandbox Salesforce, disparados automaticamente pelo Flosum depois de cada deploy.

```
Deploy no Flosum (sandbox QA)
   → passo de Webhook chama o servidor
   → servidor autentica (JWT), roda o Playwright e limpa a massa de teste
   → responde 200 (passou) ou 500 (falhou) → Flosum segue ou bloqueia
   → relatório com prints/vídeo/trace + aviso no canal da equipe
Toda noite: suíte completa no mesmo servidor.
```

## Estrutura

| Pasta/arquivo | O que é |
|---|---|
| `lib/lightning.js` | Helpers do Lightning: abrir formulário, texto, lookup, picklist, data, salvar, toast, ID do registro, fase pelo Path |
| `lib/sfapi.js` | Massa de dados pela API (criar, buscar, atualizar, excluir, consultar) |
| `lib/org.js` | Conexão pela Salesforce CLI e trava de segurança: **só roda em sandbox** |
| `scripts/global-setup.js` | Entra no Lightning sem login/MFA e salva a sessão |
| `scripts/cleanup.js` | Apaga registros `REG-AUTO` que sobraram |
| `tests/smoke/` | Testes rápidos (tag `@smoke`), rodam a cada deploy |
| `tests/regressao/` | Fluxos de negócio (ex.: Oportunidade) |
| `webhook/server.js` | Servidor chamado pelo Flosum + execução noturna + avisos |
| `Dockerfile`, `docker-compose.yml` | Para subir tudo num servidor |

---

## Passo 1: usuário de integração na sandbox

1. Crie um usuário só para os testes (ex.: `integracao.qa@empresa.com.qa`).
2. Dê a ele um perfil/conjunto de permissões com acesso aos objetos testados.
3. **Fixe idioma e localidade** (ex.: Português (Brasil)). Rótulos e formato de data dependem disso. Use os mesmos valores em `SF_LANG` e `SF_LOCALE`.

## Passo 2: certificado e app de integração (JWT)

Gere a chave e o certificado:
```bash
mkdir -p secrets
openssl req -x509 -newkey rsa:2048 -nodes -days 730 \
  -keyout secrets/server.key -out secrets/server.crt -subj "/CN=sf-regressao"
```

Na sandbox, em Setup, crie um **External Client App** (ou Connected App, se a org ainda permitir criar):
- OAuth ativado, callback `http://localhost:1717/OAuthRedirect`
- Escopos: `api`, `web`, `refresh_token`
- Fluxo **JWT Bearer** ativado, com upload do `server.crt`
- Política: usuários pré-autorizados pelo admin; atribua o perfil ou conjunto de permissões do usuário de integração
- Copie a **Consumer Key**

Teste na sua máquina:
```bash
sf org login jwt --client-id <CONSUMER_KEY> --jwt-key-file secrets/server.key \
  --username integracao.qa@empresa.com.qa --instance-url https://test.salesforce.com --alias qa
```

## Passo 3: rodar localmente

```bash
npm install
npx playwright install chromium
cp .env.example .env        # ajuste SF_ORG, SF_LANG (en/pt), SF_LOCALE (pt-BR) e WEBHOOK_TOKEN
npm run test:smoke          # só @smoke
npm test                    # tudo
npm run test:headed         # vendo o navegador, para depurar
npm run report              # abre o relatório
```
Outra org: `SF_ORG=minha-sandbox npm test` (PowerShell: `$env:SF_ORG="minha-sandbox"; npm test`).

### Testando rápido num Trailhead Playground (com o App Oficina de demo)

```bash
# 1. Autenticar no Trailhead Playground (Developer Edition usa login.salesforce.com)
sf org login web --alias qa --instance-url https://login.salesforce.com --set-default

# 2. (Opcional) Subir o App Oficina (Carro__c, Ordem_de_Servico__c, Item_OS__c e Validation Rules)
cd oficina-app-sf
sf project deploy start --source-dir force-app --target-org qa
sf org assign permset --name Oficina_Acesso --target-org qa
cd ..

# 3. Rodar a suíte completa
npm test
```

> Ajuste os rótulos e os valores de fase em `tests/regressao/oportunidade.spec.js` ao que aparece na sua org.

## Passo 4: subir o servidor

Num servidor ou VM com Docker, acessível pela rede onde o Flosum faz a chamada:
```bash
cp .env.example .env        # preencha os valores
# coloque secrets/server.key nesta pasta
docker compose up -d --build
docker compose logs -f      # deve mostrar a autenticação e "ouvindo na porta 8787"
curl http://localhost:8787/health
```

Teste a chamada como o Flosum fará:
```bash
curl -X POST "http://localhost:8787/run?token=SEU_TOKEN"            # @smoke, espera o fim
curl -X POST "http://localhost:8787/run?token=SEU_TOKEN&grep=todos" # suíte completa
```

## Passo 5: configurar o Flosum

Na pipeline, depois do deploy na sandbox QA, adicione um passo de **Webhook**:
- Método `POST`
- URL `http://<servidor>:8787/run?token=<WEBHOOK_TOKEN>`
- Resultado: 200 = segue; 500 = bloqueia

**Se o Flosum tiver tempo limite de espera menor que a duração dos testes**, use o modo assíncrono:
```
POST http://<servidor>:8787/run?token=...&modo=async&callback=<URL que recebe o resultado>
```
O servidor responde 202 na hora e depois envia o resumo (JSON) para a URL de callback. Confira na documentação do Flosum qual tempo limite o passo de Webhook aceita e se ele oferece uma URL de retorno.

> O Salesforce precisa liberar a chamada para o seu servidor: cadastre o endereço em **Remote Site Settings** ou **Named Credential**, conforme o Flosum pedir.

## Respostas do servidor

```json
{
  "passou": false,
  "passaram": 2, "falharam": 1, "instaveis": 0, "pulados": 0,
  "falhas": ["regressao/oportunidade.spec.js › Oportunidade › criar oportunidade e avançar fase @smoke"],
  "duracaoSeg": 143,
  "relatorio": "http://servidor-interno:8787/runs/<id>/html/index.html",
  "log": "http://servidor-interno:8787/runs/<id>/log.txt"
}
```
- Só uma execução por vez. Uma chamada durante outra recebe `409`.
- Os relatórios ficam em `runs/` (últimas `KEEP_RUNS` execuções).
- **Segurança:** os relatórios têm prints da sandbox e são servidos sem token. Deixe a porta acessível só pela rede interna ou VPN.

## Avisos

Preencha `NOTIFY_WEBHOOK_URL` com a URL de webhook de entrada do canal (Slack, Google Chat ou Teams). O servidor envia `{"text": "..."}` com o resumo e o link do relatório. `NOTIFY_ON=falha` (padrão) avisa só quando falha; `sempre` avisa toda execução.

> No Teams, crie o webhook pelo app **Workflows** com o modelo "Postar em um canal quando uma solicitação de webhook for recebida". Se o fluxo exigir cartão adaptável, ajuste a função `notificar` em `webhook/server.js`.

---

## Agentes de Consulta, Criação e Auto-Adaptação de Testes (multiplataforma)

O projeto possui **3 agentes/skills** em `.agents/skills/` (descobertos automaticamente pelo Antigravity) e conectores plugáveis em `lib/conectores/` para ler demandas de qualquer plataforma:

- **Agente de Consulta** (`consulta-demanda` / `npm run consultar`): lê a demanda de **arquivo local** (`.txt`, `.md`, `.json`), **Jira**, **Flosum** (branch na org ou `package.xml`) ou **API HTTP/REST genérica** (GitHub Issues, Azure DevOps, Linear, ServiceNow, etc.), consulta os metadados reais da org Salesforce conectada e gera `contextos/<id>.txt`.
- **Agente Criador de Testes** (`criar-teste-regressao`): lê `contextos/<id>.txt`, gera o `.spec.js` seguindo os padrões de `lib/lightning.js` e `lib/sfapi.js`, roda o Playwright contra a org e valida até passar.
- **Agente Refatorador / Auto-Adaptador** (`refatorar-teste-regressao` / `npm run auditar`): compara a org atual (`Describe` + `UI API Layout` + `Validation Rules`) com os testes existentes e o último snapshot, diferencia **evolução intencional** (ex.: campo novo adicionado na tela) de **regressão real** (ex.: campo que sumiu sem aviso), refatora os testes quando intencional e valida no Playwright.

```powershell
# A partir de arquivo .txt/.md
npm run consultar -- --arquivo demandas/exemplo-contato.txt

# A partir de um card do Jira
npm run consultar -- --jira PROJ-123 --objetos Opportunity,Account

# A partir de uma branch Flosum ou manifesto package.xml
npm run consultar -- --flosum minha-branch-qa
npm run consultar -- --flosum caminho/package.xml

# A partir de qualquer plataforma REST (GitHub Issues, Azure DevOps, etc.)
npm run consultar -- --url https://github.com/org/repo/issues/42

# Auditar mudanças na tela/org vs testes existentes (para o Agente Refatorador)
npm run auditar
npm run auditar -- --salvar-snapshot

# Validar escopo dos agentes, trava anti-produção, segredos e boas práticas dos testes
npm run validar-escopo
```

---

## Escrevendo novos testes

```js
import { test, expect } from '@playwright/test';
import * as sf from '../../lib/sfapi.js';
import * as ui from '../../lib/lightning.js';

test('criar contato @smoke', async ({ page }) => {
  const contaId = await sf.criar('Account', { Name: sf.nomeTeste('Conta') });   // apoio pela API
  const modal = await ui.abrirNovo(page, 'Contact');
  await ui.preencherTexto(modal, ['Sobrenome', 'Last Name'], sf.nomeTeste('Contato'));
  await ui.salvar(modal);
  const id = await ui.idDoRegistro(page);
  // confira pela API, não pela tela
  // apague o que criou (ou deixe o cleanup.js pegar pelo prefixo REG-AUTO)
});
```

Regras que mantêm a suíte estável:
1. **Massa pela API**, tela só para o fluxo testado. Todo nome começa com `REG-AUTO` (`sf.nomeTeste`).
2. **Rótulos, nunca IDs.** Os helpers aceitam lista de rótulos (`['Fase', 'Stage']`).
3. **Confira o resultado pela API** (`sf.buscar`): valores de API não mudam com idioma nem layout.
4. **Sem `waitForTimeout`.** Use os helpers e `expect(...)`, que já esperam.
5. **`@smoke` só nos fluxos críticos**, para o deploy não ficar lento. O resto roda à noite.
6. Objeto com **tipo de registro**: `ui.abrirNovo(page, 'Opportunity', { tipoRegistro: 'Venda' })`.
7. Antes de cada release do Salesforce (3 por ano), rode a suíte numa sandbox *preview* para antecipar quebras.
