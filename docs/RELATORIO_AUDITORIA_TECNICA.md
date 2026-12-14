# Relatório de auditoria técnica — Auditoria de Vendas TIM · Grupo Telecel

**Versão entregue:** 1.1.0 (regras `2026.12.14-r6`, esquema de histórico 3)
**Base auditada:** `main` @ `538fb454df2079b8eb866714c26eb12aeb8efb75`
**Branch de trabalho:** `claude/auditoria-completa-telecel`
**Data:** 14/12/2026

Este relatório lista os problemas encontrados, como foram corrigidos e o que ainda falta. O que depende da TIM, da gerência ou de um ambiente real está em [`HOMOLOGACAO.md`](HOMOLOGACAO.md). As regras de negócio estão em [`../DOCUMENTACAO_REGRAS_DO_SISTEMA.md`](../DOCUMENTACAO_REGRAS_DO_SISTEMA.md).

> **Caminhos:** depois da reorganização do repositório, `audit-*.js`, `script.js` e `styles.css` ficam em `src/`; as imagens em `assets/`; a biblioteca Excel, `cpexcel.js` e as licenças em `vendor/`. Este relatório cita os arquivos pelo nome.

## 1. Inventário

| Camada | Arquivos | Observação |
|---|---|---|
| Interface (navegador/WebView2) | `index.html`, `styles.css`, `script.js` | `script.js` virou só controlador da tela; as regras saíram dele. |
| Motor de auditoria (novo) | `audit-engine.js`, `audit-report.js` | Sem DOM, carregado igual pelo navegador e pelo Node (testes). |
| Regras | `audit-match.js`, `audit-products.js` (119 acessórios TIM), `audit-thales.js` | Escopo, vínculo, catálogo e deduplicação. |
| Histórico local | `audit-store.js` (IndexedDB) | Agora com versão de esquema e migração. |
| Agente CBCF local | `both-local/agent.py`, `both-local/audit_helpers.py` | FastAPI + Playwright em `127.0.0.1:8765`. |
| Desktop | `desktop/launcher.py`, `desktop/static_server.py` (novo), `desktop/build-windows.ps1`, `desktop/TelecelBoth.iss`, `INICIAR.bat` | WebView2 + PyInstaller + Inno Setup. |
| API central | `server/app.py`, `server/alembic/`, `server/backup_postgres.py`, `server/docker-compose.yml` | FastAPI + SQLAlchemy + PostgreSQL. |
| CI | `.github/workflows/validate.yml`, `.github/workflows/windows-installer.yml` | Reescritos. |
| Versão | `VERSION`, `scripts/check_version.py` (novos) | Fonte única de versão. |
| Terceiros (não editados) | `xlsx-js-style.bundle.js`, `cpexcel.js`, licenças (`xlsx.full.min.js` foi removido depois da 1.1.2 por não ser usado) | — |

## 2. Commits da entrega

| Commit | Conteúdo |
|---|---|
| `7ededf7` | Remove planilha com dados reais de clientes e bloqueia planilhas, perfis e `.env` no Git. |
| `9bedc85` | Regras de escopo: Dependente/Express/Fit, migração pré→pós, produto prevalece, eSIM, fallback. |
| `9906fc5` | Motor testável (`audit-engine.js`) e relatório Excel (`audit-report.js`). |
| `026acdb` | Agente CBCF: GSM não consultado fica pendente, "sem contrato" só com mensagem explícita, CORS/Host. |
| `0fba6c2` | Segurança: API central, sincronização incremental, servidor local restrito. |
| `13b55bd` | Interface: rolagem preservada, progresso CBCF separado, celular, detalhes completos. |
| `b5d6f88` | Testes do fluxo completo (36 casos obrigatórios + regressões, importação, volume, concorrência). |
| `4804b77` | Versão 1.1.0 única, CI completa, release só por tag nova depois dos testes. |
| `de2278b` | Remove a flag que escondia a automação do portal; testes que fixam as decisões pendentes (R7–R9, eSIM, fallback, vigência). |
| `b217da3` | Documentação alinhada ao código, este relatório, matriz de homologação, README e CHANGELOG. |

