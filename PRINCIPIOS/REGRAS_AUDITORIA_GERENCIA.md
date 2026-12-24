# Regras oficiais da auditoria de vendas (respostas da gerência)

> **Atualização de 24/12/2026 (responsável, versão 1.7.4):** aparelho e acessório TIM exigem a própria fidelização no CBCF, inclusive o aparelho vendido na base (regra 2.13) e o produto vendido pela Fibra. Sem ela, erro "Produto sem fidelidade"; a fidelização do plano não comprova o produto. Onde as tabelas abaixo forem diferentes, vale esta nota.

Este documento é a matriz oficial das regras da auditoria Telecel. Ele registra as respostas da gerência (atualização de 16/12/2026) e as regras anteriores que continuam valendo. Onde a resposta da gerência está incompleta ou conflita com o código, o conflito está documentado e a pergunta segue para a gerência (seção 8). Nenhuma regra foi inventada para preencher lacuna.

- Versão das regras no código: `RULES_VERSION = 2026.12.16-r11` (`src/audit-engine.js`).
- Onde cada regra mora no código: classificação e exigências em `src/audit-match.js`; cruzamento, status e totais em `src/audit-engine.js`; avaliação CBCF em `both-local/audit_helpers.py`; coleta CBCF em `both-local/agent.py`; interface em `src/script.js`; Excel em `src/audit-report.js`.
- Princípio final: **é melhor manter uma venda pendente e explicar o motivo do que aprovar sem evidência ou reprovar por falha técnica.**

## 1. Os quatro status (não são sinônimos)

| Status | Quando | Conta como venda? |
|---|---|---|
| **APROVADO** (liberado) | Operação identificada e **todos** os requisitos aplicáveis comprovados (Datasys, Thalles e CBCF quando exigidos). | Sim |
| **ERRO** | Irregularidade **efetivamente comprovada**: pacote inexistente depois de procurar por GSM e CPF, pacote reprovado no Thalles, documentação obrigatória não enviada (registrada no Thalles), venda não lançada no Datasys, divergência de dados entre as fontes, ou fidelização obrigatória ausente depois de uma consulta CBCF **completa**. | Sim |
| **PENDENTE** | Evidência insuficiente, consulta não terminada, falha técnica, ambiguidade ou regra ainda não definida pela gerência. Pendente **não é reprovação**. | Sim |
| **IGNORADO** | Operação **expressamente excluída** da auditoria (lista na seção 2). Aparece só na lista de ignorados, com o motivo. | Não |

Falha técnica (CBCF fora do ar, sessão expirada, leitura interrompida, resposta não reconhecida) **nunca** vira ERRO: fica PENDENTE.

## 2. Operações ignoradas (fora da auditoria)

| Motivo (código) | Exemplo | Regra |
|---|---|---|
| Devolução (`devolucao`) | Tipo Pedido = "Devolução" no Datasys | Regra 2.9: fora da auditoria, nunca conta como venda aprovada, não procura pacote no Thalles, não gera erro de documentação. Motivo exibido: "devolução". |
| Troca de chip isolada (`troca_chip`) | TROCA DE CHIP POS/PRÉ | Regra anterior. Troca de chip junto de operação elegível (ex.: "MIGRAÇÃO CONTROLE + TC") continua na auditoria pela operação principal. |
| Troca de titularidade isolada (`troca_titularidade`) | trc_tit | Regra anterior. |
| eSIM / troca de tecnologia (`esim`) | TROCA DE TECNOLOGIA E-SIM | Regra anterior. |
| Pré-pago puro (`pre_pago`) | ATIVAÇÃO PRÉ-PAGO | Regra anterior. |
| Acessório de terceiro (`acessorio_terceiro`) | Acessório fora da planilha oficial TIM | Regra 2.14: só é acessório TIM o que está na planilha oficial de produtos TIM. |
| Garantia/seguro (`garantia_seguro`) | Seguros e Garantias TIM | Decisão de 16/12/2026: empresa parceira, sem Thalles e sem fidelidade TIM. |
| Alteração cadastral (`alteracao_cadastral`) | alt_cadastro, alt_pfl_fatura | Não é venda. |
| Tentativa no Thalles sem pacote (`tentativa_sem_pacote`, `tentativa_identidade_reprovada`) | Linha Thalles sem operação, GSM e plano | Não existe venda a auditar. |
| Pacote abandonado sem venda (`pacote_abandonado`) | AbandonedAPP/AbandonedTIM sem lançamento no Datasys | Não é venda. |
| Pacote Thalles de outro período (`fora_do_periodo`) | Data fora do período do Datasys | Não é venda deste período. |
| Linha de plano associada a produto (`associado_a_produto`) | Plano no mesmo protocolo de aparelho/acessório TIM | A venda é contada uma vez, pelo produto; a linha do plano fica registrada como evidência da venda. |
| Pacote Thalles de Express/Controle Fit (`plano_express_fit`, só linhas do Thalles) | migr_pre_cont_exp | A venda Express/Fit conta pelo Datasys (regra 2.2); o pacote não é exigido e não é contado de novo. |

