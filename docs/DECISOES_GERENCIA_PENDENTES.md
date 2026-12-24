# Decisões pendentes da gerência — versão 1.10.0

Este documento lista as regras comerciais que **ainda não foram definidas** pela gerência. Para cada uma, ele traz cinco pontos:

- o problema;
- as alternativas possíveis;
- o impacto de cada alternativa;
- o código que depende da decisão;
- o comportamento provisório que o sistema aplica hoje.

O sistema **não escolhe regra comercial em nome da gerência**. Enquanto a decisão não vem, ele aplica o comportamento mais seguro: a venda fica **pendente** (não é aprovada nem reprovada). O motivo fica visível na tela e no Excel. Cada comportamento provisório está fixado por um teste automatizado; se a decisão for outra, a regra e o teste mudam juntos.

A matriz oficial vigente está em `PRINCIPIOS/REGRAS_AUDITORIA_GERENCIA.md` (regras de 16/12/2026). Os itens já decididos estão em `docs/HOMOLOGACAO.md`, seção 3.

> **Medições com dados reais.** Os números citados vêm dos dois conjuntos de relatórios enviados para teste (Datasys + Thalles). Foram processados apenas no computador da auditoria, e aqui aparecem só contagens agregadas, sem nenhum dado de cliente. O CBCF não foi consultado nessas medições. Quando um número supõe que "o CBCF aprovaria todas as consultas", trata-se de um cenário hipotético, usado só para medir o efeito de uma regra.

---

## G1 — O que comprova o envio da documentação no Thalles (regra 4) · **CRÍTICO**

> **Decidido em 17/12/2026 (responsável, 1.2.3):** "quando o pacote está green, é porque a venda está liberada no sistema Thalles" — desde que seja o pacote certo da venda (o mesmo cliente pode ter várias vendas e vários pacotes no mesmo dia). A opção "Pacote aprovado (green) comprova o envio da documentação" passa a vir **marcada** (padrão `green_comprova`); desmarcar volta à alternativa 1 (estrita) e fica registrado na auditoria. Registro explícito de documentação não enviada ou contraditória continua pendente. Para achar o pacote certo, o vínculo alternativo só junta venda e pacote do mesmo grupo (produto, plano ou Fibra). Testes: `test_regras_gerencia.js` M01, M03 e N19.
>
> **1.2.1:** a tela tinha a opção desmarcada (estrita); no terceiro relatório real, 603 vendas ficavam pendentes só por esta regra.

**Problema.** A regra 4 diz: "pacote aprovado e documentação enviada são requisitos; pacote verde sozinho não prova envio". O relatório exportado do Thalles, porém, não tem uma coluna que registre o envio da documentação. A única evidência explícita encontrada é o texto "Documento liberado" no "Histórico de Alterações".

Esse histórico só é preenchido quando um analista altera o pacote manualmente: divergência no indexador, mudança para *purple* e, às vezes, "documento liberado". Nos dados reais:

- o histórico está **vazio em 189 de 197 pacotes** (conjunto 1) e em **539 de 559** (conjunto 2);
- das 164 vendas vinculadas ao Thalles nos dois conjuntos, 163 têm pacote green, e só **3** delas têm o registro "Documento liberado".

**Alternativas.**

1. **Estrita (atual).** Só aprova com pacote green **e** registro de documentação liberada no histórico.
2. **Green comprova o envio.** O status green passa a valer como prova de que a documentação foi enviada e aceita. Isso contraria o texto literal da regra 4; só pode ser adotado por decisão formal da gerência.
3. **Outra fonte de evidência.** A TIM ou o Thalles fornece um relatório que registre o envio por pacote, e o Both passa a importá-lo como terceira fonte.
4. **Ampliar os textos aceitos no histórico.** Por exemplo, "documentação, documento pessoal e selfie, sem irregularidades" também contaria como envio. Hoje esse texto **não** é aceito. O efeito é pequeno: 1 a 3 pacotes por conjunto.

**Impacto medido.** Cenário hipotético em que o CBCF aprova todas as consultas:

| Conjunto | Estrita (1) | Green comprova (2) |
|---|---|---|
| Conjunto 1 (48 vendas) | 4 aprovadas, 39 pendentes | 42 aprovadas, 1 pendente |
| Conjunto 2 (197 vendas) | 10 aprovadas, 176 pendentes | 100 aprovadas, 86 pendentes |

Os erros não mudam nas duas políticas (5 e 11). **Com a regra estrita e o relatório atual do Thalles, quase nenhuma venda com pacote pode ser aprovada.**

**Código dependente.** No motor (`src/audit-engine.js`):

- `thallesDocumentationEvidence` e `documentationEvidenceOf`;
- `DOCUMENTATION_POLICIES` e `DEFAULT_DOCUMENTATION_POLICY = "estrita"`;
- `setDocumentationPolicy`;
- o bloco "Regra 4" de `resultState`.

