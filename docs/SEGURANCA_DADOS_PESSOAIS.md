# Segurança e privacidade — possível exposição de dados de clientes no GitHub

**Situação em 17/12/2026: PUBLICAÇÃO BLOQUEADA.** Ainda existem dados pessoais reais no histórico público, nas tags, em instaladores publicados e no estado atual da branch `main`. Nos termos da missão (seção 8 / Fase 9, item 10), nenhum push nem release foi feito a partir deste relatório. Os commits desta entrega ficam apenas locais até o saneamento coordenado descrito na seção 5.

Este documento **não contém nenhum valor real**: só tipos de dado, contagens, arquivos, datas e identificadores de commit.

## 1. Método

- **Referência:** os valores identificadores das cinco planilhas reais recebidas para análise (relatórios Datasys, pacotes Thalles e uma planilha de resultado). São CPF/CNPJ, telefone/GSM, contrato, IMEI e ICCID/serial, normalizados para dígitos, além dos nomes de clientes.
- **Alcance:** todos os blobs alcançáveis de qualquer referência do repositório local:
  - 391 commits e 716 blobs;
  - 20 tags;
  - branches locais e as 11 remotas.
- **Planilhas:** as versionadas foram lidas célula a célula.
- **Telefones:** também em formato quebrado, por exemplo `(DD) 9XXXX-XXXX`.
- **Heurística:** CPFs com dígito verificador válido que não estão nas planilhas de referência.
- **Varredura complementar, pela API REST, só leitura:**
  - corpo e comentários dos 18 PRs;
  - comentários de issues;
  - notas das 20 releases.
- **Segredos:** padrões de token, chave privada e senha em todo o histórico.
- **Sigilo:** os scripts imprimem apenas categoria, quantidade e caminho. Nenhum valor saiu do ambiente local.

**Limitação:** o casamento por valor só detecta dados presentes nas planilhas recebidas. Dados reais de outras planilhas que nunca foram enviadas para análise não são reconhecidos por valor, só pela heurística de CPF.

## 2. Achados

### 2.1 Repositório

- **Visibilidade:** público, desde 08/12/2026.
- **Forks e stars:** 0 forks, 0 stars.
- **Tráfego dos últimos 14 dias (API):**
  - 2.242 clones (553 únicos), incluindo os clones feitos pelo GitHub Actions;
  - 355 visualizações (8 visitantes únicos).
- Não é possível saber se terceiros guardaram cópias.

### 2.2 Estado atual da `main` (o que qualquer visitante vê hoje)

77 ocorrências de valores reais em 7 arquivos:

| Arquivo | Tipos de dado |
|---|---|
| `tests/test_audit_helpers.py` | telefone, contrato |
| `tests/test_audit_match.js` | CPF, telefone, IMEI, ICCID/serial, contrato |
| `tests/test_audit_pipeline.js` | IMEI, ICCID/serial, contrato |
| `CHANGELOG.md` | telefone, contrato (exemplo em texto) |
| `docs/REGRAS_DO_SISTEMA.md` | telefone, contrato (exemplo em texto) |
| `src/audit-engine.js` | telefone, contrato (comentário) |
| `both-local/audit_helpers.py` | telefone (comentário) |

A branch `claude/regras-gerencia-1797447249`, publicada em 16/12 com autorização do usuário, tem a **árvore limpa**: 0 ocorrências, com os valores trocados por fictícios. Ela ainda não foi mesclada na `main`.

### 2.3 Histórico (commits antigos)

| Caminho (todas as versões) | Versões com dados reais | Tipos | Período |
|---|---|---|---|
| `auditoria-vendas-telecel-released.xlsx` | 1 | planilha de resultado com CPF, telefone, ICCID/serial e nomes de clientes | 09/12 a 14/12 |
| `tests/test_audit_match.js` | 32 | CPF, telefone, IMEI, ICCID/serial, contrato | 09/12 a 16/12 |
| `tests/test_audit_pipeline.js` | 14 | IMEI, ICCID/serial, contrato | 14/12 a 16/12 |
| `tests/test_audit_helpers.py` | 7 | telefone, contrato | 14/12 a 16/12 |
| `CHANGELOG.md` | 13 | telefone, contrato | 14/12 a 16/12 |
| `docs/REGRAS_DO_SISTEMA.md` e `DOCUMENTACAO_REGRAS_DO_SISTEMA.md` | 13 | telefone, contrato | 14/12 a 16/12 |
| `src/audit-engine.js` e `audit-engine.js` | 8 | telefone, contrato | 14/12 a 16/12 |
| `both-local/audit_helpers.py` | 4 | telefone | 14/12 a 16/12 |

