# sf-regressao — Regras do Projeto e Fluxo de Agentes

Este repositório executa testes de regressão de interface (Playwright) em orgs Salesforce (sandbox QA ou Trailhead/Developer Edition), acionados localmente ou via webhook por qualquer esteira CI/CD (Flosum, Copado, Gearset, GitHub Actions, Azure DevOps, etc.).

## Fluxo obrigatório em 3 agentes

Sempre que o usuário pedir para criar, auditar ou adaptar testes de regressão (a partir de arquivo `.txt`/`.md`, Jira, branch Flosum, `package.xml`, Azure DevOps, GitHub Issue, mudança na tela ou texto livre):

1. **Agente de Consulta** (skill `consulta-demanda`):
   - Lê a demanda usando os conectores multiplataforma em `lib/conectores/` (`arquivo`, `jira`, `flosum`, `http`, `texto`).
   - Consulta os metadados **reais** da org Salesforce conectada (`lib/consulta-sf.js` / `npm run consultar`): idioma/localidade do usuário, rótulos de tela, campos obrigatórios, picklists ativos, lookups, Record Types e Validation Rules.
   - Gera o dossiê estruturado em `contextos/<id>.txt`.
2. **Agente Criador de Testes** (skill `criar-teste-regressao`):
   - **Nunca inventa rótulos, picklists ou nomes de API** — lê primeiro o `contextos/<id>.txt` produzido pela consulta.
   - Escreve o teste em `tests/regressao/` (ou `tests/smoke/` para fluxos críticos `@smoke`) usando `lib/sfapi.js` e `lib/lightning.js`.
   - Roda o teste no Playwright contra a org conectada até passar e garante que a massa de teste (`REG-AUTO`) é limpa no `afterAll`.
3. **Agente Refatorador / Auto-Adaptador** (skill `refatorar-teste-regressao`):
   - Roda `npm run auditar` (`scripts/auditar-diff.js`) para comparar a org atual (`Describe` + `UI API Layout` + `Validation Rules`) contra os testes existentes e o último snapshot.
   - **Diferencia evolução intencional de regressão real**: só adapta o teste automaticamente quando a mudança é intencional (ex.: novo campo adicionado na tela, novo Record Type, nova Validation Rule); se algo sumiu sem aviso, alerta como regressão real antes de alterar o teste.
   - Reexecuta no Playwright até passar e atualiza o snapshot (`npm run auditar -- --salvar-snapshot`).

## Matriz de Escopo e Ferramentas (Menor Privilégio)

| Agente | Leitura / Busca (`Read`, `Grep`, `Glob`) | Escrita (`Write`, `Edit`) | Terminal (`Bash`) |
|---|---|---|---|
| **Consulta** (`consulta-demanda`) | `demandas/`, `contextos/`, `lib/`, `tests/` | Apenas `contextos/*.txt` | Apenas `npm run consultar` |
| **Criador** (`criar-teste-regressao`) | `contextos/`, `lib/`, `tests/`, `results/` | Apenas `tests/**/*.spec.js`, `scripts/cleanup.js` | `npx playwright test`, `npm test`, `npm run cleanup`, `npm run validar-escopo` |
| **Refatorador** (`refatorar-teste-regressao`) | `contextos/`, `tests/`, `lib/`, `results/` | `tests/**/*.spec.js`, `scripts/cleanup.js` (e `lib/lightning.js` só para helpers) | `npm run auditar`, `npm run consultar`, `npx playwright test`, `npm run cleanup`, `npm run validar-escopo` |

### Proibições globais (nenhum agente pode executar)
- Alterar metadados na org Salesforce (`sf project deploy`, criar/deletar campos ou Validation Rules).
- Ler ou imprimir segredos/tokens de `.env`, `.auth/` ou `secrets/`.
- Remover a trava anti-produção em `lib/org.js`.
- Executar comandos destrutivos (`git push --force`, `rm -rf` fora de `results/`/`runs/`).
- Remover asserções de `[QUEBRA]` sem confirmação explícita (humana ou documentada na demanda).

## Regras técnicas invioláveis

- **Segurança de org**: nunca desabilitar a trava de produção em `lib/org.js` (apenas Sandbox ou Developer Edition).
- **Massa de apoio pela API** (`lib/sfapi.js`), prefixada com `sf.nomeTeste(...)` (`REG-AUTO`), e removida no `afterAll`.
- **Seletores estáveis**: localizar por rótulo/papel (`lib/lightning.js`), nunca por ID gerado do DOM nem `waitForTimeout`.
- **Asserções pela API** (`sf.buscar` / `sf.consultar`) usando nomes de API (independentes de idioma/layout).
- **Multiplataforma**: ao integrar uma nova ferramenta (ex.: Copado, ServiceNow, Linear), adicione um conector em `lib/conectores/` respeitando o contrato `{ nome, aceita(entrada), ler(entrada) }`.
