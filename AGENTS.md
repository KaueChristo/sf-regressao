# sf-regressao — Regras do Projeto e Fluxo de Agentes

Este repositório executa testes de regressão de interface (Playwright) em orgs Salesforce (sandbox QA ou Trailhead/Developer Edition), acionados localmente ou via webhook por qualquer esteira CI/CD (Flosum, Copado, Gearset, GitHub Actions, Azure DevOps, etc.).

## Fluxo obrigatório em 2 agentes

Sempre que o usuário pedir para criar ou atualizar testes de regressão a partir de uma demanda (arquivo `.txt`/`.md`, Jira, branch Flosum, `package.xml`, Azure DevOps, GitHub Issue ou texto livre):

1. **Agente de Consulta** (skill `consulta-demanda`):
   - Lê a demanda usando os conectores multiplataforma em `lib/conectores/` (`arquivo`, `jira`, `flosum`, `http`, `texto`).
   - Consulta os metadados **reais** da org Salesforce conectada (`lib/consulta-sf.js` / `npm run consultar`): idioma/localidade do usuário, rótulos de tela, campos obrigatórios, picklists ativos, lookups, Record Types e Validation Rules.
   - Gera o dossiê estruturado em `contextos/<id>.txt`.
2. **Agente Criador de Testes** (skill `criar-teste-regressao`):
   - **Nunca inventa rótulos, picklists ou nomes de API** — lê primeiro o `contextos/<id>.txt` produzido pela consulta.
   - Escreve o teste em `tests/regressao/` (ou `tests/smoke/` para fluxos críticos `@smoke`) usando `lib/sfapi.js` e `lib/lightning.js`.
   - Roda o teste no Playwright contra a org conectada até passar e garante que a massa de teste (`REG-AUTO`) é limpa no `afterAll`.

## Regras técnicas invioláveis

- **Segurança de org**: nunca desabilitar a trava de produção em `lib/org.js` (apenas Sandbox ou Developer Edition).
- **Massa de apoio pela API** (`lib/sfapi.js`), prefixada com `sf.nomeTeste(...)` (`REG-AUTO`), e removida no `afterAll`.
- **Seletores estáveis**: localizar por rótulo/papel (`lib/lightning.js`), nunca por ID gerado do DOM nem `waitForTimeout`.
- **Asserções pela API** (`sf.buscar` / `sf.consultar`) usando nomes de API (independentes de idioma/layout).
- **Multiplataforma**: ao integrar uma nova ferramenta (ex.: Copado, ServiceNow, Linear), adicione um conector em `lib/conectores/` respeitando o contrato `{ nome, aceita(entrada), ler(entrada) }`.