## 3. Matriz por operação

Legenda: ✔ exigido · — não exigido · ? indefinido (pergunta na seção 8).

| Operação | Datasys | Thalles (pacote + green) | CBCF | APROVADO quando | ERRO quando | PENDENTE quando | Contagem |
|---|---|---|---|---|---|---|---|
| Ativação (com ou sem aparelho) | ✔ | ✔ | ✔ | vínculo Datasys×Thalles, pacote green e fidelização compatível iniciada no prazo de 15 dias | sem pacote depois da busca por GSM e CPF; pacote reprovado; documentação não enviada; não lançada no Datasys; divergência de GSM/plano/IMEI/CPF; fidelização ausente após consulta completa | vínculo não comprovado; pacote não aprovado ainda; consulta CBCF incompleta, falha técnica, janela de 15 dias aberta, motivo da fidelização não comprovado | 1 venda |
| Migração (com ou sem aparelho) | ✔ | ✔ | ✔ | igual à ativação | igual à ativação | igual à ativação | 1 venda |
| Troca de plano / upgrade (regra 2.11) | ✔ | ✔ | ✔ | igual à ativação | igual à ativação | igual à ativação | todas contam |
| Portabilidade (regra 2.10) | ✔ | ✔ | ✔ | os mesmos requisitos da ativação, sem regra mais permissiva; o GSM provisório e o portado não são divergência | igual à ativação | igual à ativação | 1 venda |
| Dependente (ativação, migração, troca de plano, portabilidade) — regra 2.1 | ✔ | ✔ | — | vínculo Datasys×Thalles e pacote green; com **nome de plano diferente** entre as fontes, só quando outros dados comprovam a correspondência: vínculo pelo protocolo/Ordem Siebel **e** GSM confere ou o mesmo CPF/CNPJ nas duas fontes (anotado no motivo) | sem pacote; pacote reprovado; não lançada | vínculo não comprovado; pacote não aprovado; nome de plano diferente **sem** essa prova (nunca reprova sozinho) | conta no total da loja |
| Plano Express / Controle Fit (regra 2.2) | ✔ | — | — | lançada no Datasys com plano Express ou Controle Fit, sem produto | — (nunca erro de documentação ou fidelidade por falta de Thalles/CBCF) | possível repetição; CNPJ | conta como venda |
| Aparelho pré-pago na aba Diversos (regra 2.3) | ✔ | — | — | aparelho identificado pelo IMEI (8955… é ICCID, nunca IMEI) | — | possível repetição; CNPJ | conta como venda |
| Aparelho vendido na base (regra 2.13) | ✔ | ? (orientação de 15/12 pedia contrato Thalles) | — | pacote green localizado | pacote reprovado; não lançada | **sem pacote no Thalles** (exigência a confirmar); vínculo não comprovado | 1 venda |
| Acessório TIM (regra 2.14) | ✔ | ? (hoje o pacote fid_base é conferido) | ✔ | pacote green e fidelização compatível (motivo de acessório) iniciada no prazo de 15 dias | pacote reprovado; não lançada; fidelização ausente após consulta completa | **sem pacote no Thalles** (exigência a confirmar); consulta incompleta; motivo não comprovado | 1 venda |
| Aparelho + acessório TIM no mesmo pedido (regra 2.12) | ✔ | ✔ | ✔ pelo acessório | **nunca aprovado automaticamente** até a gerência definir a contagem | irregularidade do Thalles comprovada para o pedido | sempre que não houver erro comprovado | 1 registro, com todos os produtos listados (não duplica nem descarta) |
| Fibra (regra 2.15) | ✔ | ✔ | ✔ por CPF | contrato de **Fibra** comprovado e fidelização compatível no prazo | igual à ativação | contrato de Fibra não comprovado; contrato móvel encontrado (não prova Fibra) | 1 venda |
| Venda para CNPJ (regra 2.17) | ✔ | — | — | nunca, até a gerência classificar | nunca, até a gerência classificar | **sempre** (a loja informa que não vende para CNPJ) | conta como pendente |
| Devolução (regra 2.9) | — | — | — | — | — | — | **ignorada** |

