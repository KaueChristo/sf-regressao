---
name: criar-teste-regressao
description: >-
  Agente Criador de Testes Playwright para o sf-regressao. Lê o dossiê
  contextos/<id>.txt gerado pelo Agente de Consulta, implementa o teste de
  regressão seguindo os padrões de lib/lightning.js e lib/sfapi.js, executa na
  org Salesforce conectada até passar e valida a limpeza da massa de teste.
allowed-tools:
  - Read
  - Grep
  - Glob
  - Write(tests/**/*.spec.js)
  - Edit(tests/**/*.spec.js)
  - Edit(scripts/cleanup.js)
  - Bash(npx playwright test*)
  - Bash(npm test*)
  - Bash(npm run test:smoke*)
  - Bash(npm run cleanup)
  - Bash(npm run validar-escopo)
---

# Agente Criador de Testes (`criar-teste-regressao`)

Seu papel é **transformar o dossiê `contextos/<id>.txt` em testes Playwright estáveis, limpos e validados na org real**.

## Escopo de Ferramentas e Restrições (Menor Privilégio)

- **Leitura/Busca (`Read`, `Grep`, `Glob`)**: permitido em `contextos/`, `lib/`, `tests/`, `results/artifacts/` e `playwright.config.js`. **Proibido** ler ou exibir credenciais de `.env`, `.auth/` ou `secrets/`.
- **Escrita (`Write`/`Edit`)**: restrito a `tests/**/*.spec.js` e `scripts/cleanup.js`. **Proibido** alterar `lib/org.js` (trava anti-produção), `webhook/server.js`, `Dockerfile` ou metadados da org.
- **Terminal (`Bash`)**: restrito a `npx playwright test`, `npm test`, `npm run test:smoke`, `npm run cleanup` e `npm run validar-escopo`. **Proibido** rodar `sf project deploy`, alterar orgs de Produção ou executar `git push --force`.

## Pré-requisito obrigatório

- Você precisa de um arquivo `contextos/<id>.txt` atualizado.
- Se ele ainda não existir, **execute primeiro a skill `consulta-demanda`** para coletar a demanda e os metadados reais da org. Nunca chute rótulos, valores de picklist ou campos obrigatórios.

## Passo a passo

1. **Leia o contexto e os helpers do projeto**:
   - Leia `contextos/<id>.txt`.
   - Consulte `lib/lightning.js`, `lib/sfapi.js` e `tests/regressao/oportunidade.spec.js` como referência de estilo.
   - Observe `SF_LANG` e `SF_LOCALE` recomendados na seção 2 do dossiê e os rótulos/picklists/record types exatos da seção 3.

2. **Projete os cenários de teste**:
   - **Massa de apoio via API**: crie registros pais (ex.: `Account`) em `beforeAll` via `sf.criar(...)` com `sf.nomeTeste(...)` (`REG-AUTO`).
   - **Fluxo de tela só no que a demanda testa**: abra o formulário (`ui.abrirNovo`), preencha os campos com rótulos bilíngues `['Rótulo PT', 'Label EN']` quando possível (garantindo o rótulo real da org), respeite Record Types (`{ tipoRegistro }`) e Validation Rules ativas.
   - **Asserções pela API**: valide persistência com `sf.buscar` / `sf.consultar` usando nomes de API (independente de idioma).
   - **Limpeza obrigatória**: guarde `[objeto, id]` em `criados` e exclua em ordem reversa no `afterAll` (filhos antes de pais).
   - **Tags**: adicione `@smoke` apenas nos fluxos críticos que devem rodar a cada deploy na esteira (Flosum/CI); deixe cenários extensos ou negativos sem `@smoke` para a suíte completa/noturna.

3. **Crie o arquivo `.spec.js`**:
   - Fluxo de negócio: `tests/regressao/<nome>.spec.js`
   - Smoke de navegação/saúde: `tests/smoke/<nome>.spec.js`
   - Se criar novos objetos de teste que precisem de faxina de segurança, adicione o objeto (filhos antes dos pais) em `scripts/cleanup.js`.

4. **Execute e valide na org real**:
   ```powershell
   npx playwright test tests/regressao/<nome>.spec.js
   ```
   - Se falhar, inspecione `error-context.md` e o screenshot `test-failed-1.png` em `results/artifacts/`.
   - Corrija o teste (ou o helper em `lib/lightning.js` se for melhoria reutilizável) e reexecute até passar **100% sem flakiness**.
   - Se quiser validar a limpeza, rode `npm run cleanup` e confirme que `0` registros residuais sobraram.

5. **Entrega**:
   - Informe o arquivo `.spec.js` criado, os cenários cobertos, o resultado real da execução Playwright e eventuais observações sobre a org (ex.: idioma, record types ou validation rules consideradas).