O relatório (`src/audit-report.js`) mostra a coluna "Documentação no Thalles (regra 4)" e a política aplicada na aba Resumo.

**Provisório (seguro).** Estrita. Sem o registro, a venda fica pendente com o motivo "Pacote aprovado sem registro de envio da documentação". A alternativa 2 já existe no motor (`setDocumentationPolicy`), mas **não** é oferecida na tela. Quando aplicada, fica registrada na venda e no Resumo do Excel. Testes: `test_regras_gerencia.js` M01, M02 e M03.

---

## G2 — Cancelamentos e reativações (regra 18)

> **Decidido em parte em 24/12/2026 (responsável, 1.7.3):** linha desativada no CBCF fica **pendente, com o problema explícito** ("PROBLEMA: linha desativada no CBCF"). Continuam sem decisão o cancelamento no Thalles, a fidelização cancelada e a reativação.

**Problema.** A regra 18 está indefinida, e o cancelamento aparece em três lugares:

- **Thalles:** status cancelado ou reativação do pacote;
- **CBCF, contrato:** contrato com status "Cancelado" ou "Desativado";
- **CBCF, fidelização:** só existe fidelização compatível cancelada.

**Alternativas.**

- (a) Cancelada = erro (venda não efetivada).
- (b) Cancelada = ignorada (fora da auditoria, como devolução).
- (c) Cancelada = pendente para análise manual.
- (d) Reativação conta como nova ativação, com a data da reativação.

**Impacto.** Se escolher (a), cancelamentos por desistência legítima viram erro do vendedor. Se escolher (b), uma venda cancelada some dos totais.

**Código dependente.**

- Motor: `thallesStatusClass` ("cancelado") e `pendingCommercialRule`.
- Agente: `contract_row_cancelled` e `fidelity_row_cancelled` em `both-local/audit_helpers.py`, que geram os status `contract_cancelled` e `fidelity_cancelled`.
- Rótulos em `src/audit-match.js`.

**Provisório (seguro).** Pendente nos três casos, nunca erro nem aprovação. Uma fidelização **ativa** compatível na janela continua aprovando, mesmo que exista outra cancelada. Testes: `test_regras_gerencia.js` M04 e `test_cbcf_agent_flow.py` (`test_cancelled_contract_is_pending_for_management`, `test_cancelled_fidelity_is_pending_for_management`).

---

## G3 — Pacote green com "documentação não enviada" no histórico

**Problema.** O status diz aprovado e o histórico diz "documento não enviado". As duas fontes do próprio Thalles se contradizem.

**Alternativas.** (a) Erro (vale o histórico). (b) Pendente para conferência. (c) Aprovado (vale o status).

**Impacto.** Afeta poucos pacotes, mas (c) aprovaria uma venda com evidência explícita contra.

**Código dependente.** `resultState`, no ramo `documentNotSentGreen` / `documentationEvidence === "nao_enviada"`. Um pacote **reprovado** com o mesmo registro já é erro.

**Provisório (seguro).** Pendente. Teste: `test_regras_gerencia.js` T07.

---

## G4 — Aparelho ou acessório vendido na base sem pacote no Thalles (regra 13)

**Problema.** A regra diz que o aparelho da base exige só o contrato no Thalles (sem CBCF). Ela não diz o que fazer quando não há pacote.

**Alternativas.** (a) Erro "Sem pacote no Thalles". (b) Pendente.

**Impacto.** 5 vendas no conjunto 2.

**Código dependente.** `unmatchedConclusion === "sem_pacote_produto_base"` em `resultState`.

**Decidido (17/12/2026, versão 1.2.3).** O responsável definiu: "quando a venda não gera contrato no Thalles ou não tem a venda no Datasys, é erro". Produto da base sem pacote é erro "Sem pacote no Thalles". O aparelho da aba Diversos sem indicação de pré-pago (G5) continua pendente. Teste: `test_regras_gerencia.js` T20.

---

## G5 — Aparelho da aba Diversos sem indicação de pré-pago (regra 3, item F)

**Problema.** A exceção (conta sem Thalles e sem CBCF) vale só para aparelho **pré-pago** da aba Diversos. Algumas linhas não indicam se o aparelho é pré ou pós.

**Alternativas.** (a) Tratar como pré-pago (exceção). (b) Tratar como aparelho da base, que exige pacote. (c) Pendente.

**Impacto.** Escolher (a) sem evidência aprovaria vendas que podem exigir pacote.

**Código dependente.** `diversosWithoutPrepaid` no motor; `isDiversosDeviceRow` em `src/audit-match.js`.

**Provisório (seguro).** Segue a regra de aparelho da base. Sem pacote, fica pendente com o motivo "Aparelho da aba Diversos sem indicação de pré-pago e sem pacote no Thalles — conferir". Teste: `test_regras_gerencia.js` M09.

