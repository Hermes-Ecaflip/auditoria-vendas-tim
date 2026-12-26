# Auditoria de Vendas TIM · Grupo Telecel

Aplicativo Windows de auditoria de vendas: cruza os relatórios **Datasys** e **Thalles**, confere documentação e campos, e usa um agente local (Playwright) para o operador consultar contratos e fidelizações no **CBCF**. Uma API central opcional guarda o histórico por loja em PostgreSQL.

## Aplicativo Windows

**Versão do instalador: 1.11.1.**

- Regras de negócio completas: [`docs/REGRAS_DO_SISTEMA.md`](docs/REGRAS_DO_SISTEMA.md)
- Bugs corrigidos e limitações: [`docs/RELATORIO_AUDITORIA_TECNICA.md`](docs/RELATORIO_AUDITORIA_TECNICA.md)
- O que ainda precisa de homologação (CBCF real, Windows, decisões da gerência): [`docs/HOMOLOGACAO.md`](docs/HOMOLOGACAO.md)
- Decisões pendentes da gerência (alternativas, impacto e comportamento provisório): [`docs/DECISOES_GERENCIA_PENDENTES.md`](docs/DECISOES_GERENCIA_PENDENTES.md)
- Dados pessoais e bloqueio de publicação: [`docs/SEGURANCA_DADOS_PESSOAIS.md`](docs/SEGURANCA_DADOS_PESSOAIS.md)
- Histórico de versões: [`CHANGELOG.md`](CHANGELOG.md)

> A consulta CBCF real **ainda não foi homologada** com operador e conta autorizada. Os testes automatizados usam CBCF simulado.

### Baixar e instalar (Windows)