Sobre a planilha:

- Foi adicionada em `7d8f42b` (09/12).
- Foi alterada em `538fb45` (14/12).
- Foi removida em `7ededf7` (14/12), mas continua acessível pelos commits antigos.

### 2.4 Tags e releases

- **Tags:** as 20 tags (`v1.0.1` a `v1.1.9`) alcançam commits com dados reais.
  - As árvores de `v1.0.1` a `v1.0.10` contêm a planilha.
  - As árvores de `v1.1.0` a `v1.1.9` contêm de 25 a 77 ocorrências em testes e documentação.
- **Releases:** são 20 publicadas, com o asset `TelecelBothSetup.exe`.
  - Os instaladores de **v1.1.3 a v1.1.9** (7 releases) empacotam `src/audit-engine.js` (1 telefone e 1 contrato em comentário) e `both-local/audit_helpers.py` (1 telefone em comentário).
  - Os instaladores de v1.0.1 a v1.1.2 não empacotam arquivos com dados reais: a planilha nunca entrou no pacote.

### 2.5 Outros locais

- **PRs, comentários e notas de release:** nenhum valor real e nenhum nome de cliente.
- **Segredos:** nenhum token, chave privada ou senha real. Os únicos casos são senhas fictícias de teste em `tests/test_central_api.py`.
- **Heurística de CPF:** 10 números com dígito verificador válido nos testes da `main` não pertencem às planilhas de referência. A maioria é exemplo fictício conhecido, mas pode coincidir com o CPF de uma pessoa real.
- **Árvore desta entrega (17/12):** o verificador automático (seção 5, passo 8) apontou 85 valores "com cara de real" em testes, comentários e documentação: CPF/CNPJ com dígito verificador válido, celulares fora da faixa fictícia e IMEI/ICCID não sintéticos. Nenhum deles pertence às planilhas de referência, mas todos foram trocados por valores fictícios, junto com os pedaços derivados (GSM sem DDD usado como exemplo de contrato). Resultado: **0 achados** nos padrões e **0 achados** contra as planilhas de referência (2.031 valores numéricos e 423 nomes, comparados localmente e não impressos).
- **Cópias locais, fora do Git:**
  - O backup de 16/12 contém só versões mascaradas.
  - A pasta `entrega/` (ignorada pelo Git, de 14/12) tem 1 IMEI real em um patch antigo e um bundle com o histórico completo.
  - **Não publicar, não anexar.** Recomenda-se apagar ou guardar em local protegido, por decisão do responsável.

## 3. Tipos de dado potencialmente expostos

CPF, nome do cliente, número de telefone (GSM), número de contrato, IMEI de aparelho e ICCID/serial de chip. Não foram encontrados dados bancários, senhas ou documentos de identidade digitalizados.

## 4. Riscos

1. **Clones e cópias:** quem clonou entre 08/12 e hoje tem o histórico completo. Reescrever o histórico não apaga essas cópias.
2. **Caches do GitHub:**
   - Commits antigos continuam acessíveis pelo hash, inclusive por links de PR (`refs/pull/*`), mesmo depois de um force push, até a limpeza feita pelo suporte do GitHub.
   - Tornar o repositório privado **não** apaga o que já foi copiado.
3. **Instaladores baixados** (v1.1.3 a v1.1.9) contêm os valores em comentários de código.
4. **Indexação por buscadores e serviços de espelhamento** de repositórios públicos.
5. **LGPD:** a avaliação de comunicação à ANPD e aos titulares cabe ao controlador (empresa) e ao encarregado de dados. Este relatório fornece o inventário técnico para essa avaliação.