### 3.1 Validação do Thalles (regra 2.4)

Um pacote só comprova a venda quando: (1) o pacote é localizado (protocolo/Ordem Siebel ou vínculo alternativo único); (2) o status é **green**; (3) a documentação consta como enviada. O sistema distingue:

| Situação | Status | Texto |
|---|---|---|
| Pacote inexistente (nenhum pacote do mesmo GSM ou CPF depois da busca) | ERRO | "Sem pacote no Thalles" |
| Pacote localizado, ainda não aprovado (Pending, Abandoned, Disabled, vazio) | PENDENTE | "Pacote localizado, mas não aprovado no Thalles (status: …)" |
| Pacote reprovado (red, black, falha de identidade) | ERRO | "Pacote reprovado no Thalles (status: …)" |
| Pacote reprovado com histórico "documento … não enviado" | ERRO | "Documentação não enviada (registrada no Thalles)" |
| Pacote green com histórico "documento … não enviado" e sem registro de "Documento liberado" | PENDENTE | "Pacote green com documentação não enviada no histórico — conferir" |
| Número do contrato do Datasys ausente no pacote (campo vazio no Thalles) | PENDENTE | "Contrato do Datasys não consta no pacote Thalles — conferir a documentação (não é erro por si só)" |
| Pacote apenas existente | nunca aprova sozinho | — |

O relatório exportado do Thalles não tem coluna específica de "documentação enviada". Hoje a evidência disponível é o status green (no histórico, a mudança para green vem com "Documento liberado") e o histórico de alterações. A pergunta sobre o campo oficial está na seção 8.

## 4. Regras CBCF

### 4.1 Quando consultar (regra 2.5)

O CBCF é consultado sempre que a operação exige fidelização (seção 3), **mesmo quando o Datasys traz "Fidelização Plano = NÃO"**. A coluna do Datasys não dispensa a consulta. Exceções sem CBCF: dependente, Express/Controle Fit, aparelho pré da aba Diversos, aparelho vendido na base, operações ignoradas.

### 4.2 Busca do contrato (regras 2.8 e 2.15)

1. Busca pelo **GSM** da venda (na portabilidade, também o GSM portado informado).
2. Sem contrato pelo GSM, ou venda de **Fibra** sem contrato de Fibra na lista do GSM: busca pelo **CPF/CNPJ**.
3. Analisa os contratos/contas do CPF: números relacionados (inclusive provisório e portado), conta móvel × Fibra, número do contrato.
4. O contrato só é da venda quando há prova: número do contrato exato, ou associação única e segura (única linha do telefone, único contrato móvel, única conta de Fibra).
5. Sem prova da relação: **não inventa correspondência** e **não aprova com contrato antigo** → PENDENTE.
6. "Sem contrato" só é ERRO depois da busca por CPF **concluída** e com ausência **comprovada** (CBCF mostra mensagem explícita de nenhum resultado pelo GSM e pelo CPF). Sem CPF na venda, CPF com cadastro mas sem contrato associado, busca interrompida ou resultado não reconhecido → PENDENTE.
7. Fibra: contrato móvel **nunca** comprova Fibra (e vice-versa).

### 4.3 Fidelização compatível (regras 2.6 e 2.7)