**[⬇️ BAIXAR E INSTALAR O TELECEL BOTH — TelecelBothSetup.exe](https://github.com/Hermes-Ecaflip/auditoria-vendas-Telecel/releases/latest/download/TelecelBothSetup.exe)**

O link aponta para a última Release publicada. Cada Release traz também `TelecelBothSetup.exe.sha256`; confira o hash antes de instalar (`Get-FileHash TelecelBothSetup.exe -Algorithm SHA256`). O instalador fica no repositório público `auditoria-vendas-Telecel`, de onde o aplicativo também busca as atualizações: depois de cada versão publicada aqui, atualize `versao.txt` lá. Com este repositório privado, o de lá precisa do segredo `CODIGO_TOKEN` (somente leitura do conteúdo deste). O Windows pede confirmação para abrir o `.exe`.

O instalador abre a interface e inicia o agente local automaticamente. No primeiro uso, o próprio operador faz login no CBCF; a sessão fica no perfil Windows do operador em `%LOCALAPPDATA%\Telecel\Both\cbcf-profile`. Esse perfil nunca é enviado à API central e não deve ser copiado entre usuários. O WebView2 Runtime é pré-requisito (o instalador inclui o bootstrapper oficial).

### Instalar, atualizar e desinstalar

- **Instalar:** execute `TelecelBothSetup.exe`. O assistente (em português) deixa escolher a pasta. O padrão é `%LOCALAPPDATA%\Programs\Telecel Both`, sem precisar de administrador. O componente Microsoft WebView2 é instalado se faltar. Atalhos: menu Iniciar e, opcionalmente, área de trabalho.
- **Atualizar:** automático a partir da 1.2.9. Toda vez que abre, o app mostra a tela "Verificando atualizações". Se houver versão nova, baixa, instala e abre sozinho; se não houver, abre direto. Fechar essa tela abre o app na versão atual e deixa a atualização para depois. Se a versão sair com o app aberto, ele baixa em segundo plano e mostra o botão "Atualizar agora". Para atualizar à mão, execute o instalador da versão nova, sem desinstalar a anterior. Ele fecha o aplicativo aberto e instala por cima, na mesma pasta. O histórico de auditorias e o perfil do CBCF são mantidos. Auditorias feitas com regras anteriores abrem como **histórico, somente leitura**; para aplicar as regras novas, importe os relatórios de novo (a auditoria antiga continua no histórico).
- **Desinstalar:** Configurações do Windows → Aplicativos → **Auditoria de Vendas TIM - Telecel** → Desinstalar. No fim, o desinstalador pergunta se deve apagar também os **dados locais** em `%LOCALAPPDATA%\Telecel\Both`: o histórico de auditorias (com dados de clientes), o perfil do navegador do CBCF e o registro do aplicativo. O padrão é **manter**, útil para reinstalar. Escolha **Sim** se o computador for usado por outra pessoa.

### Compilar

Em Windows com Python 3.12 e Inno Setup 6:

```powershell
py -3.12 -m venv both-local/.venv
both-local/.venv/Scripts/python.exe -m pip install -r both-local/requirements.txt -r server/requirements.txt -r desktop/requirements.txt
./desktop/build-windows.ps1 -RequireInstaller
```

Gera `dist/TelecelBoth/TelecelBoth.exe` e `dist/installer/TelecelBothSetup.exe` com a versão do arquivo `VERSION`. Com `-RequireInstaller`, o build falha se o Inno Setup não estiver instalado (sem isso, gera só o executável). npm/node são opcionais (ícone personalizado).

A leitura e a escrita de Excel usam `xlsx-js-style` 1.2.0 sobre SheetJS Community Edition 0.18.5 (Apache-2.0, licenças incluídas): `xlsx-js-style.bundle.js`, SHA-256 `1C7ABF2993FF2CD61E508F9268E9ACDA0098C9796F3925D2BA0D2579072653E2`.

### CI e Release

- **Validação** (`.github/workflows/validate.yml`): roda em todo push e pull request — versão, compilação Python, sintaxe JavaScript, testes Python, testes Node (regras, deduplicação, Excel, fluxo completo com os 36 casos obrigatórios e 20 mil vendas) e teste da interface no Chromium.
- **Instalador** (`.github/workflows/windows-installer.yml`): só começa depois da validação. Gera o instalador e o SHA-256 como artefato do Actions (`TelecelBothSetup-<versão>-<commit>`).
- **Release:** publicada sozinha depois que a validação e o build passam na `main`, quando a `VERSION` ainda não tem Release (`v<VERSION>`). Uma Release existente nunca é substituída. O instalador publicado é o mesmo artefato testado, com SHA-256 conferido. Enviar uma tag `vX.Y.Z` também publica, desde que bata com `VERSION`.
- **Merge automático** (`.github/workflows/automerge.yml`): PR de branch `claude/**` do próprio repositório é mesclado e a branch é apagada quando a validação passa. Fica manual se o PR estiver em rascunho, tiver o rótulo `no-automerge`, alterar `.github/workflows/**` ou `desktop/**`, ou se a validação for de um commit que não é mais o último. Depois do merge o instalador é disparado na `main`.
- **Limpeza de branches** (`.github/workflows/limpar-branches.yml`): apaga a branch `claude/**` quando o PR é mesclado; em *Actions → Run workflow* limpa de uma vez as branches antigas já mescladas.

Para publicar uma versão: altere `VERSION`, rode `python scripts/check_version.py`, corrija o que ele apontar e abra o PR. Se a validação passar, o merge e a Release acontecem sozinhos.

## Uso

1. Abra **Auditoria de Vendas TIM** pelo menu Iniciar (se a tela falhar, use o atalho **Telecel Both (Modo estável)**).
2. (Opcional) Faça login no servidor central e escolha a loja.
3. Em **Conferência de Vendas**, selecione os relatórios Datasys e Thalles (`.xlsx`, `.xls` ou `.csv`, até 60 MB).
4. Clique em **Conferir vendas**. A tela informa quantos registros foram lidos e quantos foram ignorados por motivo (devolução, troca de chip ou de titularidade isolada, eSIM, chip pré-pago isolado, acessório de terceiro, garantia/seguro, loja não identificada).
5. Clique em **Conectar Both ao CBCF** e faça o login no navegador que abrir. A consulta começa após a conferência (ou por **Consultar fidelizações em lote** / **Retomar consultas pendentes**) e envia ao CBCF somente as vendas que exigem fidelização. O progresso mostra separadamente a conciliação e as vendas com CBCF avaliado.
6. Acompanhe o **Both** (avatar laranja): aguardando, trabalhando, problema ou concluído, sempre com o texto do estado ao lado. Se a sessão do CBCF expirar no meio do lote, ele pede novo login e repete a consulta. Sem login, pausa sem perder nada; clique em **Retomar consultas pendentes** depois de entrar.
7. Veja os detalhes de cada venda (motivo, evidências, método do vínculo, resultado CBCF), filtre por loja, vendedor, cliente, operação e situação e exporte o Excel: relatório completo, só erros, só aprovadas ou o relatório das duas fontes (com as abas Pendências, Divergências e Ignorados).
8. **Zoom:** segure **Ctrl** e gire a roda do mouse para aumentar ou diminuir a tela (Ctrl + 0 volta a 100%).
9. O seletor **Auditoria atual / histórico** reabre auditorias anteriores. A tela mostra "Histórico: auditoria salva em …" para nunca confundir uma auditoria antiga com a atual.

Cada venda termina em uma de quatro situações: **Aprovada**, **Com erro** (irregularidade comprovada), **Pendente** (falta informação — não é reprovação) ou **Ignorada** (fora do escopo, não entra nos totais).

Sem login central, histórico e arquivos ficam só neste computador. Com login e loja, resultados e arquivos de origem vão para o servidor configurado (a tela avisa antes). Credenciais, cookies e perfil do CBCF nunca saem do computador.

## Regras de auditoria (resumo)

Regras oficiais da gerência de 16/12/2026. A matriz completa está em [`PRINCIPIOS/REGRAS_AUDITORIA_GERENCIA.md`](PRINCIPIOS/REGRAS_AUDITORIA_GERENCIA.md); o detalhamento técnico, em [`docs/REGRAS_DO_SISTEMA.md`](docs/REGRAS_DO_SISTEMA.md).

| Venda | Thalles | CBCF |
|---|---|---|
| Ativação, portabilidade (= ativação), migração ou troca de plano | Pacote aprovado (green) **e** documentação enviada | Fidelização com motivo compatível iniciada em até 15 dias corridos (dia da venda = dia 1) |
| Dependente | Pacote aprovado e documentação | Não consulta |
| Aparelho vendido na base | Contrato no Thalles | Não consulta |
| Acessório TIM (catálogo oficial) | Pacote no Thalles | Fidelização compatível |
| Fibra | Pacote no Thalles | Fidelização de Fibra, procurada pelo **CPF**; contrato móvel nunca comprova Fibra |
| Plano Express ou Controle Fit | Não exige | Não exige (conta como venda) |
| Aparelho pré-pago da aba Diversos | Não exige | Não exige (conta como venda) |

- **Fora da auditoria (aba Ignorados, fora dos totais):** devoluções, troca de chip isolada, troca de titularidade isolada, eSIM, chip pré-pago isolado, acessório de terceiros e garantia/seguro. Operação excluída nunca gera erro de documentação ou de fidelidade.
- **Vínculo Datasys × Thalles:** Siebel ↔ Protocolo primeiro. Na falta dele, só combinações **únicas** de GSM, CPF/CNPJ, IMEI, contrato e plano; par ambíguo fica pendente. O método usado aparece no relatório.
- **Thalles:** só o pacote aprovado (green) com registro de documentação enviada aprova. Pacote reprovado é erro. Cancelamento, falha técnica e status desconhecido ficam pendentes. Número de contrato vazio, sozinho, não prova falta de documentação.
- **CBCF:** consulta mesmo com "Fidelização Plano = NÃO" no Datasys. Fidelização antiga, fora da janela ou com motivo incompatível não aprova. Ausência no CBCF só é erro depois da busca completa por GSM **e** CPF; falha técnica ou sessão expirada fica pendente e pode ser retomada.
- **Repetições:** pacote reenviado no mesmo protocolo vale o mais recente. Vendas parecidas em datas próximas ficam pendentes, com a mais recente indicada; nada é eliminado.
- **Aparelho + acessório no mesmo pedido** contam uma vez. **Venda para CNPJ** fica pendente para classificação da gerência.
- **Decisões ainda abertas** (cancelamentos, documentação, CNPJ, repetições e outras) estão em [`docs/DECISOES_GERENCIA_PENDENTES.md`](docs/DECISOES_GERENCIA_PENDENTES.md). **G1 é crítica:** o relatório atual do Thalles quase nunca registra o envio da documentação, então, com a regra 4 estrita, a maioria das vendas com pacote fica pendente.

## Servidor central PostgreSQL

O servidor fica separado do agente CBCF. A API não recebe nem compartilha perfil de navegador, cookies ou credenciais TIM.

1. Instale Docker Desktop e copie `server/.env.example` para `server/.env`.
2. Gere segredos próprios e defina uma senha de 12 caracteres ou mais para o administrador inicial. Não publique o `.env` (ele está no `.gitignore`).
3. Na raiz do projeto:

```powershell
docker compose --env-file server/.env -f server/docker-compose.yml up --build -d
```

As migrações Alembic são aplicadas ao iniciar a API em `http://127.0.0.1:8001`. Para acesso remoto, configure domínio, HTTPS por proxy, firewall e política de backup/retenção antes de abrir a porta. Não exponha as portas locais `8000` e `8765` do aplicativo.

O primeiro administrador vem de `BOTH_BOOTSTRAP_ADMIN_EMAIL` e `BOTH_BOOTSTRAP_ADMIN_PASSWORD`. Não há cadastro público; auditores veem só as lojas atribuídas e ativas. Origens CORS permitidas: `BOTH_CORS_ORIGINS` (padrão: só a interface local).

### Backup PostgreSQL

```powershell
python server/backup_postgres.py
```

O dump (formato custom) vai para `server/backups/`, ignorado pelo Git. Os arquivos de origem ficam no volume Docker `both-files` e precisam de backup próprio e criptografado. Teste uma restauração isolada antes de depender do backup.

## API

- Autenticação: `POST /api/auth/login` (limite de tentativas: 429), `GET /api/auth/me`.
- Lojas e usuários: `GET /api/shops`, `POST /api/admin/shops`, `POST /api/admin/users`.
- Auditorias: `POST/PUT/GET /api/audits`, `PATCH /api/audits/{id}/results` (só resultados alterados, com controle de revisão), `GET /api/audits/{id}/events`.
- Arquivos: `POST /api/audits/{id}/files` (`.xls`, `.xlsx`, `.csv`, até 100 MB, conteúdo conferido), listagem e download com autorização da loja.
- Senhas com scrypt; tokens expiram em 8 horas. Criptografia do banco e do volume de arquivos é responsabilidade da implantação.

## Verificação local

```powershell
python scripts/check_version.py
python -m unittest discover -s tests -v
node tests/test_audit_match.js
node tests/test_audit_thales.js
node tests/test_excel_export.js
node tests/test_audit_pipeline.js
python tests/ui_import_smoke.py   # requer Playwright + Chromium
```

Planilhas reais não devem ser colocadas no repositório (`*.xlsx`, `*.xls` e `*.csv` são ignorados, exceto `tests/fixtures`). Os testes usam somente dados sintéticos.

## Limites operacionais

- Desktop e agente local são Windows; o Chromium do Playwright vai dentro do pacote.
- A coleta CBCF depende do que o portal autenticado mostra. Login e MFA são do operador; a automação não tenta contorná-los nem esconder que é automatizada. Mudança de layout do portal deixa vendas pendentes (nunca aprovadas) até o agente ser ajustado.
- A API foi testada com SQLite; implantação real em PostgreSQL, HTTPS e backup dependem do servidor da Telecel.

## Estrutura do repositório

```
index.html, apresentacao.html   Páginas da interface (ficam na raiz por causa do GitHub Pages)
src/                            Código da interface
  script.js, styles.css           Controle da tela e estilo
  audit-engine.js                 Leitura, cruzamento, situação final e totais
  audit-match.js                  Regras de negócio e vínculos
  audit-thales.js                 Deduplicação do Thalles
  audit-products.js               Catálogo de aparelhos e acessórios TIM
  audit-report.js                 Excel exportado
  audit-followup.js               Correção, comparação entre auditorias e agenda
  audit-reimbursement.js          ADM/Price e Price Back por IMEI (tabela semanal da TIM)
  audit-ranking.js                Ranking, texto da cobrança e resumo da gerência
  audit-pdf.js                    PDF de uma página
  audit-store.js                  Histórico local no navegador
assets/                         Logos e ícone (telecel-logo.*, both.svg)
vendor/                         Terceiros, não editar: biblioteca Excel, cpexcel.js (Node) e licenças
both-local/                     Agente local do CBCF (FastAPI + Playwright, só 127.0.0.1)
server/                         API central opcional (FastAPI + PostgreSQL, migrações, backup)
desktop/                        Aplicativo Windows: launcher, servidor local, PyInstaller e Inno Setup
scripts/                        Utilitários, incluindo `check_version.py`
tests/                          Testes Python, JavaScript e smoke da interface
docs/                           Regras, relatório técnico, homologação e `historico/`
.github/workflows/              CI (`validate.yml`) e instalador/Release (`windows-installer.yml`)
INICIAR.bat, INICIAR_BOTH.bat   Atalhos Windows (desenvolvimento / aplicativo compilado)
VERSION, CHANGELOG.md           Versão única e histórico de versões
```

O servidor local (`desktop/static_server.py`) e o build do instalador (`desktop/build-windows.ps1`) listam os arquivos da interface pelo caminho. Ao criar um arquivo novo da interface, inclua-o nas duas listas e no HTML; `tests/test_static_server.py` falha se as listas e as páginas divergirem.

Documentação em `docs/`: [`REGRAS_DO_SISTEMA.md`](docs/REGRAS_DO_SISTEMA.md), [`RELATORIO_AUDITORIA_TECNICA.md`](docs/RELATORIO_AUDITORIA_TECNICA.md), [`HOMOLOGACAO.md`](docs/HOMOLOGACAO.md), [`DECISOES_GERENCIA_PENDENTES.md`](docs/DECISOES_GERENCIA_PENDENTES.md), [`SEGURANCA_DADOS_PESSOAIS.md`](docs/SEGURANCA_DADOS_PESSOAIS.md) e, só como histórico, [`docs/historico/`](docs/historico/).

## Mapa dos códigos e manutenção manual

Os principais arquivos de código receberam comentários em português. Este mapa ajuda a localizar a regra certa antes de fazer uma alteração:

| Arquivo | Responsabilidade | Quando editar |
|---|---|---|
| `src/script.js` | Controlador da tela: arquivos, painel, filtros, lote CBCF, histórico e sincronização | Comportamento da tela |
| `src/audit-engine.js` | Leitura das planilhas, cruzamento, resultado, classificação final e totais | Importação, vínculo, situação final |
| `src/audit-report.js` | Planilhas Excel exportadas | Abas, colunas, cores e filtros do Excel |
| `src/audit-ranking.js` | Ranking e cobrança | Totais por loja e vendedor, evolução por semana e texto da cobrança sem dados completos do cliente |
| `src/audit-pdf.js` | PDF da gerência | Desenha uma página A4 sem biblioteca externa e sem internet |
| `src/audit-followup.js` | Acompanhamento entre auditorias | Correção, comparação, aprovação do CBCF reaproveitada e agenda |
| `src/audit-match.js` | Correspondência entre fontes, elegibilidade e regras de auditoria | Regras de negócio e critérios de conferência |
| `src/audit-products.js` | Catálogo e identificação de aparelhos e acessórios TIM | Inclusão ou correção de produtos TIM |
| `src/audit-thales.js` | Tratamento e deduplicação do Thalles | Leitura e tratamento do relatório Thalles |
| `src/audit-store.js` | Salvamento e histórico local no navegador | Persistência e retomada de auditorias |
| `both-local/agent.py` | Automação do navegador e consultas CBCF | Pesquisa de cliente, contrato e fidelidade |
| `both-local/audit_helpers.py` | Funções auxiliares de datas, documentos e contratos | Validações auxiliares do robô |
| `desktop/launcher.py` | Inicialização do aplicativo Windows | Janela desktop e arquivos locais |
| `desktop/static_server.py` | Servidor local da interface (só `127.0.0.1`, lista branca) | Ao acrescentar um arquivo à interface |
| `desktop/build-windows.ps1` | Compilação e empacotamento | Processo de geração do instalador |
| `server/app.py` | API central, usuários, lojas e auditorias | Recursos do serviço central |
| `tests/` | Testes automáticos das regras e integrações | Sempre que uma regra for modificada |

### Como alterar sem quebrar outras partes

1. Comece pelo arquivo indicado no mapa e leia os comentários da seção correspondente.
2. Faça a mudança no módulo responsável pela regra. Evite copiar a mesma regra para vários arquivos.
3. Se alterar uma regra de negócio, atualize ou acrescente um teste em `tests/`.
4. Rode a validação antes de publicar: testes Python, sintaxe JavaScript, testes de cruzamento e exportação Excel.
5. Ao mudar a versão, altere `VERSION` e rode `python scripts/check_version.py`: ele aponta README, instalador, cache do `index.html`/`script.js` e APIs que precisam acompanhar.

### Arquivos que não devem ser editados manualmente

Bibliotecas de terceiros e arquivos gerados — como `vendor/xlsx-js-style.bundle.js` e `vendor/cpexcel.js` (este só é necessário quando a biblioteca roda no Node, como nos testes), arquivos de licença e planilhas exportadas — não receberam comentários internos. Eles são dependências ou artefatos gerados; faça alterações no código-fonte do projeto.

Os comentários explicam o propósito de cada parte, mas não substituem os testes. Sempre valide o comportamento depois de uma alteração.