## 3. Problemas encontrados e corrigidos

Severidade: **CRÍTICO** (vazamento de dados, falso erro ou aprovação indevida em massa, exposição de rede), **ALTO** (regra de negócio errada ou perda de vendas elegíveis), **MÉDIO** (resultado incorreto em casos específicos, robustez, UX que induz a erro), **BAIXO** (documentação, rótulos, manutenção).

A coluna "Teste" aponta o teste automatizado que reproduz o caso e hoje passa.

### CRÍTICO

| # | Arquivo / função | Causa | Efeito | Reprodução | Correção | Teste |
|---|---|---|---|---|---|---|
| C1 | `auditoria-vendas-telecel-released.xlsx` (raiz) | Planilha exportada com dados reais commitada | Nomes, GSMs e ICCIDs de clientes no repositório | Abrir o arquivo em `538fb45` | Arquivo removido; `.gitignore` bloqueia `*.xlsx/*.xls/*.csv` (exceto fixtures), perfis de navegador, logs e `server/.env`. **O histórico ainda contém o arquivo** (ver L1). | — |
| C2 | `INICIAR.bat` | Usava `python -m http.server`, que escuta em todas as interfaces e lista diretórios | Pasta do aplicativo, incluindo perfil CBCF e planilhas, acessível pela rede local | Rodar `INICIAR.bat` e abrir `http://<ip-da-máquina>:8000/` de outro computador | Novo `desktop/static_server.py`: só `127.0.0.1`, lista branca de arquivos, conferência de Host, sem listagem, cabeçalhos de segurança. Usado pelo launcher e pelo `.bat` | `tests/test_static_server.py` |
| C3 | `both-local/agent.py` `batch_fidelities` | Quando o login expirava no meio do lote, as vendas dos GSMs restantes não tinham resultado e eram lidas como "sem contrato" | Falso **Erro de fidelidade — Fidelidade não criada** em massa | Lote interrompido por sessão expirada | Avaliação por venda extraída para `audit_helpers.evaluate_sale_checks`; GSM não consultado = `cbcf_not_queried` (pendente) | `tests/test_audit_helpers.py` (SaleCheckTests), caso 27 |
| C4 | `agent.py` / `audit_helpers.py` | "Nenhum contrato" era concluído quando a tabela não aparecia, mesmo sem mensagem do portal; abas de fidelização vazias sem mensagem contavam como "sem fidelização" | Falso erro de fidelidade quando a página não carregava ou mudava de layout | Tela de resultado sem tabela e sem mensagem | `no_contract_found` só com mensagem explícita de ausência **e** pesquisa por CPF/CNPJ concluída; senão `search_result_unrecognized`/`fidelity_read_incomplete` (pendente) | `test_audit_helpers.py` |
| C5 | `both-local/agent.py` CORS | Aceitava origem `null` e uma origem externa fixa (GitHub Pages) | Qualquer página aberta no navegador (ou iframe isolado) podia acionar o agente CBCF local com a sessão do operador | `fetch("http://127.0.0.1:8765/...")` a partir de `Origin: null` | CORS só para a interface local (`8000`/`5500`) e `BOTH_EXTRA_ORIGINS` explícito; `TrustedHostMiddleware` contra DNS rebinding | `tests/test_agent_security.py` |

### ALTO

