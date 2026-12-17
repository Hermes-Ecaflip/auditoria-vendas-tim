# Matriz de homologação — Telecel Both 1.2.0

Este documento separa o que foi **validado automaticamente**, o que **precisa de teste manual** num ambiente real e o que **depende de decisão da TIM ou da gerência**. Nenhum item abaixo deve ser dado como homologado sem a evidência indicada.

> **CBCF:** todos os testes automatizados usam CBCF **simulado**. Eles provam a lógica de decisão (o que vira erro, pendência ou aprovação), mas **não** provam que o agente lê corretamente o portal real. A consulta real precisa ser homologada por um operador autorizado, com login e MFA feitos por ele.

Legenda de situação: **Automatizado OK** (coberto por teste na CI e passando) · **Pendente — manual** (precisa de execução em ambiente real) · **Pendente — decisão** (regra implementada de forma conservadora, aguardando confirmação).

## 1. Itens validados automaticamente

| # | Item | Evidência | Situação |
|---|---|---|---|
| T01 | 36 regras obrigatórias de escopo, produto, vínculo, duplicidade, documentação, CBCF e categorias | `tests/test_audit_pipeline.js` casos 1–36 | Automatizado OK |
| T02 | Totais iguais no painel, no Excel e no servidor | `test_audit_pipeline.js` R6 | Automatizado OK |
| T03 | Importação: cabeçalho deslocado, linhas em branco, nomes alternativos, máscaras, datas, CSV (`;` `,` tab, UTF-8/Windows-1252), várias abas, arquivo inválido | I1–I6 | Automatizado OK |
| T04 | Histórico antigo migrado sem perder vendas | H1 | Automatizado OK |
| T05 | Volume: 20.000 vendas em menos de 30 s (medido ≈ 3,5 s) | V1 | Automatizado OK |
| T06 | Decisões do agente CBCF: contrato exato, inferência segura, datas, vigência inclusiva, abas vazias, "nenhum resultado" explícito, GSM não consultado, controles proibidos | `tests/test_audit_helpers.py` | Automatizado OK |
| T07 | Agente local: CORS, Host, sem flag que esconda a automação | `tests/test_agent_security.py` | Automatizado OK |
| T08 | API central: login, limite de tentativas, isolamento por loja, loja inativa, upload/download, PATCH incremental, concorrência, cabeçalhos | `tests/test_central_api.py` (SQLite) | Automatizado OK |
| T09 | Servidor local da interface: só loopback, lista branca, sem listagem | `tests/test_static_server.py` | Automatizado OK |
| T10 | Interface no Chromium: importação, CBCF simulado, rolagem preservada, celular, restauração após recarregar, Excel (8 abas, cores, filtros) | `tests/ui_import_smoke.py` | Automatizado OK |
| T11 | Versão única em README, instalador, cache da interface, APIs e tag | `tests/test_version.py`, `scripts/check_version.py` | Automatizado OK |
| T12 | Regras oficiais da gerência (16/12/2026) e itens A–G da missão: documentação do Thalles (regra 4), cancelados, Diversos, repetições, aparelho + acessório, vínculo, Fibra pelo CPF | `tests/test_regras_gerencia.js` (46 cenários) | Automatizado OK |
| T13 | Fluxo do agente com CBCF **simulado**: Fibra sem GSM pelo CPF, plano e Fibra no mesmo GSM, contrato e fidelização cancelados, sessão expirada no meio do lote (nova tentativa única), login não confirmado (pausa sem perder consultas), resposta sem CPF/GSM completos | `tests/test_cbcf_agent_flow.py` (12 casos) | Automatizado OK |
| T14 | Interface 1.2.0: avatar do Both (aguardando, trabalhando, problema, concluído), painel com ignoradas e conclusão real (nunca 100% com pendências), auditoria do histórico identificada, filtro por cliente, exportação só de erros, telas de 360 a 1920 px sem rolagem horizontal | `tests/ui_import_smoke.py` e verificação visual com Playwright | Automatizado OK |
| T15 | Prevenção de dados pessoais: nenhum CPF/CNPJ válido, telefone, IMEI, ICCID ou planilha real nos arquivos versionados | `tests/test_sensitive_data.py`, `scripts/check_sensitive_data.py` | Automatizado OK |