- **Janela:** a fidelização precisa começar em até **15 dias corridos contando a data da venda como dia 1**. Venda no dia 10 → aceita início do dia 10 ao dia 24 (inclusive). Não são 15 dias adicionais. Início antes da data da venda é fidelização **anterior** e não comprova a venda.
- **Data de início** = "Data de criação"/"Início" da fidelização no CBCF. Nunca a data da consulta.
- **Motivo compatível** (tabela **provisória**, a validar com os motivos reais do CBCF — homologação H17):

| Venda | Motivos aceitos (palavras no "Motivo"/"Categoria") |
|---|---|
| Plano (ativação, migração, troca, portabilidade) | plano, controle, pós, black, família, express, fit |
| Aparelho com operação de plano | os do plano e aparelho, smartphone, celular, subsídio |
| Acessório TIM | acessório |
| Fibra | fibra, fiber, ultrafibra, banda larga |

| Resultado da leitura do contrato comprovado | Status |
|---|---|
| Fidelização com motivo compatível iniciada na janela | APROVADO (requisito CBCF cumprido) |
| Fidelização na janela, motivo vazio, não reconhecido ou incompatível | PENDENTE ("motivo não comprovado") |
| Nenhuma fidelização iniciada na janela e a janela ainda não terminou na data da consulta | PENDENTE ("janela de 15 dias aberta") |
| Nenhuma fidelização iniciada na janela, janela encerrada, abas lidas por completo e todas as datas reconhecidas | ERRO ("fidelização não criada no prazo") |
| Abas sem linhas e com mensagem explícita de vazio, janela encerrada | ERRO |
| Datas não reconhecidas, leitura parcial, abas sem mensagem de vazio | PENDENTE |
| Só fidelização antiga ativa no CPF/linha | não comprova: ERRO se a janela terminou e a leitura foi completa; senão PENDENTE |

Resultados CBCF gravados por versões anteriores (status `fidelity_active_on_sale_date` / `no_fidelity_on_sale_date`, regra antiga "vigência na data da venda") **não aprovam nem reprovam**: ficam PENDENTES até nova consulta.

### 4.4 Proteção contra respostas atrasadas (etapa 5)

Cada lote CBCF leva o **ID da auditoria** e um **ID de lote**. A resposta só é aplicada se a auditoria aberta for a mesma e o lote ainda for o atual; caso contrário é descartada sem alterar nada. O agente local recusa um segundo lote enquanto outro está em execução. Restaurar ou importar outra auditoria cancela a aplicação do lote antigo.

## 5. Totais, duplicidades e histórico

- Totais: vendas = aprovadas + erros + pendentes. Ignorados aparecem separados (linhas fora da auditoria, por motivo) e não entram nas vendas.
- Uma venda por protocolo/Ordem Siebel (ou pedido sem protocolo). Produtos do mesmo protocolo não são contados de novo; as linhas ficam como evidência.
- GSM sozinho não comprova venda. Vínculo alternativo só quando único e sem conflito.
- **Vendas repetidas (regra 2.16):** só é eliminada a cópia **comprovada** (linha idêntica em todas as colunas, ou o mesmo ID de pacote do Thalles), mantendo uma ocorrência e preservando a outra como evidência com o motivo. Na cópia comprovada do Thalles (mesmo ID de pacote, sem campo em conflito), fica a linha **mais recente** ("Data da Transação" com hora, ou "Data de Criação"); as demais ficam preservadas como evidência com o motivo "a linha mais recente foi mantida". Sem data/hora comparável, fica a linha da aba original. Registros com o mesmo GSM, operação, plano, categoria e data, mas protocolos diferentes, **não são eliminados**: ficam PENDENTES como "possível venda repetida" até a gerência definir os critérios. Vendas legítimas do mesmo CPF ou GSM (produtos ou operações diferentes) continuam separadas.
- **Histórico:** uma auditoria concluída mantém o resultado gravado. Ao reabrir uma auditoria gerada com regras anteriores, o sistema mostra o resultado gravado, avisa a versão das regras e não regrava nem sincroniza a auditoria por cima.

## 6. Evidência exigida no relatório e na tela