| # | Arquivo / função | Causa | Efeito | Reprodução | Correção | Teste |
|---|---|---|---|---|---|---|
| A1 | `audit-match.js` Dependente / Express / Fit | Dependente só era reconhecido pelo código da operação, então plano Dependente indicado na modalidade ou no nome do plano era consultado no CBCF; e a regra inicial desta entrega o excluía da auditoria, quando o correto é auditar e não consultar no CBCF | Dependente indevidamente enviado ao CBCF (falso erro de fidelidade) | Operação "ATIVACAO" com plano "TIM Black Dependente" | Detecção por tokens em operação, modalidade e plano; Dependente entra na auditoria e não exige CBCF; só Express/Fit (ativação/migração) são excluídos | Casos 3, 4, 10, 19, 5–8, R10 |
| A2 | `audit-match.js` pré-pago | Migração pré→pós era tratada como pré-pago puro | Vendas elegíveis excluídas | "Migração Pré para Pós" com plano TIM Black | Pré-pago puro só quando o **destino** é pré-pago | Caso 21 |
| A3 | `audit-match.js` `requiresCbcfForSale` | Ativação genérica de plano comum não exigia CBCF nem documento de plano faturado | Aprovação sem fidelização | "Ativação TIM Black sem aparelho" | Ativação/migração para plano comum faturado exige CBCF e documento | Casos 1, 2 |
| A4 | `audit-match.js` eSIM | eSIM detectado por substring ("Controle **Sim**ples") | Vendas legítimas excluídas como eSIM | Plano "TIM Controle Simples" | eSIM por token; "troca de SIM" reconhecida como troca de chip | `test_audit_match.js` (eSIM/Controle Simples) |
| A5 | `audit-match.js` `compareOperationFields` / classificação | Categoria procurada era `acessorio`, mas o classificador devolvia `acessorio_tim`/`acessorio_terceiro`; o serial do acessório também caía no campo IMEI | Serial de acessório nunca era comparado; acessório podia gerar falsa divergência de IMEI | Datasys acessório TIM com serial ≠ Serial Acessório do Thalles | Serial de acessório em campo próprio, comparado só com Serial Acessório | Caso 32 |
| A6 | `audit-match.js` `buildFallbackMatches` | Regex `\\D` (escape duplo) não removia pontuação; linha Thalles podia ser usada no fallback e no vínculo principal | Fallback quase nunca casava; quando casava, uma linha Thalles podia sustentar duas vendas | CPF com pontuação nas duas fontes | Regex corrigida; linhas com protocolo presente nas duas fontes reservadas ao vínculo principal; linha usada não é reaproveitada | Caso 22, `test_audit_match.js` (fallback com pontuação) |
| A7 | `script.js` (classificação espalhada) | Painel, Excel e servidor contavam categorias com lógicas diferentes | Totais divergentes entre tela, Excel e histórico central | Auditoria com pendências de CBCF | Classificação única `resultState`/`summarizeResults` em `audit-engine.js` | R6 |
| A8 | `script.js` estado final | Operação não reconhecida, com vínculo e Green, podia ser aprovada | Aprovação sem regra de negócio | Operação "XPTO" com vínculo e Green | `nao_classificada` → pendente "análise manual" | R1 |
| A9 | `script.js` cruzamento | Linhas sem GSM ficavam fora do grupo do protocolo; Thalles sem par era contado por linha | Venda duplicada e exclusivos Thalles inflados | Protocolo com uma linha sem GSM | Grupo por protocolo inclui linhas sem GSM; Thalles sem par agrupado por protocolo | R2, R3 |
| A10 | `agent.py` leitura de fidelizações | Clicava em controles da linha sem conferir o rótulo real | Risco de acionar editar/excluir/cancelar no CBCF | Linha com botões de ação | Só controles de consulta/detalhe; rótulo real conferido antes do clique; verbos proibidos bloqueados | `test_audit_helpers.py` (`is_safe_detail_control`) |
| A11 | `server/app.py` PUT/POST | Checkpoint podia substituir os resultados por uma lista menor | Perda de vendas no histórico central | PUT com `results: []` numa auditoria concluída | 409 quando o checkpoint reduziria resultados de auditoria concluída | `test_central_api.py` |
| A12 | `server/app.py` | Sem limite de tentativas de login; id de auditoria livre; tipo de arquivo vindo do cliente; lojas inativas visíveis | Força bruta, ids previsíveis, upload de conteúdo arbitrário, acesso a loja desativada | Ver testes | Limite 5/e-mail e 20/IP em 15 min (429); UUID; assinatura binária, tipo definido pelo servidor, nome saneado, `nosniff`; lojas inativas ocultas; senha inicial ≥ 12 | `test_central_api.py` |
| A13 | `server/app.py` + `script.js` sincronização | Cada checkpoint reenviava tudo e dois envios simultâneos podiam sobrescrever um ao outro | Atualização perdida; tráfego alto em auditorias grandes | Dois checkpoints concorrentes | `PATCH /api/audits/{id}/results` só com alterações, mesclado por id, concorrência otimista (`revision`) | `test_central_api.py` (concorrência) |
| A14 | `audit-thales.js` duplicidade | Conflito não considerava serial de acessório, contrato, CPF/CNPJ e data; operação comparada sem normalizar | Duplicidade com contrato/cliente diferentes aprovada automaticamente; falso conflito por acento | Mesmo ID de pacote com contratos diferentes | Campos acrescentados; operação/modalidade normalizadas | Caso 25, `test_audit_thales.js` |
| A16 | `audit-engine.js` `aliases.modality` | O cabeçalho real do Datasys é **`Modalidade Venda`**, que não estava na lista de apelidos (só `modalidade de venda`); o motor usava a descrição do chip (`TIMCHIP PLANO POS TRIPLO…`) como operação | Em arquivo real, 146 de 167 registros ficavam "não classificados" e as operações de plano (upgrade, ativação, portabilidade, migração) não eram reconhecidas | Importar o Datasys real (`relPlanilhaVendasTimExport`) | Apelido `modalidadevenda` acrescentado | R11 |
| A17 | `audit-match.js` `operationKinds` | `DEPENDENTE FAMILIA + CHIP` (ativação de dependente) não tem palavra de ativação | Dependente ativado ficava pendente "não classificada" mesmo sendo auditável | Linha real com essa modalidade | Dependente + chip, sem troca, conta como ativação | R11 |
| A18 | `audit-engine.js` `convertSheet` | A coluna "Contrato" do Datasys real traz o número da linha sem DDD ou o protocolo (21 de 24 contratos num arquivo real) | Vendas Green viravam "Documentação não enviada" (o Thalles não traz contrato nos pacotes de plano) e o CBCF reportava "Contrato exato não localizado" | Auditoria real com 13 erros de documentação | Valor igual à linha/protocolo é desconsiderado como contrato e registrado no Cruzamento | R13 |
| A19 | `audit-match.js` `scopeExclusionReason` | Tentativas do Thalles sem pacote (sem operação/GSM/plano) e alterações cadastrais eram tratadas como vendas | ~41 de 96 registros reais inflavam "Pendentes" e "Com erro" | Mesma auditoria real | Saem das vendas com motivo próprio no resumo (D12) | R14 |
| A20 | `audit-match.js` `buildFallbackMatches`, `audit-engine.js` `concludeUnmatched` | Registros sem protocolo comum (IMEI igual, contrato igual, upgrade com 1–3 dias de diferença) não eram vinculados, e todo registro sem par ficava pendente | Relatório real com 19 pendentes de vínculo sem conclusão | Mesma auditoria real | Novos vínculos alternativos e conclusão definitiva (erro ou fora do escopo) quando não há candidato | R15, R16 |
| A15 | `server/backup_postgres.py` | Duas docstrings antes de `from __future__` (SyntaxError) | Script de backup não executava | `python server/backup_postgres.py` | Docstring única; arquivo incluído na compilação da CI | CI (`py_compile`) |