---

## G6 — Aparelho + acessório TIM no mesmo pedido (regra 12)

**Problema.** Os dois contam como **uma** venda (decidido), mas não está definido qual produto é o principal, nem que fidelização se exige do conjunto.

**Alternativas.**

- (a) O aparelho é o principal; exige a fidelização do aparelho.
- (b) Exige a fidelização de cada produto.
- (c) Basta uma fidelização compatível com qualquer um dos produtos.

**Impacto.** Define se a falta de fidelização do acessório reprova o pedido.

**Código dependente.** `productBundle` em `resultState`. O agrupamento do pedido fica em `runAudit` / `concludeUnmatched`.

**Provisório (seguro).** Um registro com os dois produtos listados, pendente com o motivo "Aparelho + acessório no mesmo pedido — contagem a definir". A falta de fidelização não gera erro. Testes: `test_regras_gerencia.js` T05b e M08.

---

## G7 — Possível venda repetida (regra 16)

**Problema.** "Vale a mais recente, sem eliminar vendas legítimas". Quando o mesmo pacote foi reenviado (mesmo ID ou protocolo), vale o mais recente, e isso já está implementado. Mas duas vendas do mesmo cliente e tipo, em protocolos diferentes e datas próximas, podem ser a mesma venda relançada **ou** duas vendas legítimas.

**Alternativas.**

- **Janela:** mesmo dia, 15 dias (atual) ou mês.
- **Tratamento da ocorrência anterior:** pendente (atual) ou ignorada automaticamente.

**Impacto.** 4 possíveis vendas repetidas e 4 possíveis pacotes repetidos no conjunto 2. Ignorar automaticamente pode eliminar uma venda legítima.

**Código dependente.** `markPossibleDuplicates`, `REPEAT_WINDOW_DAYS = 15` e `selectEffectivePackages`.

**Decidido em 17/12/2026 (responsável, 1.2.1).** Uma ocorrência segue a auditoria normal e as outras ficam marcadas "Venda duplicada" (erro), sem eliminar nenhuma linha. Fica a de melhor evidência (pacote aprovado vinculado); no empate, o primeiro lançamento. Pacote do Thalles a mais, sem venda no Datasys, é "Não lançada no Datasys". Testes: `test_regras_gerencia.js` T26, M06 e M10.

---

## G8 — Venda para CNPJ (regra 17)

**Problema.** A regra diz que não há venda para CNPJ, com tratamento da gerência. O tratamento não foi definido.

**Alternativas.** (a) Ignorada (fora da auditoria). (b) Erro (venda em canal indevido). (c) Relatório separado.

**Código dependente.** `cnpjSale` em `resultState`. A aba Resumo traz o contador "Vendas para CNPJ (pendentes de classificação)".

**Provisório (seguro).** Pendente, com o motivo "Venda para CNPJ — aguardando classificação da gerência". Teste: `test_regras_gerencia.js` T26b.

---

## G9 — Fibra sem GSM e sem contrato encontrado pelo CPF (regras 8 e 15)

> **Decidido em 24/12/2026 (responsável, 1.7.3):** alternativa (a), erro, "mesmo dentro dos 15 dias". Vale com ou sem telefone na venda. O texto abaixo fica como histórico. Testes: `test_cbcf_agent_flow.py` (`test_fiber_not_found_by_document_is_an_error`) e `cbcf_telas_smoke.py`.

**Problema.** A Fibra é procurada no CBCF pelo CPF. Se a busca completa não encontra conta de Fibra, pode ser falta de venda ou só demora da instalação ou do cadastro.

**Alternativas.** (a) Erro depois da busca completa (regra 8 literal). (b) Pendente e reconsultar; vira erro depois de N dias ou de N consultas. (c) Pendente até a análise manual.

**Código dependente.**

- Agente (`both-local/agent.py`): `_link_fiber_sales_by_document` e a fase de documentos de `_batch_fidelities_impl`.
- Motor: status `fiber_document_not_found` em `CBCF_RETRY_STATUSES` (`src/audit-match.js`).

**Provisório (seguro).** Pendente, com o motivo "Fibra: nenhum contrato pelo CPF — consultar de novo". A venda volta para a fila na próxima rodada. Testes: `test_regras_gerencia.js` M13 e `test_cbcf_agent_flow.py` (`test_fiber_without_gsm_and_no_record_is_pending_not_error`).

---

## G10 — Motivos de fidelização compatíveis com cada operação (regra 6)

**Problema.** A fidelização precisa ter motivo compatível com a operação. A tabela de compatibilidade é **provisória**: foi montada a partir dos textos conhecidos e ainda não foi validada com os motivos reais do CBCF.

**Tabela atual.**