GSM, CPF/CNPJ, nome do cliente, loja, vendedor, operação, produto(s)/plano, contrato, IMEI, ICCID, status e motivo, evidência usada (fonte, linha/aba, ID do pacote, status Thalles, contrato CBCF, início e motivo da fidelização), método do vínculo e as buscas CBCF realizadas (GSM, CPF).

## 7. Testes obrigatórios

Os 28 cenários do prompt estão automatizados com dados fictícios:

- `tests/test_regras_gerencia.js` (motor JS, relatório e totais): T01–T28, mais T05b (aparelho + acessório no mesmo pedido), T26b (CNPJ) e X01 (totais) — 31 cenários. Roda no CI.
- `tests/test_regras_gerencia_cbcf.py` (avaliação CBCF do agente e proteção do lote): T10–T16, T21, T23, T24, T27 e consistência dos status finais entre Python e JS — 20 testes. Roda no CI (`unittest discover`).
- `tests/ui_import_smoke.py` (interface com CBCF **simulado**): lote com `auditId`/`batchId`, aprovação pela fidelização no dia 1 de 15, histórico restaurado e aba Ignorados sem nome de cliente.

Os geradores de dados dos testes produzem CPF, CNPJ, telefone, IMEI, ICCID e contrato fictícios (dígitos verificadores válidos, faixas `61 9000-xxxx` e `70xxxxxx`). A correspondência cenário → teste está nos próprios arquivos.

## 8. Situações indefinidas (aguardando a gerência)

| Tema | Comportamento provisório (nunca irreversível) | Pergunta |
|---|---|---|
| Cancelamentos | Não há regra; o sistema não anula a venda original. | Cancelamento deve ser ignorado, anular a venda original ou ser registro separado? Como identificar a venda original (pedido anterior, protocolo, GSM)? |
| Reativações | Não são tratadas como ativação de venda. | Reativação é venda nova? Segue os requisitos de ativação? Como identificar no Datasys/Thalles? |
| Aparelho + acessório no mesmo pedido | 1 registro, todos os produtos listados, pendente se não houver erro comprovado. | O conjunto é uma venda? Há produto principal? E 2 ou mais unidades no mesmo pedido? |
| Aparelho na base | Pacote green aprova; falta de pacote fica pendente. | Exige pacote Thalles? Exige documentação? Faturado × à vista muda a regra? (a orientação de 15/12 dizia "considerar aparelhos vendidos na base contrato thales") |
| Acessório TIM sem pacote | Falta de pacote fica pendente. | Acessório TIM exige pacote no Thalles, além do CBCF? |
| Duplicidades | Só cópias idênticas são eliminadas; o resto fica pendente. | Quais identificadores provam que dois registros são a mesma venda? |
| CNPJ | Sempre pendente. | Venda para CNPJ deve ser ignorada, pendente ou erro? |
| Documentação enviada | Status green + histórico do Thalles. | Qual campo do Thalles registra "documentação enviada"? |
| Motivos de fidelização | Tabela provisória da seção 4.3. | Quais motivos do CBCF valem para plano, aparelho, acessório e Fibra? |
| Fidelização criada antes da data da venda | Não comprova (é anterior à venda): ERRO só se não houver outra na janela e a leitura foi completa. | Uma fidelização criada 1 ou 2 dias antes da data do Datasys (pedido aberto antes, venda lançada depois) pode valer? Com que tolerância? |
| Pacote fora do período do relatório Thalles | PENDENTE "Fora do período do Thalles" (32 vendas no conjunto real 2). | O relatório do Thalles pode ser exportado com alguns dias a mais que o período do Datasys? |

## 9. Segurança dos dados

Testes e documentos usam somente dados fictícios. CPF, telefone, IMEI, ICCID, contratos e nomes reais não entram em testes, logs, terminal ou repositório. O CBCF é autenticado pelo operador; cookies, sessão e perfil do navegador nunca vão ao servidor central.

## 10. Mapa de divergências (código × regra oficial)

Levantado antes das alterações (etapa 3); G19–G22 foram encontradas durante a implementação. Contagens dos relatórios reais são agregadas, sem dados pessoais.