### MÉDIO

| # | Arquivo / função | Causa | Efeito | Correção | Teste |
|---|---|---|---|---|---|
| M1 | Leitura de planilhas | Cabeçalho procurado contando linhas vazias; número de linha sem considerar linhas em branco nem início do intervalo | Cabeçalho não encontrado; "linha de origem" errada nas evidências | 12 primeiras linhas não vazias; índice original + deslocamento do `!ref` | I1, I3 |
| M2 | Datas do Excel | Leitura com formato `m/d/aa` | Dia e mês invertidos | Número de série → `AAAA-MM-DD` antes da leitura | I4 |
| M3 | CSV | Um separador e uma codificação | Colunas fundidas, acentos corrompidos | `;` `,` tab `|`, aspas, UTF-8 com fallback Windows-1252 | I2 |
| M4 | Upload na interface | Sem validação de tipo, tamanho e conteúdo | Arquivo errado travava ou gerava resultado vazio sem explicação | Extensão, ≤ 60 MB, assinatura | I5 |
| M5 | `audit_helpers.contract_number_matches` | Célula inteira aceita mesmo com outros campos | Contrato associado a número parecido | Célula inteira só com dígitos/separadores; senão token rotulado | `test_audit_helpers.py` |
| M6 | `audit_helpers.parse_audit_date` | 8 dígitos ambíguos, anos absurdos, data com hora | Vigência calculada com data errada | AAAAMMDD/DDMMAAAA só sem ambiguidade, 1900–2100, hora ignorada | `test_audit_helpers.py` |
| M7 | Inferência por GSM único | Não exigia data da venda | Contrato inferido sem poder conferir vigência | Data obrigatória | `test_audit_helpers.py` |
| M8 | Data da venda | Data podia vir do Thalles | Vigência comparada com data de registro, não de venda | Datasys como fonte principal | R7 |
| M9 | `script.js` seleção | Selecionar venda recriava a lista | Rolagem voltava ao topo | Só classes e painel atualizados | `ui_import_smoke.py` |
| M10 | Progresso | "100% analisado" com CBCF pendente | Impressão de auditoria concluída | Conciliação e CBCF exibidos separados | `ui_import_smoke.py` |
| M11 | `styles.css` celular | Rolagem horizontal, textos cortados | Tela inutilizável no celular | Regras ≤ 560 px | `ui_import_smoke.py` |
| M12 | Excel "Vendas conferidas" | Listava todo vínculo confirmado, aprovado ou não | Totais do Excel ≠ tela | Só aprovadas; Resumo com os mesmos totais e ignorados por motivo | X1, R6 |
| M13 | Desempenho | Documentação avaliada contra todas as linhas Thalles (quadrático) e normalização repetida | 20 mil vendas ≈ 57 s | Conjunto de contratos pré-calculado e memoização: ≈ 3–4 s | V1 |
| M14 | Histórico | Auditorias antigas sem versão | Restauração com campos ausentes; regras antigas sem aviso | `migrateAuditRecord`, aviso de regras desatualizadas | H1 |
| M15 | `script.js` id de auditoria | Fallback sem `crypto.randomUUID` não gerava UUID v4 | Id recusado pela API | UUID v4 por `getRandomValues` | `ui_import_smoke.py` |
| M16 | `agent.py` `--disable-blink-features=AutomationControlled` | Flag escondia do portal que o navegador é automatizado | Contraria a regra de não contornar mecanismos de segurança | Flag removida (ver H06 em `HOMOLOGACAO.md`) | `test_agent_security.py` |
| M17 | CI / versão | README com notas 1.0.9–1.0.11, instalador com versão fixa, cache sem versão; release podia sair sem testes e reaproveitar tag | Versão publicada ≠ código; instalador não testado | `VERSION` + `check_version.py`; release só em tag `v<VERSION>` nova depois da CI, com SHA-256 conferido | `test_version.py`, CI |
| M19 | `audit-engine.js` `classifyItemSerial` (Thalles) | A palavra "aparelho" em "PF N/A Ativação **Sem Venda de** Aparelho/Acessório…" ativava a classificação de aparelho | Pacote de documentação de plano/Fibra classificado como venda de aparelho | Linha real do Thalles com essa operação | A expressão "sem venda de aparelho/acessório" é removida antes do teste | R12 |
| M18 | `tests/ui_import_smoke.py` | SyntaxError (duas docstrings) | O smoke de interface nunca rodava | Corrigido, alinhado às regras e incluído na CI | CI |