## 2. Testes manuais em ambiente real

| # | Item | Como validar | Responsável | Situação |
|---|---|---|---|---|
| H01 | Login no CBCF pelo operador e detecção de sessão (botão LOGOUT) | Abrir o Both, clicar em abrir CBCF, autenticar (incluindo MFA) e confirmar que o painel mostra sessão ativa | Operador TIM | Pendente — manual |
| H02 | Pesquisa por GSM com contrato conhecido | Escolher 5 vendas reais já conferidas à mão; comparar contrato e fidelizações lidas pelo agente com a tela do CBCF | Operador + auditoria | Pendente — manual |
| H03 | Mensagem real de "nenhum resultado" | Pesquisar um GSM sem contrato; confirmar que o texto do portal é reconhecido (`has_explicit_no_result_message`). Se não for, a venda fica pendente (`search_result_unrecognized`) e o padrão precisa ser acrescentado | Operador | Pendente — manual |
| H04 | Abas Fidelizações Correntes/Terminadas e mensagem de aba vazia | Contrato com fidelização corrente, contrato só com terminadas e contrato sem nenhuma | Operador | Pendente — manual |
| H05 | Controles de detalhe da fidelização | Confirmar que o agente só abre controles de consulta e nunca editar/excluir/cancelar/inativar; registrar os rótulos reais | Operador + TI | Pendente — manual |
| H06 | Funcionamento sem a flag `AutomationControlled` | Repetir H01–H04. Se o portal bloquear o navegador automatizado, **não** reativar a flag: tratar com a TIM a forma autorizada de acesso | TI + TIM | Pendente — manual |
| H07 | Pesquisa complementar por CPF/CNPJ | GSM sem contrato cujo titular tem outros números; conferir GSMs relacionados e mascaramento do documento | Operador | Pendente — manual |
| H08 | Planilhas reais anonimizadas | Rodar uma auditoria com Datasys/Thalles reais de um período fechado e comparar, venda a venda, uma amostra de pelo menos 50 resultados (aprovadas, erros, pendentes e ignoradas) com a conferência manual | Auditoria Telecel | Pendente — manual |
| H09 | Serial de acessório TIM com dados reais | Confirmar em qual coluna o Datasys traz o serial do acessório e se ele bate com "Serial Acessório" do Thalles | Auditoria Telecel | Pendente — manual |
| H10 | Build e instalação Windows | Workflow `windows-installer.yml` ou `desktop/build-windows.ps1 -RequireInstaller`; instalar em Windows limpo; abrir; testar atalho com aceleração; desinstalar | TI | Pendente — manual |
| H11 | WebView2 e diálogo de salvar Excel | Exportar os três relatórios pelo aplicativo instalado | TI | Pendente — manual |
| H12 | API central em servidor real | PostgreSQL, HTTPS por proxy, firewall, contas por loja, sincronização incremental de uma auditoria grande | TI | Pendente — manual |
| H13 | Backup e restauração | `python server/backup_postgres.py`, restaurar em banco isolado e conferir auditorias e arquivos (volume `both-files` tem backup próprio) | TI | Pendente — manual |
| H14 | Uso sem servidor central | Auditoria completa sem login; fechar e reabrir; restaurar do histórico local | Auditoria Telecel | Pendente — manual (coberto em parte por T10) |
| H15 | Interface servida de outra origem (ex.: GitHub Pages) | Só se for usado: definir `BOTH_EXTRA_ORIGINS` no agente e `BOTH_CORS_ORIGINS` na API; por padrão essas origens são recusadas | TI | Pendente — manual |
| H16 | Cadastro com vários contratos e venda sem número de contrato | Pesquisar no CBCF um GSM cujo cadastro tenha mais de um contrato (ex.: móvel + Fibra + outra linha); conferir que o Both escolhe o contrato da linha cujo telefone é o GSM da venda e que a tela mostra "Associação pelo telefone". A estrutura da lista (Telefone · Código do Contrato · Status) foi vista nos logs de 9/12, ainda sem teste ponta a ponta | Operador | Pendente — manual |
| H17 | Fidelização de aparelho e de Fibra (desde 1.1.3; regra atual desde 1.2.0) | Consultar no CBCF uma venda de aparelho e uma de Fibra reais: conferir que a Fibra é associada à linha "Fiber" da lista ("Associação pelo tipo"), que o aparelho não é associado à Fibra e qual "Motivo" a fidelização do aparelho e da Fibra mostra. Pela regra 6/7, a fidelização precisa ter motivo compatível com a operação e ter começado em até 15 dias (o dia da venda é o dia 1). Os motivos reais encontrados validam ou corrigem a tabela provisória de motivos (decisão G10) | Operador + gerência | Pendente — manual |
| H18 | Cliente com vários códigos na tela "Buscar Clientes" (desde 1.1.6) | Consultar o GSM de um cliente com Fibra e linha móvel em contas diferentes: conferir que a Fibra é associada à conta de Fibra e a linha à conta móvel, e que o título da conta de Fibra é reconhecido como Fibra. Caso real de 15/12/2026: Fibra fidelizada acusada como "Fidelidade não criada" na 1.1.5 | Operador | Pendente — manual |
| H19 | Fibra sem GSM consultada pelo CPF (desde 1.2.0) | Escolher uma venda de Fibra real sem GSM no Datasys: conferir que o Both acha a conta "Fiber" pelo CPF ("Associação pelo CPF/CNPJ") e que um CPF só com contas móveis fica pendente ("cadastro sem conta de Fibra"), nunca aprovado por contrato móvel | Operador | Pendente — manual |
| H20 | Contrato e fidelização cancelados (desde 1.2.0) | Consultar um contrato com status "Cancelado" e uma fidelização cancelada: conferir que o texto real do CBCF é reconhecido e que a venda fica pendente (decisão G2), sem erro | Operador | Pendente — manual |
| H21 | Sessão do CBCF expirada no meio do lote (desde 1.2.0) | Iniciar um lote grande e deixar a sessão expirar (cerca de 15 min sem interação): o Both pede novo login e repete a consulta uma vez; sem login, pausa com "AGUARDANDO LOGIN NO CBCF" e o botão Retomar continua de onde parou | Operador | Pendente — manual |
| H22 | Instalador 1.2.0 | Instalar escolhendo outra pasta; atualizar por cima da 1.1.9 e conferir que o histórico continua; desinstalar respondendo "Não" (histórico mantido) e depois "Sim" (apaga `%LOCALAPPDATA%\Telecel\Both`) | TI | Pendente — manual |
| H23 | Evidência de documentação no Thalles (decisão G1) | Para 20 pacotes green reais, comparar o portal do Thalles (documentos anexados) com o "Histórico de Alterações" exportado; levar o resultado à gerência para decidir G1 | Auditoria + gerência | Pendente — manual |
| H24 | Painel e avatar no aplicativo instalado | Rodar uma auditoria real no app (WebView2): avatar muda de estado, a conclusão nunca mostra 100% com pendências, auditoria reaberta aparece como "Histórico" | Auditoria Telecel | Pendente — manual |