| ID | Arquivo / função | Regra no código (antes) | Regra validada | Comportamento errado e consequência | Correção | Teste |
|---|---|---|---|---|---|---|
| G01 | `audit-match.js` `scopeExclusionReason` | Devolução não era reconhecida; linhas de devolução de acessório TIM entravam como venda | 2.9: devolução ignorada | Conjunto real 2: 14 linhas de devolução; 4 viravam ERRO "Sem pacote no Thalles" e 4 PENDENTES | Novo motivo `devolucao` pelo Tipo Pedido; não propaga exclusão a pacotes Thalles | T17 |
| G02 | `audit-match.js` `filterNonAuditableOperations` | Express/Controle Fit e aparelho pré Diversos eram **excluídos** (não contavam) | 2.2 e 2.3: contam como venda, sem Thalles e CBCF | Conjunto 1: 3 vendas fora do total; conjunto 2: 11 | Viram vendas só-Datasys aprovadas; pacote Thalles Express não é contado de novo; plano Express no protocolo de um produto continua associado ao produto | T03, T04, T05 |
| G03 | `audit-match.js` `evaluateThallesDocumentation` + `audit-engine.js` `buildResult` | Contrato do Datasys ausente no Thalles = ERRO "Documentação não enviada" | 2.4: número do contrato ausente não é erro por si só | Conjunto 2: os 3 erros "Documentação não enviada" tinham pacote green com o campo contrato vazio no Thalles | Vira PENDENTE com texto próprio; ERRO de documentação só com registro explícito no Thalles | T06, T07 |
| G04 | `audit-engine.js` `thallesValidationFailures` / `resultState` | Texto genérico "Reprovada na auditoria"/"Aguardando liberação" | 2.4: distinguir inexistente / não aprovado / documentação não enviada | Auditor não sabia qual condição faltou | Rótulos distintos, com o status do Thalles | T08 |
| G05 | `audit_helpers.py` `evaluate_sale_checks` | Aprovava se **qualquer** vigência cobria a data da venda | 2.6 e 2.7: início em até 15 dias (dia da venda = dia 1) e motivo compatível | Fidelização antiga ativa no CPF/linha aprovava venda nova | Janela de 15 dias + motivo compatível; antiga não comprova | T10–T13, T21 |
| G06 | `audit_helpers.py` `evaluate_sale_checks` | "Sem contrato" virava ERRO sem busca por CPF quando a venda não tinha CPF (lista vazia passava) | 2.8: erro só depois da busca por CPF concluída e ausência comprovada | ERRO de fidelidade sem consulta completa | Sem CPF → PENDENTE; CPF com cadastro sem contrato associado → PENDENTE; ERRO só com ausência explícita no GSM e no CPF | T14, T15, T16 |
| G07 | `agent.py` `batch_fidelities` | Busca por CPF só quando o GSM não tinha nenhum contrato; Fibra dependia do telefone | 2.15: CPF identifica o contrato de Fibra | Fibra ficava sem contrato quando o telefone tinha contratos móveis | Fibra sem conta de Fibra na lista do GSM → busca pelo CPF e analisa as contas do CPF | T23, T24 |
| G08 | `audit_helpers.py` | Ausência de fidelização era erro mesmo com a janela ainda aberta | 2.7: a fidelização pode começar até o dia 15 | ERRO prematuro | Janela aberta na data da consulta → PENDENTE | T13 (fronteira) |
| G09 | `script.js` `reconcileCachedCbcf` | Reavaliava o CBCF salvo com a regra antiga (vigência na data), fora das verificações do agente | Regra única 2.6/2.7 | Aprovação por caminho paralelo | Avaliação paralela removida: só vale a decisão do agente (janela de 15 dias + motivo). Resultado gravado com a regra antiga fica PENDENTE e volta para a fila de consulta | T13, pipeline caso 28, `test_final_and_legacy_statuses` |
| G10 | `script.js` `runBothBatch` | Resposta de lote aplicada por GSM/ID de venda na auditoria aberta, sem ID da auditoria | Etapa 5: resposta só altera a auditoria que a pediu | Resposta atrasada alterava outra auditoria (IDs "d0", "d1"… se repetem entre auditorias) | ID de auditoria + ID de lote; descarta resposta de outra auditoria/lote | T27 |
| G11 | `agent.py` `batch_fidelities` | Dois lotes podiam rodar ao mesmo tempo no mesmo navegador | Etapa 5: concorrência | Navegação de um lote interferia no outro | Segundo lote recebe 409 | T27 |
| G12 | `script.js` `restoreAudit` | Reabrir auditoria recalculava e regravava (local e central) com as regras atuais | Preservar histórico concluído | Totais de auditoria concluída mudavam ao reabrir | Resultado gravado na conclusão é exibido; auditoria com regras anteriores não é regravada | T28 |
| G13 | `audit-engine.js` `resultState` | CNPJ tratado como venda normal | 2.17 | — (nenhum CNPJ nos relatórios reais) | CNPJ → PENDENTE com motivo | T26b |
| G14 | `audit-engine.js` `runAudit` | Repetições com protocolos diferentes não eram sinalizadas | 2.16 | Possível contagem dupla aprovada | Sinaliza "possível venda repetida" (PENDENTE), sem eliminar | T25, T26 |
| G15 | `audit-engine.js` `resultState` | Aparelho + acessório TIM no mesmo pedido podia ser aprovado ou reprovado pela fidelização do acessório | 2.12: sem interpretação definitiva | Decisão definitiva sem regra | Nunca aprovado automaticamente; sem erro de fidelidade; produtos listados | T05b |
| G16 | `audit-engine.js` `concludeUnmatched` | Aparelho/acessório na base sem pacote = ERRO | 2.13: exigência do Thalles indefinida | Conjunto 2: 5 acessórios TIM com ERRO "Sem pacote no Thalles" | Produto da base sem pacote → PENDENTE com a pergunta | T20 |
| G17 | `audit-engine.js` `buildResult` | Divergência de nome de plano reprovava dependente | 2.1: diferença de nomenclatura não reprova sozinha | Possível erro falso em dependente | Nome de plano diferente em dependente: APROVADO quando o vínculo é pelo protocolo e o GSM confere ou o CPF/CNPJ é o mesmo nas duas fontes (motivo anotado); sem essa prova, PENDENTE | T01 |
| G18 | `audit-report.js` / `index.html` | Sem aba de ignorados; sem coluna de produto, ICCID e evidência CBCF; texto de regras desatualizado | 2.9, §7 | Devoluções e exclusões não apareciam na lista; auditor sem evidência | Aba "Ignorados", colunas novas, texto atualizado | Excel, X01, smoke UI |
| G19 | `audit-engine.js` `buildResult` | Lista de produtos do pedido montada com linhas Datasys + Thalles | 2.12: não duplicar | "aparelho" aparecia duas vezes no mesmo pedido | Produtos vêm das linhas Datasys (Thalles só sem Datasys) | T05b |
| G20 | `audit-engine.js` `buildResult` / `resultState` | Pacote green aprovava mesmo com histórico "documento não enviado" | 2.4 | Possível aprovação sem documentação (0 casos nos relatórios reais) | PENDENTE "Pacote green com documentação não enviada no histórico — conferir" | T07 |
| G21 | `audit-thales.js` | Na duplicidade comprovada ficava a linha da aba original | 2.16: manter a mais recente | Evidência mais antiga como principal | Mantém a linha com data/hora mais recente e preserva as outras | T25 |
| G22 | testes, comentários, `CHANGELOG.md`, `docs/REGRAS_DO_SISTEMA.md` | Valores copiados de relatórios reais (telefones, contratos, CPF, IMEI, ICCID) | Segurança (§9) | Dados de clientes em repositório **público** | Trocados por valores fictícios de mesmo formato **só na árvore de trabalho**; o histórico Git e as tags continuam com os valores (limpeza depende de autorização da empresa) | varredura sem ocorrências |

Sem divergência (comportamento já conforme, coberto por teste): dependente vinculado com nomes de operação diferentes (T01, T02), CBCF consultado mesmo com "Fidelização Plano = NÃO" (T09), portabilidade com requisitos de ativação (T18), troca de plano contada (T19), aparelho na base sem CBCF (T20), acessório de terceiro sem exigência TIM (T22), duas vendas legítimas do mesmo CPF/GSM (T26), 8955 = ICCID.