### BAIXO

| # | Onde | Problema | Correção |
|---|---|---|---|
| B1 | `docs/REGRAS_DO_SISTEMA.md` §6.5 | Dizia que migração sem produto fica fora do escopo, contrariando a regra (entra) | Reescrito |
| B2 | Mesmo arquivo | Duas seções 6.6; limitação de serial de acessório já corrigida; CI descrita incompleta | Renumerado (6.7–6.9), seções 10.5, 20 e 21 atualizadas |
| B3 | Interface | Rótulos "Reprovadas" e "Liberadas" misturados com "pendente" | "Aprovadas / Com erro / Pendentes (não é reprovação)" |
| B4 | `README.md` | Notas de versões antigas contraditórias | README reescrito; histórico em `CHANGELOG.md` |

## 4. Limitações restantes

| # | Limitação | Impacto | O que fazer |
|---|---|---|---|
| L1 | O histórico do Git ainda contém `auditoria-vendas-telecel-released.xlsx` (dados reais) | Quem clonar o repositório consegue recuperar o arquivo | Decisão do responsável: reescrever o histórico (`git filter-repo --path auditoria-vendas-telecel-released.xlsx --invert-paths`) com push forçado coordenado, e avaliar comunicação conforme a LGPD. Não feito aqui porque é irreversível em `main`. |
| L2 | CBCF real não foi testado | Seletores, mensagens de "nenhum resultado"/aba vazia e controles de detalhe só foram validados com simulação | Homologação com operador (H01–H06) |
| L3 | Instalador Windows não foi gerado nesta entrega | Sem `.exe`, sem hash e sem Release desta versão | Executar o workflow em Windows (CI) ou `desktop/build-windows.ps1 -RequireInstaller` |
| L4 | Limite de tentativas de login da API fica na memória do processo | Reinício zera; vários processos não compartilham contagem | Em produção com vários workers, usar proxy com limite ou armazenamento compartilhado |
| L5 | Token da API central em `sessionStorage` | Um XSS na interface poderia lê-lo | A interface escapa todo valor exibido; manter CSP e não carregar scripts externos |
| L6 | Cabeçalhos novos fora dos aliases | Campos ficam vazios → pendência (não aprovação) | Acrescentar alias em `audit-engine.js` com teste |
| L7 | Layout do CBCF | Mudança no portal pode deixar consultas pendentes | Atualizar o agente; o efeito é pendência, nunca aprovação |
| L8 | Criptografia em repouso, backup e retenção do servidor central | Dependem da implantação | Checklist de implantação (H18) |
| L9 | Regras que dependem da gerência | Implementadas de forma conservadora | Matriz em `HOMOLOGACAO.md` (H07–H14) |