## 3. Regras que dependem da gerência ou da TIM

> **1.2.0:** as decisões ainda abertas estão detalhadas, com alternativas, impacto, código dependente e comportamento provisório, em `docs/DECISOES_GERENCIA_PENDENTES.md` (G1 a G11). **G1 (evidência de envio da documentação no Thalles) é crítica:** com a regra 4 estrita e o relatório atual do Thalles, quase nenhuma venda com pacote pode ser aprovada. A tabela abaixo é o histórico das decisões anteriores.

Todas estão implementadas do jeito mais conservador (na dúvida, pendência em vez de aprovação). Cada uma tem teste que fixa o comportamento atual; se a decisão for outra, mudar a regra e o teste juntos.

| # | Pergunta | Comportamento atual | Teste | Situação |
|---|---|---|---|---|
| D01 | Fibra exige fidelização no CBCF? | Sim, desde 1.1.3 (decisão do responsável, 14/12/2026): documento Fibra no Thalles e fidelização própria no CBCF | Caso 36 | Decidido |
| D02 | Troca de plano e portabilidade **para** Express/Fit entram? | Não: Express e Controle Fit ficam fora em qualquer operação (regra da gerência, 15/12/2026) | R8 | Decidido |
| D03 | Qual é a "validação CBCF própria" do acessório TIM? | Exige fidelização vigente na data da venda, como plano | Casos 13, 14 | Pendente — decisão |
| D04 | Registro só no Thalles com falha comprovada (Red etc.) é erro? | Erro | R9 | Pendente — decisão |
| D05 | Contrato do Datasys ausente em **todo** o Thalles, mesmo sem vínculo da venda, é "Documentação não enviada"? | Erro | Caso 26 | Pendente — decisão |
| D06 | Venda que exige documento, mas sem contrato no Datasys | Não gera erro por isso (conforme a regra recebida); segue as demais validações | `test_audit_match.js` (`contractMissingInDatasys`) | Pendente — confirmar |
| D07 | Várias fidelizações: uma vigente e outra com data incompleta | Vigente (aprova a parte CBCF) | `test_audit_helpers.py` (`test_one_active_period_wins_over_incomplete_row`) | Pendente — decisão |
| D08 | Data da venda: Datasys ou Thalles? | Datasys; Thalles só quando o Datasys não tem data | R7 | Pendente — confirmar |
| D09 | Padrões de "loja não identificada" (códigos de PDV como `CS60_..._A007`) | Ignorados e contados no Resumo | Caso 31 | Pendente — confirmar |
| D10 | Auditorias salvas com regras antigas | Restauradas com aviso "regras desatualizadas"; recomenda-se reprocessar | H1 | Pendente — confirmar |
| D12 | Pacotes só do Thalles **sem operação, sem GSM e sem plano** (AbandonedAPP/AbandonedTIM, Pending, NOT_SAMEPERSON, LIVENESS_ERROR, CPF_NOTFOUND, NOT_FACEMATCH…) são vendas? | Desde a 1.1.2 ficam fora das vendas, contados no resumo como "tentativa sem pacote" ou "identidade reprovada". Pacote com operação/GSM/plano continua auditado mesmo abandonado. Para voltar a contá-los, remover `isThallesAttemptWithoutPackage` de `scopeExclusionReason` | `test_audit_pipeline.js` R14 | Implementado — confirmar |
| D14 | Upgrade/troca de plano registrado no Datasys 1–2 dias depois do pacote no Thalles (mesmo GSM e plano, sem protocolo comum) deve ser vinculado? | Desde a 1.1.2 vincula: GSM + tipo de operação + plano iguais, até 3 dias, únicos nas duas fontes | `test_audit_pipeline.js` R15 | Implementado — confirmar |
| D16 | Registro sem par deve ter conclusão definitiva? | Desde a 1.1.2 (pedido do responsável): sem nenhum candidato do mesmo GSM/CPF do outro lado vira erro ("Não lançada no Datasys" / "Sem pacote no Thalles"); pacote abandonado ou de outro período sai do escopo; com candidato não vinculável continua pendente | `test_audit_pipeline.js` R10, R16 | Implementado — confirmar |
| D15 | A coluna "Contrato" do Datasys traz o número da linha ou o protocolo, não o contrato CBCF | Valor desconsiderado como contrato (fica no Cruzamento); a documentação de plano faturado é comprovada pelo pacote Green vinculado, e o CBCF usa o contrato único do GSM | `test_audit_pipeline.js` R13 | Implementado — confirmar |
| D13 | "Troca de aparelho" e "Troca de acessório" (modalidades reais do Datasys) contam como venda de aparelho/acessório TIM? | Contam como produto. Desde 1.1.4 (regra da gerência), aparelho vendido na base só exige o contrato no Thalles; acessório TIM continua com CBCF | `test_audit_match.js` | Aparelho decidido; acessório pendente |
| D11 | Plano Dependente deve exigir o documento de "Plano faturado" no Thalles? | Sim, desde 1.1.4 (regra da gerência: "dependentes — contrato Thalles"), sem CBCF | `test_audit_match.js` | Decidido |
| D17 | Como o aparelho pré vendido na aba Diversos aparece no Datasys? | Reconhecido pela modalidade "Diversos" / "Aparelho \| Acessórios \| Garantia/Seguro" ou por aparelho com plano/operação pré-pago | `test_audit_match.js`, caso 30c | Pendente — confirmar com uma venda real |
| D18 | Vínculo alternativo pelo cliente e tipo de operação (desde 1.1.8) | Sem protocolo comum, vincula GSM + CPF/CNPJ + família da operação (plano / produto na base / Fibra) em até 3 dias (Fibra: CPF, até 7 dias), par único e plano igual ignorando a versão do catálogo | `test_audit_pipeline.js` N4, N5 | Implementado — conferir na próxima base real se os pares sugeridos estão corretos |
| D19 | Venda sem pacote em data que o Thalles importado não cobre (desde 1.1.8) | Pendente "Fora do período do Thalles" em vez de erro; período pela "Data de Criação" dos pacotes. Venda cujo cliente tem pacote no mesmo dia já usado por outra venda fica pendente | `test_audit_pipeline.js` N2, N7 | Implementado |
| D20 | Plano com versão diferente entre as fontes (desde 1.1.8) | "TIM BLACK A 6.0" (Datasys) × "TIM Black A 9 0" (Thalles) não é divergência; registra "confere (versão diferente)" | `test_audit_pipeline.js` N1 | **Decidido (16/12/2026):** não é erro — só nomenclatura diferente no lançamento; a venda continua válida |
| D21 | Garantia/seguro exige pacote no Thalles? | **Decidido (16/12/2026):** não — empresa parceira, separada da TIM; consta no Datasys, mas não vai ao Thalles nem gera fidelidade. Excluída da auditoria (`garantia_seguro`) | `test_audit_pipeline.js` N7, N8 | Decidido |