| Tipo de venda | Motivos aceitos |
|---|---|
| Plano | plano |
| Aparelho | aparelho (desde a 1.7.4; antes, aparelho ou plano) |
| Acessório TIM | acessório |
| Fibra | fibra |

Motivo de Fibra nunca vale para venda móvel.

**Alternativas.** Confirmar a tabela ou fornecer a lista oficial de motivos do CBCF.

**Impacto.** Motivo não reconhecido deixa a venda pendente, e não aprovada.

**Código dependente.** `_REASON_FAMILIES`, `_COMPATIBLE_FAMILIES` e `reason_compatible` em `both-local/audit_helpers.py`.

**Decidido em 17/12/2026 (responsável, 1.2.1), a partir do relatório conferido:** benefício/desconto ("Benefício Super Desc Fidel", "Benefício Fidelização Aparelho" em venda de acessório) não é a fidelização do produto vendido. Só benefício no prazo → erro de fidelidade (reconsultado enquanto a janela estiver aberta). "Multa TIM Controle", "Fidelização Aparelho Pós Loja", "Fidelização Acessório Pós Loja" e "Fidelizacao Aparelho TIM Controle Loja" foram confirmados como compatíveis.

**Revisto em 22/12/2026 (responsável, 1.2.7):** "Super Desc Fidel" é a fidelização do plano, em todos os planos móveis. Continua não valendo para aparelho, acessório e Fibra.

**Provisório (seguro).** Motivo vazio ou não reconhecido fica pendente; motivo de outra família (sem ser benefício) não aprova e fica pendente. Testes: `test_regras_gerencia.js` T10 e `tests/test_audit_helpers.py`. Validar na homologação H17.

---

## G10b — Aparelho em linha Dependente, Express/Controle Fit ou pré-pago

> **Decidido em 24/12/2026 (responsável), para Dependente e Express:** o aparelho não gera fidelidade, então não vai ao CBCF, mas exige a venda no Datasys e o contrato no Thalles; a falta de um dos dois é erro. O acessório segue a mesma regra. Vendido junto com o plano, conta uma vez, pelo produto. O pré-pago não foi citado e continua como estava. Teste: `test_regras_gerencia.js` T20c.
>
> **Complemento de 24/12/2026:** o vendedor pode lançar como Dependente ou Express uma linha que é de outro plano; o app confere o plano no CBCF antes de aprovar (T20d). Plano lançado errado é erro, mesmo com o produto fidelizado. Se o cliente mudou de plano depois da compra, vale o plano do dia da venda, que fica em Terminadas no CBCF. A conferência vale para todos os planos, pelo nome completo: Família Premium em linha Família Vip é erro (T20e).

**Problema.** Desde a 1.7.4, produto sem fidelização no CBCF é erro. Na planilha de novembro, porém, nenhum dos 11 aparelhos em linha Dependente e só 1 dos 11 em plano Express têm data de fidelização do aparelho.

**Alternativas.** (a) Erro, como os outros. (b) Não exigir a fidelização.

**Provisório.** Alternativa (b), como já era: o pacote do Thalles aprova e a data é só informação. Código: `requiresCbcfForSale` em `src/audit-match.js`. Teste: `test_regras_gerencia.js` T20.

---

## G11 — Catálogo oficial de acessórios TIM (regra 14)

**Problema.** Acessório TIM exige CBCF; acessório de terceiros não é auditado. A identificação usa os códigos e nomes da aba "ACESSÓRIOS REV" da tabela de preços Telecel (`src/audit-products.js`). Um acessório TIM fora dessa lista seria tratado como de terceiros e sairia da auditoria.

**Alternativas.** Manter a tabela atual ou receber o catálogo oficial atualizado periodicamente.

**Código dependente.** `src/audit-products.js` (`accessoryProductCodes`, `accessoryCommercialNames`) e `isTimAccessorySale` em `src/audit-match.js`.

**Provisório.** Tabela atual. Teste: `test_regras_gerencia.js` T22.

---

## Pendências operacionais (não são regra comercial)

- **"Fora do período do Thalles"** (32 vendas no conjunto 2): a data da venda não está coberta pelo relatório do Thalles importado. Exporte o Thalles cobrindo todo o período do Datasys.
- **Venda sem pacote e pacote sem venda** (antes "Pendente de vínculo", "Sem vínculo e sem GSM" e "pacote candidato"): desde 1.2.3 são erro, por decisão do responsável (17/12/2026): a venda do Datasys sem pacote que confira fica "Sem pacote no Thalles" e o pacote do Thalles sem venda que confira fica "Não lançada no Datasys". O sistema continua sem escolher um par ambíguo: o pacote candidato aparece no motivo para conferência. Continuam pendentes o dependente cujo pacote do cliente é o da linha titular, a Fibra (o CBCF decide), a venda fora do período do Thalles e a operação não classificada.