## 5. Procedimento de saneamento coordenado

**Exige autorização específica do responsável.** Nada disso foi executado.

1. **Contenção imediata, sem reescrever o histórico:**
   - Mesclar a árvore limpa na `main`, para que o estado atual deixe de mostrar os valores.
   - Retirar os assets `TelecelBothSetup.exe` das releases v1.1.3 a v1.1.9, ou marcá-las como obsoletas e substituí-las por um instalador reconstruído a partir da árvore limpa.
   - Opcionalmente, tornar o repositório privado durante o saneamento.
2. **Janela de manutenção:** congelar pushes e merges (pausar `automerge.yml` e `windows-installer.yml`) e avisar todos que têm clone.
3. **Reescrita, em um clone espelho (`git clone --mirror`), com `git filter-repo`:**
   - `--path auditoria-vendas-telecel-released.xlsx --invert-paths`, que remove a planilha de todos os commits;
   - `--replace-text <arquivo de expressões>`, que troca cada valor real pelo correspondente fictício já usado na árvore limpa.
   - O arquivo de expressões **contém dados reais**: deve ficar fora do repositório e ser destruído ao final.
4. **Verificação antes do push:** repetir a varredura deste relatório no espelho reescrito, com critério de 0 ocorrências em todos os commits, tags e branches.
5. **Publicação do histórico reescrito:**
   - force push de branches e tags;
   - apagar as branches `claude/*` obsoletas;
   - recriar as tags `v1.0.1` a `v1.1.9` nos commits reescritos, ou removê-las;
   - republicar só as releases necessárias, com instaladores reconstruídos.
6. **Suporte do GitHub:** abrir o pedido de remoção de dados sensíveis (*sensitive data removal*) para:
   - expurgar os commits antigos que continuam acessíveis por hash e pelos `refs/pull/*`;
   - expurgar as visualizações em cache.
7. **Clones e cópias:** todos os colaboradores apagam os clones antigos e clonam de novo; limpar os caches do CI, os artefatos antigos do Actions e as cópias locais (inclusive a pasta `entrega/`).
8. **Prevenção (implementada nesta entrega, commits locais):**
   - `scripts/check_sensitive_data.py`: varre os arquivos do Git e falha (código 1) com planilha, exportação ou banco versionado, CPF/CNPJ com dígito verificador válido, celular fora da faixa fictícia `9 0000-xxxx` e IMEI/ICCID não sintéticos. A saída mostra só arquivo, linha, tipo e valor mascarado.
   - Modo `--referencia planilha.xls|.xlsx|.csv`: compara também com os valores das colunas de dados pessoais (CPF/CNPJ, telefone, contrato, IMEI/ICCID, protocolo e nomes) de planilhas reais **locais**, que nunca entram no Git. É o teste mais forte antes de qualquer push ou release.
   - `tests/test_sensitive_data.py`: roda o verificador no repositório inteiro e testa cada detector. O CI já executa todos os `tests/test_*.py` (`unittest discover`), então nenhum workflow precisou ser alterado.
   - Sensibilidade conferida: aplicado aos arquivos atuais da `main` pública, o verificador acusa os valores reais listados na seção 2.2.
   - `.gitignore` bloqueia `*.xls`, `*.xlsx`, `*.xlsm`, `*.xlsb`, `*.ods`, `*.csv` (exceto `tests/fixtures/`) e bancos `*.db`/`*.sqlite`.
   - Convenção dos dados fictícios: CPF/CNPJ com dígito verificador **inválido** de propósito (inclusive o gerador `cpf(n)` dos testes), celulares `DD 9 0000-xxxx`, IMEI/ICCID com sequência de zeros e contratos `70xxxxxx`.

## 6. O que libera a publicação

1. Autorização específica para os passos 1 a 7.
2. Execução da reescrita e da verificação (passo 4) com 0 ocorrências.
3. Confirmação do suporte do GitHub (passo 6), ou decisão documentada do responsável de prosseguir sem ela.

Enquanto isso, os commits desta entrega ficam locais e são entregues ao usuário como *git bundle* incremental, que não contém o histórico antigo.