## 4. Itens de segurança e repositório

| # | Item | Situação |
|---|---|---|
| S01 | Planilha com dados reais removida da árvore (`7ededf7`) | Feito |
| S02 | **Limpeza do histórico do Git** desse arquivo (`git filter-repo --path auditoria-vendas-telecel-released.xlsx --invert-paths` + push forçado coordenado) e avaliação de comunicação conforme a LGPD | Pendente — decisão do responsável pelo repositório |
| S03 | Segredos (`server/.env`), perfis de navegador e planilhas bloqueados no `.gitignore` | Feito |
| S04 | Sessão CBCF, cookies e perfil nunca enviados à API central | Feito (por construção; conferir em H12) |
| S05 | Verificador automático de dados pessoais na CI (`tests/test_sensitive_data.py`) e valores de teste fictícios | Feito (1.2.0) |
| S06 | Histórico público, tags e instaladores antigos ainda contêm dados reais: **publicação bloqueada** até o saneamento autorizado (plano em `docs/SEGURANCA_DADOS_PESSOAIS.md`) | Pendente — autorização do responsável |

## 5. Critério para liberar em produção

1. CI verde no commit da versão (validate + build Windows).
2. H01–H08 e H10 concluídos com evidência (prints ou planilha de conferência) arquivada fora do repositório.
3. G1 decidido pela gerência (sem isso, quase todas as vendas com pacote ficam pendentes); G2–G11 respondidos ou aceitos como provisórios; regras e testes ajustados se a resposta for diferente do comportamento atual.
4. S02/S06 resolvidos: histórico, tags e instaladores antigos saneados com autorização específica (`docs/SEGURANCA_DADOS_PESSOAIS.md`).
5. Release publicada só pela tag `v1.2.0` (ou superior) gerada pela CI, com SHA-256 conferido.