## 5. Validação executada nesta entrega (automatizada, Linux)

| Suíte | Resultado |
|---|---|
| `python scripts/check_version.py` | Versão consistente: 1.1.0 |
| `py_compile` (agente, auxiliares, launcher, servidor local, API, backup, scripts, smoke) | OK |
| `node --check` em todos os `.js` do projeto e dos testes | OK |
| `python -m unittest discover -s tests` | 47 testes OK (auxiliares CBCF 25, segurança do agente 5, API central 10, servidor local 5, versão 2) |
| `node tests/test_audit_match.js` | OK |
| `node tests/test_audit_thales.js` | OK |
| `node tests/test_excel_export.js` | OK |
| `node tests/test_audit_pipeline.js` | 55 testes OK (36 casos obrigatórios + regressões, importação, histórico, volume, concorrência); 20 mil vendas em ≈ 3–4 s |
| `tests/ui_import_smoke.py` (Chromium headless) | OK: 44 vendas, 2 aprovadas, 42 pendentes, 0 erros; titularidade excluída; rolagem; celular; restauração; Excel com 8 abas, cores e filtros |

**O que não foi testado:** CBCF real, build/instalação Windows, WebView2, PostgreSQL real (a API foi testada com SQLite), planilhas reais (não foram usadas, por conterem dados de clientes). Nenhum teste manual em Windows foi feito.
