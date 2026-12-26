# Documentação completa das regras do sistema de auditoria

**Projeto:** Auditoria de Vendas TIM — Grupo Telecel  
**Escopo deste documento:** aplicação inteira, incluindo importação, conciliação Datasys/Thalles, validações, agente CBCF (Both), resultados, relatórios, armazenamento, sincronização central e aplicativo Windows.  
**Base de leitura:** código da versão **1.1.9** (regras `2026.12.16-r10`), branch `main`. Bugs corrigidos e limitações restantes estão em `docs/RELATORIO_AUDITORIA_TECNICA.md`; o que depende da TIM/gerência está em `docs/HOMOLOGACAO.md`.

**Última revisão deste documento:** 14/12/2026.

> **Versão 1.11.0 (mesmas regras `r29`, 26/12/2026):** e-mail automático dos erros para as lojas pelo Outlook clássico (`src/audit-mail.js` e `desktop/store_mail.py`). Vão todos os erros, inclusive fraude (black), com motivo e o que fazer; pendente não vai. Só quando a auditoria termina, só o que é novo e só com a opção ligada no computador. Os endereços não ficam no código. Venda sem pacote no Thalles passa a se chamar "Documentação não enviada" (antes, "Sem pacote no Thalles").
>
> **Versão 1.10.1 (mesmas regras `r29`, 24/12/2026):** pacote **black** é fraude: a venda mostra "Fraude no Thalles" (erro) e sai como FRAUDE no documento do financeiro. Continua valendo o pacote liberado (green) que bate com a venda.
>
> **Versão 1.10.0 (mesmas regras `r29`, decisões do responsável de 24/12/2026):** pacote **red** é "Anomalia definitiva no Thalles", mesmo com registro de documentação não enviada. No CBCF: mesma linha com contratos encerrados e um só ativo, vale o ativo; portabilidade também procura o número portado; cliente com vários contratos de Fibra, todos lidos e nenhum com a fidelização no prazo, não fica mais pendente (erro, ou prazo aberto). Documento do financeiro: ver 17.1.
>
> **Versão 1.9.0 (regras `2026.12.24-r29`, decisão do responsável de 24/12/2026):** a conferência do plano no CBCF vale para aparelho e acessório de todos os planos móveis, pelo nome completo do plano, sem o número da versão ("tem que bater com o plano certo"). Vale o plano do dia da venda. Pré-pago, Fibra e nome de plano desconhecido ficam fora.
>
> **Versão 1.8.0 (regras `2026.12.24-r28`, decisão do responsável de 24/12/2026):** produto lançado em linha Dependente, Express ou Controle Fit tem o plano conferido no CBCF ("Plano Tarifário"). Confirmado, é aprovado sem fidelização. Se a linha já era de outro plano no dia da venda, é erro "Plano lançado errado", mesmo com o produto fidelizado. O Plano Tarifário é o de hoje: se há fidelização de plano criada depois da venda, vale o plano do dia da venda, procurado em Terminadas (data de criação e de finalização); se ele não aparece, a venda fica pendente. Pré-pago não entra nessa conferência.
>
> **Versão 1.7.5 (regras `2026.12.24-r27`, decisão do responsável de 24/12/2026):** aparelho **ou acessório** em linha Dependente ou Express não gera fidelidade: exige a venda no Datasys e o contrato no Thalles, sem CBCF. Vendido junto com o plano, conta uma vez, pelo produto.
>
> **Versão 1.7.4 (regras `2026.12.24-r26`, decisão do responsável de 24/12/2026):** aparelho e acessório TIM exigem a própria fidelização no CBCF (na base, com plano ou pela Fibra); sem ela, erro "Produto sem fidelidade". Fidelização só do plano ou da Fibra não comprova o produto. Produto vendido pela Fibra é consultado pelo CPF/CNPJ, no contrato da Fibra. Aparelho em linha Dependente ou Express não gera fidelidade: exige Datasys e Thalles, sem CBCF (confirmado em 24/12/2026). Controle Fit e pré-pago também continuam sem CBCF. Onde o texto abaixo disser que o aparelho da base não vai ao CBCF, vale este resumo.
>
> **Versão 1.7.3 (decisões do responsável de 24/12/2026):** Fibra que não aparece no CBCF pelo CPF/CNPJ (nenhum cadastro, ou só linhas móveis) é erro, mesmo dentro dos 15 dias. Linha desativada fica pendente com "PROBLEMA: linha desativada no CBCF". Plano e Fibra continuam exigindo a fidelização no CBCF, com ou sem aparelho.
>
> **Versão 1.7.2 (mesmas regras `r25`):** mostra a data da fidelização do aparelho/acessório lida no CBCF. É só informação: não aprova, não reprova e não deixa a venda pendente. O aparelho da base é consultado por último, só por essa data. Vale a fidelização com motivo de aparelho ou acessório, no contrato da venda, dentro dos 15 dias.
>
> **Versão 1.7.1 (regras `2026.12.24-r25`):** correção do robô do CBCF. Onde o texto abaixo for diferente, vale este resumo:
> - a lista "Buscar Clientes" do CBCF (cliente com mais de um cadastro) é aberta cadastro por cadastro; "Linha não localizada" só quando nenhuma busca mostra cadastro;
> - pelo CPF/CNPJ, a linha móvel só é associada com o telefone da venda (ou o portado) ou o número do contrato na tela;
> - Fibra: a fidelização vale da data do pacote (até 15 dias antes da venda) até 15 dias contando da venda;
> - Fibra: a busca no CBCF é só pelo CPF/CNPJ (confirmado pelo responsável em 24/12/2026); o telefone não é pesquisado. Fibra que não aparece: ver a versão 1.7.3;
> - contrato "Desativado" fica pendente, como o "Cancelado", com o problema explícito;
> - aba de fidelizações só com o cabeçalho é aba vazia;
> - vários contratos de Fibra: vale o único com a fidelização da venda no prazo; senão, pendente.
>
> **Versão 1.6.0 (regras `2026.12.24-r24`):** decisões do responsável de 24/12/2026. Onde o texto abaixo for diferente, vale isto:
> - **pacote cortado:** o CSV do Thalles aberto e salvo no Excel perde o fim das linhas cuja operação tem ";" (plano, data, status e protocolo). A venda fica pendente como "Pacote cortado no arquivo do Thalles — importar o arquivo original", nunca como erro. A data usada para achar a venda vem dos pacotes vizinhos (o ID é sequencial);
> - **número portado:** a coluna "Portado" do Datasys é lida. Pacote com o número portado ou com o provisório é a mesma linha;
> - **titular e dependentes no mesmo protocolo:** cada venda do Datasys recebe o pacote da própria linha. Dependente vendido junto, no mesmo protocolo e sem baixa própria, conta na venda do titular e fica registrado nela;
> - **dependente lançado sem pacote próprio:** aprovado como "Aprovada — dependente no pacote do titular" quando o mesmo CPF tem pacote de plano Família aprovado, até 3 dias, já ligado à venda do titular;
> - **dependente liberado no Thalles sem baixa no Datasys** (fora do protocolo do titular) e **dependente lançado sem titular**: continuam erro, como qualquer venda;
> - **número de linha diferente entre os sistemas:** o único pacote aprovado do mesmo CPF e plano, até 3 dias, é o da venda. Conta a linha do pacote, e o motivo pede para conferir a baixa. Não vale se uma das linhas já aparece em outra venda ou pacote;
> - **troca de chip no mesmo dia** não descarta o pacote de plano aprovado da mesma linha;
> - **loja só com código no Thalles:** vale a loja em que quem criou o pacote faz 90% ou mais das vendas do Datasys na auditoria;
> - **vendedor não identificado:** a tela mostra os nomes possíveis com "(conferir)", nunca a matrícula;
> - "LIVE TIM"/"TIM Live" aparece como TIM FIBRA. Contrato diferente entre as fontes não impede a consulta da Fibra, que é feita pelo CPF.

> **Versões 1.2.1 a 1.5.1 (regras `2026.12.22-r23`):** as decisões do responsável de 17 a 22/12/2026 estão no `CHANGELOG.md`:
> - plano diferente entre Datasys e Thalles na venda vinculada não reprova, com nome ou número diferente; a diferença fica no motivo (1.2.6);
> - só o nome do plano conta, a numeração não ("TIM BLACK A 6.0" = "TIM Black A 9 0"), em todos os planos; venda e pacote do mesmo cliente, linha, tipo e nome de plano, até 15 dias, são vinculados (1.2.5);
> - venda duplicada;
> - pacote a mais sem venda;
> - Fibra sem pacote decidida pelo CBCF;
> - Fibra/TIM Live vinculada ao pacote de Fibra não fica pendente pela falta do contrato no Thalles;
> - migração é só do pré-pago para um plano; de um plano para outro é troca de plano/upgrade ("Plano Antigo" decide);
> - venda (ativação, migração, troca de plano, aparelho ou acessório) feita com troca de chip: a troca de chip da mesma linha, no outro sistema, vale como evidência da venda;
> - pacote green do pacote certo comprova a liberação (G1, padrão desde 1.2.3); o vínculo alternativo só junta venda e pacote do mesmo grupo (produto, plano ou Fibra);
> - "Benefício — Super Desc Fidel" é a fidelização do plano, em todos os planos móveis; não comprova aparelho, acessório nem Fibra (1.2.7);
> - pacote não liberado, com qualquer status, é substituído pelo pacote green que bate com a venda do Datasys (cliente, linha, tipo e plano; IMEI ou serial, se houver), mesmo liberado dias depois; green de outra linha ou plano não serve (1.2.7);
> - Fibra lida no contrato móvel do cliente não é erro: fica pendente e é consultada de novo (1.2.7);
> - pacote do Thalles feito de 1 a 3 dias antes do lançamento no Datasys: os 15 dias da fidelização contam da data do pacote (1.2.8);
> - pacote não liberado que foi reenviado e aprovado na mesma venda não é "Não lançada no Datasys"; alteração de endereço não é venda (1.2.8);
> - pacote errado e pacote certo na mesma linha: vale o liberado que bate com o Datasys, em qualquer ordem; o outro não conta (1.2.9);
> - baixa com plano diferente do único pacote liberado da linha, até 3 dias: uma venda só, com aviso para conferir a baixa (1.2.9);
> - outros benefícios não são fidelização, exceto o da Fibra: "Benefício — Taxa Habilitação TIM Live" é a fidelização da Fibra (TIM Live = Fibra) e aprova a venda de Fibra (1.2.4);
> - linha não localizada no CBCF;
> - pacote aprovado no lugar do pacote abandonado;
> - "Plano Operadora" como plano vendido.
>
> Elas prevalecem sobre o texto abaixo.

> **Regras oficiais da gerência (16/12/2026):** a versão **1.2.0** (regras `2026.12.16-r12`) aplica a matriz em `PRINCIPIOS/REGRAS_AUDITORIA_GERENCIA.md`, que prevalece sobre este documento em caso de conflito. Na 1.2.0 também mudaram: a documentação do Thalles precisa estar registrada no histórico do pacote (regra 4); a Fibra é consultada no CBCF pelo CPF/CNPJ; e contrato ou fidelização cancelados ficam pendentes. As questões ainda sem regra estão em `docs/DECISOES_GERENCIA_PENDENTES.md`. Mudaram, entre outras: o CBCF exige fidelização com motivo compatível iniciada em até 15 dias, com o dia da venda como dia 1 (não mais "vigência na data da venda"); Express/Controle Fit e o aparelho pré-pago da aba Diversos contam como venda; devolução fica só na aba Ignorados; e venda para CNPJ fica pendente. Este documento ainda descreve a versão 1.1.9 e será revisado quando as mudanças forem aprovadas.

> Este documento descreve o comportamento encontrado no código. Uma regra documentada como “automática” só é considerada implementada quando existe lógica correspondente no sistema. Os pontos que dependem de autenticação, dados do portal, revisão humana ou que apresentam uma limitação conhecida estão identificados como tal.

---

> **Caminhos:** `audit-*.js`, `script.js` e `styles.css` ficam em `src/`; imagens em `assets/`; biblioteca Excel e licenças em `vendor/`. O documento cita os arquivos pelo nome.

## 1. Objetivo e limites da auditoria

O sistema compara os relatórios **Datasys** e **Thalles**, identifica registros que representam a mesma venda, verifica campos e documentação, e usa o agente local **Both** para consultar contratos e fidelizações no **CBCF**.

A auditoria não deve confundir quatro coisas diferentes:

1. **Vínculo comercial:** prova de que as linhas do Datasys e do Thalles representam a mesma transação.
2. **Validação do Thalles:** situação operacional da venda, incluindo a confirmação do status Green/Liberado.
3. **Conferência documental e de campos:** contrato, GSM, plano, CPF/CNPJ e identificadores de produto.
4. **Fidelização CBCF:** existência de uma fidelização cujo período inclui a data da venda.

O fato de uma consulta CBCF não ter sido concluída não prova, por si só, que houve erro comercial ou que a fidelidade não foi criada. Por isso o sistema separa **erro**, **pendência** e **liberação**.

### Fontes atualmente utilizadas

| Fonte | Finalidade |
|---|---|
| Datasys | Vendas, pedidos, operação, dados do cliente, loja, vendedor, plano, contrato e itens vendidos. |
| Thalles | Pacotes, protocolos, GSM, plano, status operacional, contratos e dados dos itens. |
| CBCF | Consulta autenticada de clientes, linhas, contratos e fidelizações correntes/terminadas. |

O DOC CENTER não faz parte do fluxo atual de importação da aplicação. Existe uma verificação de compatibilidade antiga para o campo `docCenterStatus`, mas a interface e o processo atual trabalham com Datasys, Thalles e CBCF.

O CBCF é uma fonte externa autenticada, acessada pelo navegador local do operador. O sistema não tenta contornar login, MFA ou controles do portal.

---

## 2. Mapa dos componentes

| Arquivo / componente | Responsabilidade |
|---|---|
| `index.html` | Estrutura da interface, campos de importação, indicadores, filtros, navegação, controles Both e exportação. |
| `styles.css` | Aparência e adaptação visual da aplicação. |
| `script.js` | Controlador da interface: seleção de arquivos, painel, filtros, detalhes, lote CBCF, histórico e sincronização central. Delega regras ao motor. |
| `audit-engine.js` | Motor testável (sem DOM): leitura de planilhas, cabeçalhos, normalização, cruzamento, montagem do resultado, classificação final (`resultState`), totais e migração de auditorias antigas. |
| `audit-report.js` | Montagem das planilhas Excel (Resumo, abas de auditoria, Instruções), cores e filtros. |
| `audit-ranking.js` | Ranking por loja e vendedor, texto da cobrança e resumo da gerência. Só conta resultados; não muda nenhum. |
| `audit-pdf.js` | PDF de uma página para a gerência, sem biblioteca externa. |
| `audit-followup.js` | Mesma venda em auditorias diferentes: comparação, controle de correção, aprovação do CBCF reaproveitada e agenda dos 15 dias. Não muda o resultado das regras. |
| `audit-match.js` | Regras reutilizáveis de vínculo entre fontes, elegibilidade, classificação, documentação, diagnósticos e exclusões. |
| `audit-thales.js` | Deduplicação do Thalles e leitura de valores por cabeçalho. |
| `audit-products.js` | Catálogo de acessórios TIM e regras para reconhecer produto por código ou nome comercial. |
| `audit-store.js` | Persistência local das auditorias no IndexedDB e índice leve do histórico. |
| `both-local/agent.py` | Agente Playwright/FastAPI que controla o navegador CBCF local, consulta GSM/CPF, abre contratos e lê fidelizações. |
| `both-local/audit_helpers.py` | Funções auxiliares do agente para datas, contratos, normalização e estados vazios. |
| `desktop/launcher.py` | Inicialização do aplicativo Windows, dos serviços locais e da janela WebView2. |
| `desktop/static_server.py` | Servidor local da interface (somente arquivos da lista permitida, somente `127.0.0.1`/`localhost`, sem listagem de diretórios). |
| `desktop/build-windows.ps1` e `desktop/TelecelBoth.iss` | Empacotamento e criação do instalador Windows. |
| `server/app.py` | API central opcional para contas, lojas, histórico compartilhado, arquivos e eventos. |
| `tests/` | Testes automáticos de regras, fluxo completo, deduplicação, agente, API, servidor local, versão, exportação e interface. |
| `VERSION` e `scripts/check_version.py` | Versão única do sistema e verificação de consistência (README, instalador, cache da interface, APIs e tag). |

---

## 3. Fluxo completo de processamento

A sequência principal executada ao clicar em **Conferir vendas** é:

1. Verificar se os dois arquivos foram selecionados.
2. Ler o Datasys e selecionar sua aba de dados.
3. Ler todas as abas do Thalles que atendem aos critérios de reconhecimento.
4. Identificar cabeçalhos e converter as linhas para uma estrutura padronizada.
5. Normalizar GSM, CPF/CNPJ, datas, contratos, plano, pedido, protocolo e identificadores de produtos.
6. Excluir linhas fora do escopo, como eSIM, pré-pago puro, acessórios de terceiros, trocas de chip e trocas de titularidade.
7. Deduplicar o Thalles, sem apagar as linhas repetidas do registro de evidências.
8. Cruzar Datasys e Thalles por identificadores transacionais e, quando permitido, por combinações alternativas únicas.
9. Comparar GSM, plano, serial/IMEI e CPF/CNPJ.
10. Conferir se o contrato/documentação exigida está presente no Thalles.
11. Montar um resultado por venda ou grupo de protocolo, preservando as linhas de origem.
12. Consultar o CBCF somente para os registros que passam pelos critérios de elegibilidade.
13. Avaliar a vigência das fidelizações na data da venda.
14. Classificar cada resultado como liberado, erro ou pendente.
15. Salvar o checkpoint local e, se houver login central e loja selecionada, sincronizar o histórico e os arquivos.
16. Permitir consulta dos detalhes e exportação para Excel.

A análise dos relatórios ocorre localmente no computador. A consulta ao CBCF é feita pelo agente local. O envio ao servidor central é uma etapa separada e depende de configuração e autenticação.

---

## 4. Importação e seleção das abas

### 4.1 Formatos aceitos na interface

- **Datasys e Thalles:** `.xlsx`, `.xlsm`, `.xls`, `.csv` ou `.txt`, com até **60 MB** por arquivo.
- O conteúdo é conferido pela assinatura: `.xlsx`/`.xlsm` precisam ser ZIP; `.xls` precisa ser OLE ou ZIP, e exportações HTML/texto com extensão `.xls` são lidas como texto.
- CSV/TXT é decodificado como UTF-8 e, se inválido, como Windows-1252. O separador (`;`, `,`, tabulação ou `|`) é detectado e campos entre aspas são respeitados.
- Datas seriais do Excel são convertidas para `AAAA-MM-DD` antes da leitura.
- Arquivo vazio, acima do limite ou com conteúdo incompatível é recusado com mensagem clara.

### 4.2 Aba do Datasys

O sistema procura, nesta ordem, uma aba com nome equivalente a:

1. `RELTOTALATIVACOESExport`
2. `RELTOTALATIVACOES`
3. `BASEDEVENDAS`

A comparação do nome ignora diferenças de acentos, maiúsculas e pontuação. Se nenhuma aba preferida for encontrada, é usada a aba com mais cabeçalhos reconhecidos (no mínimo dois). Abas vazias são ignoradas. Se nenhuma aba atender, a importação é interrompida com mensagem.

### 4.3 Abas do Thalles

O sistema lê todas as abas cuja linha de cabeçalho (localizada conforme 4.4) contenha:

- uma coluna identificável como GSM/MSISDN/telefone; **e**
- uma coluna identificável como ID do pacote, protocolo ou número de ordem Siebel.

As abas selecionadas são concatenadas para a análise. Cada linha conserva o nome da aba e o número de linha de origem. É atribuído um deslocamento interno por aba para evitar colisão de identificadores de linha.

Se nenhuma aba atender aos critérios, o sistema interrompe a importação e informa que não encontrou uma aba compatível.

### 4.4 Localização do cabeçalho

Na conversão de cada aba, o sistema examina as 12 primeiras linhas **não vazias** e escolhe a linha com maior pontuação de cabeçalhos reconhecidos, considerando termos como GSM, telefone, IMEI, plano, vendedor, loja e cliente.

Cabeçalhos vazios recebem identificadores internos como `coluna_1`, `coluna_2` etc.; cabeçalhos repetidos recebem sufixo para não sobrescrever valores. As linhas sem nenhum valor são descartadas, mas o **número de linha informado nas evidências é o da planilha original** (considera linhas em branco e o início real do intervalo da aba). Uma aba só com cabeçalho é aceita (zero registros); a importação só é interrompida quando nenhuma linha de dados é lida nas duas fontes.

### 4.5 Cabeçalhos semânticos

Para **nome do cliente**, **plano** e **vendedor**, o sistema prefere correspondência exata após normalização. Não deve interpretar automaticamente:

- “Tipo de cliente” como nome do cliente;
- “ID do pacote” como nome do plano;
- “Usuário criador do pacote” como vendedor.

Para esses campos semânticos e para código/descrição de produto, a busca aproximada parcial é desativada quando não existe cabeçalho estritamente reconhecido. Isso evita preencher uma informação com outra coluna apenas porque o texto parece semelhante.

A aplicação também reconhece cabeçalhos alternativos para GSM, telefone, IMEI, ICCID, CPF/CNPJ, operação, modalidade, pedido, data, contrato, código de produto, descrição, protocolo e serial de acessório. Os aliases estão centralizados em `audit-engine.js`.

---

## 5. Normalização dos dados

### 5.1 GSM e telefone

- Pontuação, espaços, parênteses e hífens são removidos para comparação.
- Um GSM utilizável deve ter de **10 a 13 dígitos**.
- A formatação visual original é mantida nas evidências quando disponível.
- GSM ausente ou com quantidade de dígitos fora do intervalo não é tratado como chave válida.
- GSM isolado não comprova que duas linhas pertencem à mesma venda.

### 5.2 CPF/CNPJ

- São considerados documentos com 11 dígitos (CPF) ou 14 dígitos (CNPJ).
- Pontuação é removida antes da comparação.
- Colunas identificadas como vendedor, consultor, operador ou usuário não são tratadas como documento do cliente.
- Se forem encontrados dois ou mais documentos distintos para a mesma linha/grupo, o sistema marca o documento como ambíguo.
- Um documento ambíguo não pode ser usado como prova automática para associar a venda ao CBCF.

### 5.3 Datas

As datas de venda são convertidas para o padrão interno `AAAA-MM-DD`, quando reconhecidas. São aceitos formatos como:

- data nativa do Excel;
- `DD/MM/AAAA`, `DD-MM-AAAA` ou `DD.MM.AAAA`;
- datas de oito dígitos no padrão dia/mês/ano ou ano/mês/dia;
- `AAAA-MM-DD`.

Quando a coluna de data principal está vazia na linha, o motor usa a próxima coluna de data reconhecida (desde 1.1.8). No Thalles real, "Data da Transação" vem vazia em parte dos pacotes; nesses casos vale "Data de Criação". A "Data de Criação" também define o **período coberto pelo relatório Thalles** importado (seção 6.2.3).

Datas inválidas ou não reconhecidas ficam ausentes. Se as linhas associadas à mesma venda apresentarem datas diferentes, a data é marcada como ambígua e não serve para uma avaliação temporal automática.

### 5.4 Contratos

Os números são normalizados para dígitos, preservando zeros à esquerda. Se o grupo de venda contiver mais de um número de contrato distinto, o contrato fica ambíguo.

### 5.5 IMEI, ICCID e serial

A classificação atual considera:

- identificador numérico iniciado por `8955`: ICCID;
- item identificado como aparelho (grupo de estoque, tipo `AP` ou, na falta deles, operação/descrição de venda de aparelho com serial de 14 a 16 dígitos): IMEI;
- item identificado como acessório (grupo/tipo de acessório ou catálogo TIM): **serial de acessório**, guardado em campo próprio e nunca comparado com IMEI;
- no Thalles, a coluna IMEI é IMEI (exceto quando o valor é ICCID) e a coluna Serial Acessório é serial de acessório;
- demais identificadores: não reconhecido.

O ICCID é separado do IMEI e não deve ser usado como se fosse serial de aparelho. Quando o campo ICCID é encontrado sem campo IMEI, o parser o conserva para classificação/exportação, sem transformá-lo em IMEI válido.

Seriais alfanuméricos são preservados nos campos de serial de acessório.

---

## 6. Exclusões e operações fora do escopo

As exclusões ocorrem antes do vínculo por protocolo/Siebel, para impedir que linhas fora do escopo gerem pendências artificiais.

### 6.1 Troca de chip

São reconhecidas descrições/códigos com termos equivalentes a:

- troca de chip;
- troca de SIM;
- `trc_chip`;
- substituição de chip;
- reposição de chip.

As linhas correspondentes são removidas do Datasys e do Thalles antes do cruzamento. Não geram resultado, pendência de protocolo ou consulta CBCF.

Operação **combinada** com ativação, portabilidade, migração ou troca de plano (ex.: `migr_pre_cont_fat;trc_chip` no Thalles, "MIGRAÇÃO CONTROLE + TC" no Datasys) não é troca de chip pura: continua no escopo pela operação principal (desde 1.1.8).

Desde 1.2.2 (decisão do responsável, 17/12/2026), a troca de chip pura também é usada como evidência de uma venda feita junto com ela. Isso vale para ativação, migração, troca de plano, aparelho ou acessório. A condição é que a venda esteja num sistema sem nenhum correspondente no outro, e que o outro registre só a troca de chip da mesma linha (mesmo protocolo, ou mesmo GSM até 3 dias). O pacote `trc_chip` comprova a venda do Datasys, e o lançamento "TROCA DE CHIP" do Datasys conta como o lançamento do pacote do Thalles. A operação, o produto e o CBCF vêm da venda, e os campos não são comparados com a troca de chip.

### 6.2 Troca/transferência de titularidade

São reconhecidos, entre outros, os termos/códigos:

- `troca_tit`;
- troca de titularidade;
- transferência de titularidade;
- alteração ou mudança de titularidade;
- `trc_tit`.

Essas linhas também são removidas antes do cruzamento e não geram pendência nem consulta CBCF.

### 6.2.1 Tentativas do Thalles sem pacote e alterações cadastrais (desde 1.1.2)

- Linha do **Thalles** sem operação, sem plano, sem GSM, sem protocolo e sem IMEI/serial é uma tentativa de validação que não virou pacote (AbandonedAPP, AbandonedTIM, Pending etc.). Motivo `tentativa_sem_pacote`. Se o status indicar falha de identidade (NOT_SAMEPERSON, LIVENESS_ERROR, CPF_NOTFOUND, NOT_FACEMATCH, NOT_CPFFACE), o motivo é `tentativa_identidade_reprovada`. As duas aparecem no resumo "Fora do escopo", com contagem.
- Pacote com operação, GSM ou plano continua auditado, mesmo abandonado.
- `alt_cadastro`, `alt_pfl_fatura` e "alteração cadastral" (motivo `alteracao_cadastral`) não são venda e saem do cruzamento.

### 6.2.3 Vínculos alternativos e conclusão de registros sem par (desde 1.1.2)

Além do protocolo/Siebel e dos vínculos alternativos anteriores, o motor tenta, nesta ordem e sempre com combinação única nas duas fontes e sem GSM/CPF/plano divergentes: **mesmo IMEI** (até 3 dias); **mesmo número de contrato** (≥ 6 dígitos, data livre); **GSM + tipo de operação (aparelho, acessório, fibra, plano) + plano**, com até 3 dias de diferença.

Desde 1.1.8:

- **Plano sem a versão do catálogo:** nos vínculos alternativos, "TIM BLACK A 6.0" (Datasys), "TIM Black A 9 0" (Thalles) e "TIM BLACK A" são o mesmo plano; o sufixo de oferta "-2" também é ignorado ("TIM Fibra 600M 24-2" = "TIM FIBRA 600M 24"). Planos de nome diferente ("TIM CONTROLE PLUS 2.0" × "TIM Controle A Plus 9 0") continuam diferentes.
- **Mesmo cliente e mesmo tipo de operação** (último vínculo, `gsm_cpf_family_window`): GSM + CPF/CNPJ iguais, mesma família — *plano* (ativação, portabilidade, dependente, migração, troca de plano/upgrade), *produto na base* (troca/venda de aparelho, troca de acessório, acessório TIM, `fid_base`, "PF N/A Troca de Aparelho") ou *Fibra* — com até 3 dias de diferença, par único nas duas direções entre as linhas ainda livres e plano igual quando as duas fontes o trazem (ignorando a versão). Cobre o protocolo diferente entre os sistemas, por exemplo troca de acessório no Datasys × `fid_base` no Thalles.
- **Fibra** (`cpf_fiber_window`): o Datasys não traz GSM na Fibra; vale CPF/CNPJ + família Fibra, com até 7 dias (o lançamento pode sair na instalação).
- **Protocolo do Thalles no campo Contrato do Datasys:** se o "Contrato" de uma venda é o protocolo de um pacote do Thalles (e o protocolo/Siebel da venda não existe no Thalles), ele passa a ser a chave de vínculo (vínculo por protocolo).

Depois dos vínculos, cada registro sem par recebe uma conclusão:

| Situação | Resultado |
|---|---|
| Pacote do Thalles cujo lançamento no Datasys está fora do escopo (mesmo protocolo, ou mesmo GSM e data) | Fora do escopo, mesmo motivo do Datasys |
| Pacote do Thalles abandonado (AbandonedAPP/AbandonedTIM) sem venda no Datasys | Fora do escopo — `pacote_abandonado` |
| Pacote do Thalles com data fora do período do Datasys e sem venda do mesmo GSM/CPF | Fora do escopo — `fora_do_periodo` |
| Pacote do Thalles sem nenhuma venda livre do mesmo GSM ou CPF/CNPJ | Erro — **Não lançada no Datasys** |
| Venda do Datasys sem par em data **fora do período coberto pelo Thalles** importado (pela "Data de Criação" dos pacotes) | Pendente — **Fora do período do Thalles** (exportar o Thalles do mesmo período). A falta do contrato nesse relatório também não vira "Documentação não enviada". Desde 1.1.8 |
| Venda do Datasys de operação não classificada (TIM Play…) sem pacote | Pendente — **Operação não classificada — análise manual**. Desde 1.1.8 |
| Venda do Datasys sem pacote livre, mas o cliente (GSM/CPF) tem pacote até 3 dias da venda já vinculado a outra venda | Erro — **Documentação não enviada** (a venda não tem pacote próprio). Dependente continua pendente — **Pacote do cliente vinculado a outra venda** (pode estar no pacote da linha titular). Desde 1.2.3 |
| Venda do Datasys sem nenhum pacote livre do mesmo GSM ou CPF/CNPJ (demais casos) | Erro — **Documentação não enviada** |
| Pacote do mesmo cliente e linha (GSM), mesmo tipo e mesmo nome de plano (sem a numeração), até 15 dias, protocolo diferente | Vinculado — `customer_plan_window`; vale o pacote green mais próximo da venda, os outros ficam como substituídos. Desde 1.2.5 |
| Existe candidato do mesmo GSM/CPF do outro lado, mas ele não confere com a venda (outra linha, plano ou data) | Erro dos dois lados: a venda do Datasys fica **Documentação não enviada** (o pacote candidato aparece no motivo) e o pacote do Thalles fica **Não lançada no Datasys**. Par único do mesmo tipo e plano até 15 dias conta uma vez só (item G), como **Documentação não enviada**. Decisão do responsável de 17/12/2026, desde 1.2.3 |
| Produto da base (aparelho ou acessório) sem pacote no Thalles | Erro — **Documentação não enviada**. Aparelho da aba Diversos sem indicação de pré-pago continua pendente. Desde 1.2.3 |
| Venda vinculada a pacote green que não traz número de contrato, com o contrato do Datasys ausente em todo o relatório Thalles | Erro — **Contrato não gerado no Thalles**. Se o pacote traz outro número de contrato: pendente — **Contrato do pacote no Thalles diferente do Datasys — conferir**. Desde 1.2.3 |

O Thalles não tem nome do cliente: registros só do Thalles usam o nome do Datasys com o mesmo CPF/CNPJ ou GSM.

### 6.2.2 Coluna "Contrato" do Datasys com número da linha ou protocolo (desde 1.1.2)

No relatório real, a coluna "Contrato" do Datasys costuma trazer o número da linha sem DDD (GSM 61900009823 → 00009823), o GSM completo ou o protocolo. Esse valor não é contrato CBCF: é desconsiderado como contrato (fica registrado no Cruzamento). Assim, a documentação de plano faturado não é reprovada por um "contrato" ausente no Thalles, e o CBCF pode usar o contrato único do GSM. Contratos que não coincidem com a linha nem com o protocolo continuam sendo exigidos e comparados pelo número completo.

Desde 1.1.8 a verificação também usa as duas fontes já lidas: o "Contrato" igual a **um telefone do mesmo cliente** (GSM no Datasys ou no Thalles, ou "Fone Cliente"), inteiro ou sem DDD, é o telefone — comum na venda de **Fibra**, cujo pacote no Thalles traz esse telefone no MSISDN e o "Número do Contrato" vazio. Exceção: número que também aparece como "Número do Contrato" no Thalles continua sendo contrato. O "Contrato" igual ao **protocolo de um pacote do Thalles** é usado como chave de vínculo (seção 6.2.3).

**Regra de preservação:** se uma troca de chip ou titularidade compartilhar o mesmo protocolo com uma operação ainda elegível, somente a linha fora do escopo é retirada. Uma venda de aparelho ou acessório TIM continua sendo auditada como produto; uma ativação/migração somente de plano Express ou Fit continua excluída.

### 6.3 Express/Controle Fit; aparelho pré da aba Diversos; plano Dependente

As operações de plano entram no volume auditável por padrão. Desde 1.1.4 (regra da gerência) são excluídas quando o plano é **Express ou Controle Fit, em qualquer operação** — ativação, migração, troca de plano ou portabilidade. Aparelho pré-pago vendido na aba Diversos também é excluído (`aparelho_pre_diversos`). A regra é aplicada antes do vínculo por protocolo/Siebel, no Datasys e no Thalles; as linhas excluídas não geram resultado, pendência, documentação de plano nem consulta CBCF.

**Plano Dependente é auditado.** Ativação, migração, troca de plano e portabilidade Dependente (inclusive descrições como “Dependente Família”, “Dep.” e “Portabilidade Dependente Família”) devem constar no Datasys **e** no Thalles: são cruzadas por protocolo, entram nos totais e seguem as validações de vínculo, Green e campos. A única diferença é que **não são consultadas no CBCF**, porque Dependente não gera fidelidade (`cbcfRequired = false`). Desde 1.1.4 exigem o contrato no Thalles (documento de “Plano faturado”), conforme a regra da gerência (decisão D11 em `docs/HOMOLOGACAO.md`). Dependente só em uma das fontes fica pendente (exclusivo), nunca é descartado.

**Produto prevalece sobre plano:** quando a linha representa aparelho ou acessório TIM reconhecido pelo catálogo, ela é mantida e contabilizada como produto, mesmo que a operação associada tenha código/descrição de ativação ou migração. Nesse caso, não se conta a operação de plano nem se compara o plano. Desde 1.1.4 o aparelho exige o CBCF quando o protocolo tem ativação, migração ou troca de plano comum (ver 14.5); aparelho vendido na base exige só o contrato no Thalles. Acessório TIM continua sujeito à validação CBCF própria.

Troca de plano e portabilidade comuns (não Express/Controle Fit) não são excluídas e permanecem sujeitas às demais validações de plano.

### 6.4 eSIM

Linhas cuja operação/modo contenha eSIM ou troca de tecnologia eSIM são ignoradas pelo filtro de importação.

### 6.5 Pré-pago puro

Uma operação é reconhecida como pré-pago puro quando a descrição/código da operação indica ativação pré-paga ou quando o plano de destino identifica pré-pago (por exemplo, TIM Pré, pré-pago ou prepaid). Essas linhas ficam fora do escopo e não entram na exigência de fidelização de plano faturado.

O sistema também exclui chips de ativação pré-paga isolados sem IMEI.

**Migração pré-pago → pós-pago faturado não é pré-pago puro:** o plano de destino é faturado, por isso a operação entra na auditoria como migração de plano comum (exige documentação de plano faturado e CBCF), salvo se o destino for Dependente, Express ou Fit. Uma ativação ou migração para plano comum sem produto físico (por exemplo, TIM Black sem aparelho) também **entra**. Se houver aparelho ou acessório TIM no mesmo registro/protocolo, somente o produto é contado.

### 6.6 Acessório de terceiros

Um produto marcado como acessório, mas que não consta no catálogo TIM, é excluído dos registros de auditoria em ambas as fontes. Isso impede que o mesmo item excluído no Datasys reapareça como exclusivo do Thalles.

### 6.6.1 Garantia e seguro (desde 1.1.9)

Garantia/seguro é produto de empresa parceira, separada da TIM: consta no Datasys, mas não vai ao Thalles nem gera fidelidade na TIM (decisão do responsável, 16/12/2026). A linha é excluída da auditoria (motivo `garantia_seguro`) quando o item é da categoria seguro/garantia (grupo de estoque ou tipo de produto) ou a modalidade é "GARANTIAS E SEGUROS"/garantia estendida/seguro de aparelho. Troca de chip em garantia continua sendo troca de chip; aparelho e acessório TIM nunca são tratados como garantia.

### 6.7 Loja não identificada

Depois de montar os resultados, o sistema mantém somente registros com nome de loja válido. São tratados como não identificados valores vazios ou equivalentes a:

- Não identificada / Não identificado;
- N/A;
- Sem loja;
- hífen isolado;
- códigos operacionais de PDV no padrão de identificadores como `CS60_MGBSBI_RV3063_A007`.

Esses registros não entram no conjunto final exibido e contabilizado. Portanto, os totais da auditoria representam registros após as exclusões, inclusive a regra de loja identificada.

### 6.8 Registros ignorados (IGNORADO)

As linhas excluídas por 6.1 a 6.7 formam a categoria funcional **IGNORADO**: não entram nos totais, não geram pendência e não são enviadas ao CBCF. A quantidade por motivo (troca de chip, troca de titularidade, Express/Fit, eSIM, pré-pago puro, acessório de terceiro, loja não identificada) é informada na tela de importação e na aba **Resumo** do Excel, para que a exclusão possa ser conferida.

### 6.9 Operação não classificada

Uma linha que não é excluída e cujo tipo não pôde ser reconhecido (nem plano, nem produto, nem operação conhecida) **não é aprovada**: fica pendente com “Operação não classificada — análise manual”.

---

## 7. Classificação de itens e catálogo de acessórios TIM

O Datasys pode trazer aparelhos, acessórios, chips, serviços, seguros/garantias, fibra e outros produtos. A classificação utiliza grupo de estoque, tipo de produto, descrição, operação e catálogo oficial.

### 7.1 Aparelhos

São reconhecidos principalmente por grupo de estoque contendo “aparelho”, tipo de produto `AP`, ou evidência de IMEI.

### 7.2 Acessórios TIM

O catálogo está em `audit-products.js` e foi extraído da aba **ACESSÓRIOS REV** da tabela de preços TIM/Telecel.

- O catálogo contém **119 códigos oficiais**.
- Correspondência por código de produto tem prioridade.
- Na ausência de código correspondente, a descrição comercial é normalizada e comparada aos nomes oficiais.
- A comparação por descrição exige um texto mínimo e correspondência integral ou prefixo suficientemente longo, para evitar classificar acessórios genéricos de terceiros como produtos TIM.

### 7.3 Acessórios de terceiros

Um item marcado como acessório que não corresponda ao catálogo TIM é classificado como terceiro e excluído. A simples presença de um texto genérico como “acessório” não torna o produto um acessório TIM.

### 7.4 Serviços, chips e seguros

Os tipos de produto e grupos de estoque são usados para distinguir chips, serviços e seguros/garantias de aparelhos e acessórios. Eles não devem ser comparados como se fossem IMEI.

---

## 8. Regras de cruzamento Datasys ↔ Thalles

### 8.1 Identificador principal

A chave transacional prioritária é:

- **Número da Ordem Siebel** no Datasys;
- **Protocolo** no Thalles.

Os valores são normalizados para comparação. Quando existe uma correspondência única em cada fonte, as linhas são associadas diretamente.

**GSM não é suficiente para confirmar uma venda.** O GSM identifica uma linha/cliente, mas pode aparecer em várias transações ou períodos.

### 8.2 Grupos de um mesmo protocolo

Se houver múltiplas linhas Datasys ou múltiplas linhas Thalles com o mesmo identificador transacional, o sistema trata o conjunto como um grupo de venda, em vez de criar uma venda independente para cada item.

No grupo:

- todas as linhas Datasys daquele identificador são reunidas;
- as linhas Thalles com o mesmo protocolo são reunidas;
- o sistema identifica a operação principal para fins de apresentação;
- itens e modalidades são resumidos;
- evidências de GSM e serial são avaliadas por tipo;
- o resultado mantém a lista de linhas de origem.

No mesmo protocolo, linhas de ativação/migração somente de plano Express ou Fit são removidas. Linhas de aparelho ou acessório TIM permanecem como produto e não herdam a classificação nem a exigência de fidelidade do plano associado.

### 8.3 Vínculos alternativos

Quando não existe uma correspondência transacional utilizável, o sistema tenta combinações alternativas. Cada chave precisa identificar exatamente uma linha em cada fonte. Se houver duplicidade ou conflito, não associa.

**Prioridade 1 — GSM + CPF/CNPJ + plano de destino + data**

- Todos os quatro campos precisam estar disponíveis.
- A combinação deve ser única em cada fonte.
- GSM, documento, plano e data que estejam presentes dos dois lados não podem divergir.
- IDs transacionais diferentes podem ser aceitos nesta combinação composta, porque os outros quatro elementos corroboram o vínculo.

**Prioridade 2 — CPF/CNPJ + plano de destino + data**

- Usada quando pelo menos uma fonte não possui GSM.
- A combinação precisa ser única em cada fonte.
- Se os dois lados possuírem GSM, eles não podem divergir.
- Se ambos possuírem identificador transacional e ele for igual, o sistema não utiliza esta etapa para substituir o vínculo principal.

**Prioridade 3 — GSM + CPF/CNPJ**

- Ambos os campos precisam existir.
- A combinação deve ser única nos dois relatórios.
- Plano e data, quando presentes dos dois lados, não podem conflitar.
- IDs transacionais diferentes bloqueiam esta associação de último recurso.

Em todas as etapas, uma linha Thalles já utilizada não pode ser associada novamente a outra venda. Nenhuma etapa alternativa aprova uma venda apenas pelo GSM.

### 8.4 Registros sem par

Se não houver par confirmado:

- o registro Datasys permanece como exclusivo/pendente;
- o registro Thalles que não foi usado permanece como exclusivo/pendente, respeitadas as exclusões;
- GSM ausente ou inválido recebe diagnóstico específico;
- não se força associação entre transações diferentes apenas por semelhança de telefone.

### 8.5 Nome de loja inferido do código PDV

O código de loja do Thalles só é convertido para um nome de loja quando há evidência de correspondência confiável:

- associação transacional única ou fallback já confirmado;
- loja Datasys com nome válido;
- o mesmo código de PDV só pode apontar para um nome de loja.

Se o mesmo código aparecer ligado a nomes de lojas diferentes, a inferência é recusada.

---

## 9. Deduplicação e preservação de evidências

### 9.1 Thalles

A chave principal de deduplicação é o ID do pacote, normalizado. Linhas sem ID do pacote não são agrupadas artificialmente: cada ocorrência permanece independente.

Quando o mesmo ID aparece em mais de uma linha/aba:

- o sistema escolhe uma linha canônica;
- dá preferência à aba chamada “Original”;
- em caso de empate, prefere a menor linha de origem;
- as demais linhas são preservadas na lista de duplicidades.

O sistema verifica conflito nos campos:

- GSM;
- protocolo/ordem transacional;
- IMEI;
- ICCID;
- serial de acessório;
- plano;
- operação;
- modalidade;
- contrato;
- CPF/CNPJ;
- data da venda.

Operação e modalidade são comparadas normalizadas (acentos/maiúsculas não geram conflito). Se algum campo tiver valores não vazios diferentes dentro do mesmo ID, a linha canônica recebe `duplicateConflict` e a lista de campos conflitantes. Essa situação bloqueia a aprovação automática e exige revisão manual.

Cópias sem conflito continuam registradas no relatório de duplicidades, mas não são automaticamente tratadas como conflito de dados.

### 9.2 Datasys

Linhas Datasys com o mesmo pedido/Siebel são itens da mesma venda e são reunidas no grupo (8.2). Somente uma linha **idêntica** a outra (todos os campos iguais) é tratada como cópia: a primeira é usada e as demais aparecem na aba **Duplicidades**. Linhas com a mesma chave mas conteúdo diferente (outro contrato, outra data, outro item) nunca são descartadas.

### 9.3 Relatório de duplicidades

As cópias preservadas são exportadas na aba **Duplicidades**, com fonte, aba, linha, chave, GSM, pedido/protocolo, operação, status e observação.

---

## 10. Validações de campos

As comparações são feitas após normalização e somente quando o campo é aplicável.

### 10.1 GSM

- Para operação normal, compara os GSMs Datasys e Thalles.
- A quantidade e os valores distintos precisam coincidir.
- Se uma das fontes não tiver os dados necessários, o estado é “sem dados”, não “diverge”.
- Para portabilidade, o sistema tenta comparar o GSM portado do Datasys, e não o número provisório da transação.
- Quando a operação é portabilidade mas a fonte não possui coluna explícita de GSM portado, o GSM fica como “não aplicável” na comparação de divergência, para não tratar número provisório e número portado como se fossem a mesma chave.

### 10.2 Portabilidade no CBCF

O resultado conserva os campos `portability` e `portedGsm`.

No agente CBCF:

1. A primeira consulta utiliza o GSM informado na venda.
2. Se não encontrar contrato e a venda estiver identificada como portabilidade, tenta o GSM portado explícito, desde que exista um único número portado distinto e todas as vendas daquele GSM pertençam ao contexto de portabilidade.
3. Se ainda não houver contrato, pode pesquisar CPF/CNPJ não ambíguo e examinar GSMs relacionados.
4. Uma inferência sem número de contrato só é permitida quando a relação é única: uma venda, um contrato CBCF e vínculo comercial confirmado. No caminho de portabilidade, o GSM portado explícito ou um único GSM relacionado pode sustentar essa associação.
5. Mais de um GSM relacionado ou mais de um contrato não autoriza escolher arbitrariamente um resultado.

A regra protege o caso em que o Datasys registra o número provisório e o contrato CBCF apresenta o número portado.

### 10.3 Plano

A comparação de plano é executada somente quando a própria linha é uma operação de plano ainda elegível. Linhas de aparelho/acessório são avaliadas como produto e não têm o plano associado comparado como se fosse o item vendido.

- Todos os planos distintos aplicáveis precisam coincidir.
- Desde 1.1.8, plano que difere só na versão do catálogo ("TIM BLACK A 6.0" × "TIM Black A 9 0") não é divergência: o cruzamento registra "plano: confere (versão diferente)". Confirmado pelo responsável em 16/12/2026: é só nomenclatura diferente no lançamento e a venda continua válida.
- Ausência de plano em uma fonte resulta em “sem dados”.
- Plano preenchido isoladamente não é prova suficiente de que duas linhas representam a mesma transação.

### 10.4 Aparelho e IMEI

Para itens classificados como aparelho, a comparação pretendida é:

- serial do aparelho no Datasys;
- IMEI no Thalles.

O sistema não deve comparar ICCID como IMEI.

### 10.5 Acessórios e serial de acessório

A regra de negócio pretendida é comparar o serial do acessório no Datasys com o campo Serial Acessório do Thalles, separado da comparação de IMEI de aparelhos.

Implementado na versão 1.1.0: o serial do acessório TIM no Datasys é guardado como serial de acessório (não como IMEI) e comparado com a coluna Serial Acessório do Thalles. Seriais alfanuméricos são preservados. Divergência de serial é erro; ausência do serial em uma das fontes é “sem dados”, não divergência. Coberto pelo caso 32 de `tests/test_audit_pipeline.js`.

### 10.6 CPF/CNPJ

Se Datasys e Thalles tiverem documentos válidos e nenhum documento comum entre as fontes, é criada divergência de CPF/CNPJ. Se uma fonte não fornecer documento, o sistema não inventa um valor para completar a comparação.

---

## 11. Validação operacional do Thalles

O status é lido por linha associada.

- Status contendo “Green” é tratado como Green/Liberado.
- O grupo só é considerado integralmente Green quando existe pelo menos uma linha Thalles e todas as linhas associadas possuem status contendo “Green”.
- Um status vazio, em análise ou diferente de Green não equivale a liberação.

O sistema reconhece como possíveis falhas de validação valores que indiquem cancelamento, reprovação, negativa, recusa, invalidez, divergência, erro ou falha. Também reconhece códigos como `red`, `black`, `cpfnotfound`, `cpfnotmatch`, `notsameperson`, `notfacematch` e `notcpfface`.

Uma falha reconhecida é registrada como divergência e impede a liberação automática.

**Green no Thalles e fidelização no CBCF são verificações separadas.** Green não comprova fidelização; fidelização no CBCF não substitui o vínculo comercial.

---

## 12. Documentação exigida no Thalles

O tipo documental é determinado pela operação, descrição e classificação do item:

| Tipo detectado | Critério implementado |
|---|---|
| Fibra | Grupo/descrição/plano/operação contém Fibra ou Ultrafibra. Fibra exige documento Fibra e fidelização própria no CBCF (desde 1.1.3, decisão do responsável). |
| Aparelho | Grupo de estoque indica aparelho, tipo de produto `AP`, ou existe IMEI reconhecido. |
| Acessório TIM | Produto pertence ao catálogo oficial de acessórios TIM. |
| Plano faturado | Operação de plano faturado ainda elegível (por exemplo, mudança de plano comum), fora de pré-pago puro, Controle Fit e Express. Desde 1.1.4 Dependente também exige esse documento (contrato no Thalles); Express e Controle Fit são excluídos em qualquer operação. |

A regra compara o número completo do contrato encontrado nas linhas Datasys com os contratos das linhas Thalles.

- Um único contrato Datasys localizado no Thalles: documentação encontrada.
- Um único contrato Datasys ausente do Thalles: gera erro **Documentação não enviada**. A busca considera os contratos de **todo** o relatório Thalles (mesmo sem vínculo de protocolo).
- Nenhum contrato no Datasys: a regra registra que não há contrato de origem para comparar, mas não cria o erro de documento ausente apenas por isso.
- Mais de um contrato Datasys: **pendente** (“Contrato ambíguo no Datasys”); não se escolhe um número por aproximação.

Quando o erro é “Documentação não enviada”, a ação recomendada é solicitar à loja o envio da documentação do contrato no Thalles e reprocessar a venda após a inclusão.

Planos Fit e Express e pré-pago puro não entram nessa exigência de documentação de plano faturado. Acessórios de terceiros não entram na exigência de acessório TIM.

---

## 13. Regras de consulta CBCF

### 13.1 Critérios de elegibilidade

Uma venda só pode ser enviada para consulta em lote quando satisfaz todos os critérios:

- GSM normalizado com 10 a 13 dígitos;
- não é troca de chip, troca de titularidade, ativação/migração Express ou Fit, nem plano Dependente (que é auditado, mas não gera fidelidade);
- vínculo Datasys/Thalles confirmado;
- status Green confirmado no Thalles;
- operação exige consulta CBCF;
- contrato não é ambíguo;
- data da venda não é ambígua e é reconhecida.

Se a venda não tiver número de contrato, o GSM precisa corresponder a uma única venda elegível dentro do lote. Se houver mais de uma venda para o GSM e não houver contrato que diferencie as operações, a associação fica pendente.

Antes do envio, as vendas são reconferidas por `filterEligibleCbcfSales`; venda fora do escopo, sem vínculo, sem Green ou que não exige CBCF nunca é enviada. A aplicação envia os GSMs em blocos de cinco. O agente local aceita no máximo 200 GSMs por chamada e até 5.000 referências de venda no campo `sales`. GSMs repetidos são deduplicados mantendo a relação com os índices de origem.

### 13.2 Login e segurança do navegador

- O agente escuta apenas em `127.0.0.1:8765`.
- O navegador usa um perfil persistente local do Windows.
- O operador realiza manualmente o login no portal.
- A presença do botão visível **LOGOUT** é usada como indicação técnica de sessão autenticada.
- Se a sessão expirar, o agente abre/restaura a janela para o operador autenticar novamente.
- A sessão CBCF, cookies e credenciais não são enviados à API central.
- O sistema não contorna MFA nem automatiza credenciais.

O perfil persistente do CBCF fica em `%LOCALAPPDATA%\Telecel\Both\cbcf-profile`. Ele não deve ser compartilhado, enviado ao GitHub ou copiado entre operadores.

### 13.3 Pesquisa por GSM

O agente normaliza o GSM e exige 10 a 13 dígitos. A pesquisa usa a opção de busca de contratos por número de telefone no CBCF.

Se a tela não estiver na página inicial, o agente tenta retornar à tela de busca, preservando a mesma sessão autenticada. A coleta considera tabelas e linhas visíveis retornadas pelo portal.

### 13.4 Pesquisa complementar por CPF/CNPJ

A pesquisa por CPF/CNPJ ocorre quando a pesquisa por GSM não localiza contratos.

- Só utiliza CPF/CNPJ com 11 ou 14 dígitos e não ambíguo.
- A busca pode retornar vários cadastros e GSMs relacionados.
- O CPF/CNPJ é mascarado nas mensagens/resultados do agente.
- A pesquisa é mantida em cache temporário por 15 minutos.
- GSMs relacionados são consultados individualmente.
- Encontrar um cadastro ou um GSM relacionado não prova, por si só, que o contrato corresponde à venda auditada.

A associação final continua condicionada ao contrato exato ou à inferência única permitida.

### 13.5 Correspondência do contrato

Quando o número do contrato é informado nos relatórios, o agente procura o número completo nas células da linha do contrato CBCF.

A regra:

- remove pontuação e compara o número completo;
- aceita o número quando a célula inteira contém apenas aquele número;
- aceita o número completo como token quando está precedido de rótulo de contrato, mesmo que a célula apresente outros campos;
- permite separadores de apresentação como ponto, espaço, barra ou hífen;
- não aceita correspondência parcial dentro de GSM, protocolo ou outro identificador.

Se o contrato informado não for encontrado, não se abre um contrato diferente só por ter o mesmo GSM.

### 13.6 Inferência conservadora sem contrato informado

Quando o relatório não informa contrato, o agente só permite inferência se:

- existe exatamente uma venda para o GSM;
- o CBCF retorna exatamente um contrato;
- o vínculo Datasys/Thalles está confirmado;
- não há contrato, data ou CPF/CNPJ ambíguo;
- a data da venda está disponível.

Na portabilidade, a inferência pode usar o GSM portado explícito ou o único GSM relacionado comprovado. Mais de uma venda, mais de um contrato ou mais de um GSM relacionado não permite essa inferência.

### 13.7 Abertura do contrato e abas de fidelização

Depois de associar uma linha de contrato à venda, o agente abre o contrato e lê separadamente:

- **Fidelizações Correntes**;
- **Fidelizações Terminadas**.

A tabela é reconhecida por cabeçalhos que contenham Categoria e Motivo. As linhas e seus valores são preservados.

Quando a tabela não aparece, o agente procura no texto visível uma mensagem explícita de estado vazio (por exemplo, ausência de registros/fidelizações). Uma aba só é considerada vazia confirmada quando a mensagem se enquadra nos padrões reconhecidos. Ausência de tabela sem mensagem clara é falha de leitura, não prova de que não existem fidelizações.

O agente pode abrir controles que estejam explicitamente rotulados como detalhes, visualização ou consulta da fidelização. Não seleciona controles identificados como editar, alterar, excluir, remover, cancelar ou inativar. Os campos de detalhe procurados incluem:

- Categoria;
- Tipo de Benefício;
- Motivo;
- Data de Criação;
- Data de Expiração;
- Desconto;
- Status;
- Valor da Multa;
- Forma da Multa.

A inspeção de ações, por si só, apenas identifica controles e linhas clicáveis; não confirma que o clique abre detalhes. Esse caminho depende do padrão visual real do CBCF e precisa de homologação com sessão autorizada.

O limite de contratos visíveis processados por GSM é 500.

### 13.8 Avaliação temporal

A data da venda é comparada com as datas de criação/início e expiração/fim de cada fidelização nas duas abas.

- Início e fim são inclusivos: `início <= data da venda <= fim`.
- Se pelo menos uma fidelização tiver período que inclui a data da venda, o resultado é **fidelity_active_on_sale_date**.
- Se houver linhas de fidelização, todas as datas forem reconhecidas e nenhuma vigência incluir a data, o resultado é **no_fidelity_on_sale_date**.
- Se não houver nenhuma linha de fidelização nas duas abas, o resultado é **no_fidelity_rows**.
- Se alguma linha tiver data inicial ou final ausente/não reconhecida, o resultado é **period_indeterminate**.
- Se as abas não tiverem sido lidas integralmente, o resultado é **fidelity_read_incomplete**.

Datas reconhecidas pelo auxiliar Python incluem ISO, `DDMMYYYY`, `YYYYMMDD`, `DD/MM/YYYY`, `DD-MM-YYYY`, `DD.MM.YYYY` e ano de dois dígitos no formato `DD/MM/YY`.

### 13.9 Status de consulta do agente

| Status | Significado |
|---|---|
| `completed` | Os contratos associados foram abertos e as abas foram lidas ou tiveram estado vazio explícito confirmado. |
| `partial` | A coleta de pelo menos uma aba ou contrato ficou incompleta, ou houve contratos omitidos pelo limite. |
| `no_contract_found` | Nenhum contrato foi localizado **e** o portal exibiu mensagem explícita de “nenhum resultado”. Sem essa mensagem, a venda fica `search_result_unrecognized` (pendente). |
| `error` | Falha técnica ou de acesso durante a consulta. |
| `pending` | Estado inicial, ainda não concluído. |

Uma coleta `partial` ou `error` não prova que a fidelidade inexiste. Ela deve continuar pendente e pode exigir nova tentativa.

Por venda, o agente devolve também `saleChecks` (calculado em `audit_helpers.evaluate_sale_checks`). Além dos status de 13.8, existem:

| Status da venda | Significado | Categoria |
|---|---|---|
| `cbcf_not_queried` | O GSM da venda não chegou a ser consultado no lote. | Pendente |
| `cbcf_lookup_error` | Falha técnica na consulta do GSM. | Pendente |
| `person_search_incomplete` | Pesquisa complementar por CPF/CNPJ não concluída. | Pendente |
| `search_result_unrecognized` | Tela de resultado sem contrato e sem mensagem explícita de ausência. | Pendente |
| `contract_not_matched` | Contratos encontrados, nenhum com o número da venda e nenhuma associação segura pela linha ou pelo tipo. | Pendente (desde 1.1.6; antes era erro) |
| `contract_not_found_in_client_pages` | Busca caiu em "Buscar Clientes" (várias contas) e nenhuma conta pôde ser associada. | Pendente |

Quando há fidelizações em vários períodos e ao menos uma vigente na data, o resultado é vigente, mesmo que outra linha tenha data incompleta.

---

## 14. Classificação final de cada venda

A classificação visível é calculada nesta ordem lógica:

### 14.1 Erro

O resultado é classificado como **erro/reprovado** quando:

- existe uma divergência ou falha de validação na lista `errors`;
- há falha de documentação exigida, como contrato do aparelho/plano/fibra/acessório TIM não localizado no Thalles;
- a venda exige CBCF e recebe um dos status que indicam falta de contrato/fidelização:
  - `no_contract_found`;
  - `no_fidelity_rows`;
  - `no_fidelity_on_sale_date`;
- a venda exige CBCF e a vigência não cobre a data da venda.

A expressão exibida é **Erro de fidelidade — Fidelidade não criada** (ou “sem vigência na data da venda” para `no_fidelity_on_sale_date`). Isso significa que o sistema não encontrou evidência de fidelização válida para a operação e data consultadas; a regularização deve ser conferida no CBCF.

### 14.2 Pendente

O resultado permanece **pendente/revisão** quando, entre outras situações:

- não há vínculo transacional confirmado;
- GSM está ausente ou inválido;
- o status Green não foi confirmado;
- há chave de pacote duplicada com dados conflitantes;
- contrato, CPF/CNPJ ou data estão ambíguos;
- não há contrato único comprovado (sem número de contrato no relatório, o vínculo só é aceito com um único contrato no GSM ou, com vários contratos no cadastro, com uma única linha da lista do CBCF cujo telefone é o GSM da venda — `unique_phone_row`);
- consulta CBCF falhou ou ficou parcial;
- leitura de uma aba não foi concluída;
- período de fidelização não pode ser calculado por falta de datas;
- histórico complementar por CPF/CNPJ não foi concluído;
- o CBCF ainda não foi consultado;
- a operação não pôde ser classificada (6.9).

A ordem de avaliação em `audit-engine.js` (`resultState`) é: erros → fidelidade não criada (se CBCF exigido) → duplicidade conflitante → sem vínculo → GSM ausente → sem Green → operação não classificada → contrato ambíguo no Datasys → CPF/CNPJ ambíguo → data ambígua → contrato ambíguo → CBCF não vigente/inconclusivo → histórico CPF/CNPJ pendente → aprovada.

Pendente não significa automaticamente reprovado.

### 14.3 Liberado

Para liberação automática, o sistema exige:

- nenhum erro de validação;
- ausência de conflito de duplicidade que bloqueie o resultado;
- vínculo transacional confirmado;
- status Green/Liberado confirmado no Thalles;
- se `cbcfRequired` for verdadeiro, confirmação de fidelização ativa na data da venda;
- ausência de pendência documental legada aplicável.

Uma operação que não exige CBCF pode passar sem essa consulta, mas continua precisando de vínculo, Green e demais validações aplicáveis.

**A aplicação não deve marcar como liberada uma venda só porque o CBCF encontrou um cliente ou um GSM.** A consulta temporal é uma evidência, não substitui o vínculo comercial.

### 14.4 Regras específicas de fidelidade

A função que reconhece “fidelidade não criada” considera exatamente os status:

- `no_contract_found`;
- `no_fidelity_rows`;
- `no_fidelity_on_sale_date`.

Já estes status são inconclusivos/pendentes, não “fidelidade não criada”:

- `contract_not_matched` (desde 1.1.6: o número do relatório pode não ser o contrato CBCF);
- `contract_not_found_in_client_pages`;

- `fidelity_read_incomplete`;
- `period_indeterminate`;
- `sale_date_missing`;
- `sale_date_ambiguous`;
- `ambiguous_contract_match`;
- `sale_document_ambiguous`;
- `sale_transaction_unmatched`;
- `cbcf_lookup_error`;
- `cbcf_not_queried`;
- `person_search_incomplete`;
- `search_result_unrecognized`.

A classificação de erro por fidelidade também é condicionada a `cbcfRequired === true`. Desde 1.1.4 (regras da gerência): ativação, migração e troca de plano comum, com ou sem aparelho, acessório TIM e Fibra exigem fidelização no CBCF; Dependente e aparelho vendido na base exigem só o contrato no Thalles; Express/Controle Fit, aparelho pré da aba Diversos e o que está fora do escopo não entram.

### 14.5 Operações que exigem CBCF

Regras enviadas pela gerência em 15/12/2026 (implementadas na 1.1.4):

| Venda | Contrato no Thalles | Fidelização CBCF |
|---|---|---|
| Ativação (com ou sem aparelho) | Sim | Sim |
| Migração (com ou sem aparelho) | Sim | Sim |
| Troca de plano (com ou sem aparelho) | Sim | Sim |
| Dependente (ativação, migração ou troca de plano) | Sim | Não |
| Aparelho vendido na base | Sim | Não |
| Aparelho pré vendido na aba Diversos | Desconsiderado | Desconsiderado |
| Plano Express ou Controle Fit | Desconsiderado | Desconsiderado |

A regra de `requiresCbcfForSale` é:

1. pré-pago puro e plano Express ou Controle Fit **em qualquer operação** (ativação, migração, troca de plano, portabilidade): não entram na auditoria (`plano_express_fit`);
2. aparelho pré-pago vendido na aba Diversos: não entra na auditoria (`aparelho_pre_diversos`). É reconhecido pela modalidade "Diversos" / "Aparelho | Acessórios | Garantia/Seguro" ou por aparelho com plano/operação pré-pago;
3. plano Dependente (ativação, migração, troca, portabilidade): entra na auditoria e exige o contrato no Thalles (documento de plano faturado), mas não vai ao CBCF;
4. aparelho: exige CBCF quando a própria linha ou outra linha do mesmo protocolo é ativação, migração, troca de plano ou portabilidade de plano comum (`planOperationRequiresCbcf`, marcado em `associatedPlanRequiresCbcf`). Aparelho vendido na base (troca de aparelho, `fid_base`, venda sem operação de plano) ou com operação de Dependente/Express/Fit exige só o contrato no Thalles;
5. acessório TIM do catálogo: validação CBCF própria (a gerência não citou; regra anterior mantida);
6. ativação, migração para plano faturado (inclusive pré → pós), troca de plano comum ou portabilidade comum: contrato no Thalles e CBCF;
7. Fibra: documentação Fibra e fidelização no CBCF (decisão do responsável de 14/12/2026; a gerência não citou).

**Escolha do contrato no CBCF por tipo (desde 1.1.3).** O Both envia ao agente o tipo da venda (plano, aparelho, acessório TIM ou Fibra). Na lista de contratos do cadastro, o contrato de Fibra aparece com telefone zerado e "Fiber" (ex.: `(00) 00000-0000 | Fiber | Ativo`). Sem número de contrato no relatório:
- venda de Fibra: usa a única linha de Fibra da lista (`unique_fiber_row`, "Associação pelo tipo"); nenhuma ou várias → pendente;
- plano, aparelho e acessório: nunca são associados à linha de Fibra (nem pelo contrato único nem pelo telefone);
- várias vendas móveis do mesmo GSM sem número de contrato (ex.: aparelho + troca de plano): todas vão ao CBCF e ficam com o único contrato móvel da lista, ou com a única linha cujo telefone é o GSM (`unique_line_contract`, "Associação pela linha"). Cada venda é conferida na sua própria data. Antes essas vendas nunca eram consultadas e ficavam em "Aguardando consulta CBCF". Se houver Fibra sem contrato no mesmo GSM, continuam fora da consulta (pendentes).
Se o contrato aberto for de outro tipo (venda de Fibra em contrato móvel ou o contrário), a venda fica pendente com `contract_type_mismatch`. Quando há fidelização vigente, o motivo (ex.: "Multa TIM Controle", "Multa Desc Aparelho Fibra") aparece no resultado para o auditor conferir se é a fidelização do produto. A distinção automática pelo motivo ainda depende de homologação (H17).

**Cliente com várias contas (desde 1.1.6).** Às vezes a busca do GSM cai na tela "Buscar Clientes" (Código do Cliente · Nome · Resp. Pagamento), com uma linha por conta do cliente (móvel, Fibra…) e sem telefone ou número de contrato. O agente abre cada conta (até 10, somente leitura; o texto da página fica só em memória) e associa: (1) a conta cuja página mostra o número de contrato da venda (`exact_contract_in_page`); senão, com todas as contas lidas e a venda vinculada ao Thalles, (2) venda de Fibra → única conta de Fibra; plano/aparelho/acessório → única conta móvel que mostra o GSM, ou única conta móvel. Sem associação segura, `contract_not_found_in_client_pages` (pendente; nunca "Fidelidade não criada").

**Número de contrato que não aparece no CBCF (desde 1.1.6, todo tipo de venda).** A coluna Contrato do Datasys nem sempre traz o contrato CBCF. Quando o número não aparece na lista, a venda segue as mesmas associações de uma venda sem número (contrato único, telefone, linha, conta de Fibra) e o resultado registra que o número do relatório não apareceu. Sem associação, `contract_not_matched` é **pendente**: "Erro de fidelidade — Fidelidade não criada" só vale para `no_contract_found` (mensagem explícita do CBCF), `no_fidelity_rows` e `no_fidelity_on_sale_date`.

Em um grupo de protocolo, `groupRequiresCbcf` considera somente os produtos quando há aparelho/acessório TIM; só sem produto a operação de plano decide.

Quando aparelho/acessório e código de ativação/migração aparecem associados, a linha do produto permanece e a operação de plano não é contada. A comparação de plano e a fidelidade do plano não devem reprovar o produto por causa dessa operação.

---

## 15. Diagnósticos e ações recomendadas

O sistema gera motivo/evidência e ação recomendada por registro. Os diagnósticos cobrem:

- divergência de GSM, plano, serial/IMEI ou CPF/CNPJ;
- documentação não enviada;
- status Thalles diferente de Green;
- registro Datasys sem correspondência no Thalles;
- registro Thalles sem par no Datasys;
- GSM ausente/inválido;
- contrato não localizado ou ambíguo;
- CPF/CNPJ ambíguo;
- data ausente/ambígua;
- falha técnica ou leitura CBCF incompleta;
- vigência inconclusiva;
- fidelidade não criada/não vigente na data.

Quando possível, o diagnóstico inclui as linhas de origem do Datasys e do Thalles. A ação recomendada indica qual fonte ou evidência precisa ser conferida.

Exemplos de interpretação:

| Situação | Tratamento |
|---|---|
| Datasys e Thalles sem protocolo comum, sem fallback único | Não aprovar pelo GSM sozinho. Desde 1.2.3: venda sem pacote que confira é **Documentação não enviada** e pacote sem venda que confira é **Não lançada no Datasys** (erro). |
| Mais de um pacote com mesma chave, campos divergentes | Revisão manual de duplicidade. |
| Status Thalles diferente de Green | Pendente de liberação no Thalles. |
| Contrato exato não localizado no CBCF | Erro de fidelidade se a venda exigir CBCF; conferir o número e a criação. |
| Abas CBCF não lidas | Pendente; não afirmar ausência de fidelização. |
| Nenhuma vigência cobre a data da venda | Erro de fidelidade se CBCF for exigido. |
| GSM provisório de portabilidade diferente do GSM do contrato | Não tratar como divergência quando a regra de portabilidade comprovar o número portado. |

---

## 16. Painel, filtros e progresso

A tela oferece categorias:

- Todas;
- Pendentes;
- Aprovadas;
- Com erro.

Filtros disponíveis:

- loja;
- vendedor;
- resultado;
- GSM/telefone;
- protocolo;
- operação;
- origem (Datasys ou Thalles).

A busca de texto considera identificador do resultado, cliente, GSM, loja, vendedor, plano, protocolo, operação e origem.

O painel calcula total, liberadas, erros e pendentes com base nos registros que passaram pelas exclusões e pelo filtro de loja identificada.

**Progresso:** a barra mostra separadamente (1) conciliação concluída e (2) percentual de vendas que exigem CBCF já avaliadas, com o número de GSMs consultados no lote. 100% de conciliação não significa que todas as vendas tiveram CBCF confirmado.

Selecionar uma venda na lista não recarrega a lista: a posição de rolagem é preservada. Em telas estreitas (celular), a lista e os detalhes ocupam a largura total, sem rolagem horizontal.

A retomada automática se destina a vendas elegíveis para CBCF que ainda não chegaram a um estado terminal de consulta. Registros que precisam de correção documental ou vínculo manual não são transformados em consulta CBCF apenas por apertar “Retomar”.

---

## 17. Exportação Excel

### 17.1 Relatório de auditoria completa, erros ou liberadas

A aplicação pode exportar:

- auditoria completa;
- somente erros;
- somente liberadas.

A planilha apresenta, entre outros:

- Linha (GSM);
- CPF/CNPJ;
- contrato;
- cliente, loja, vendedor e plano;
- IMEI, ICCID e identificador não reconhecido;
- origem e método do vínculo;
- linhas de origem Datasys/Thalles;
- resumo do cruzamento;
- motivo/evidência;
- ação recomendada;
- validações de GSM, plano e serial;
- data da venda;
- status e vigência CBCF;
- contratos encontrados/consultados;
- quantidade de fidelizações lidas e falhas de leitura;
- status final.

### 17.2 Relatório detalhado Datasys + Thalles

O relatório possui oito abas:

1. **Resumo**;
2. **Vendas conferidas**;
3. **Divergências**;
4. **Pendências**;
5. **Registros exclusivos Datasys**;
6. **Registros exclusivos Thalles**;
7. **Duplicidades**;
8. **Instruções**.

Cada registro inclui situação final, resultado detalhado, motivo/evidência, ação recomendada, GSM, CPF/CNPJ, contrato, dados do pedido/protocolo, data, IMEI, serial de acessório, ICCID, status Thalles, documentação, CBCF exigido/situação, origem, método de vínculo e linhas/abas de origem.

A aba **Vendas conferidas** contém somente as vendas **aprovadas** (mesma regra do painel). Divergências contém os erros e Pendências contém os pendentes; o **Resumo** apresenta os mesmos totais exibidos no sistema (calculados por `summarizeResults`) e os ignorados por motivo.

### 17.3 Filtros e personalização

As abas de dados recebem AutoFilter. O cliente e o resultado são destacados por cor:

- verde: liberado;
- vermelho: erro/reprovado;
- laranja: pendente.

As colunas **Ação na planilha** e **Observação do usuário** permitem personalizar a cópia exportada:

- **Manter:** manter o registro;
- **Ocultar:** filtrar a linha para fora da visualização sem apagá-la;
- **Excluir:** filtrar, selecionar e excluir a linha no Excel;
- **Observação do usuário:** registrar o motivo da alteração.

Essas ações afetam somente o arquivo Excel exportado. Não alteram os arquivos originais Datasys/Thalles nem o histórico de auditoria salvo no sistema.

---

### 17.1 Documento do financeiro (desde 1.10.0)

Botão "Documento do financeiro" (`src/audit-finance.js`). Só informa: não muda o resultado de nenhuma venda.

- **Status da documentação:** LIBERADO (green), ANOMALIA DEFINITIVA (red e demais reprovações), FRAUDE (black), PACOTE INATIVADO (DISABLED), DOC. NÃO ENVIADA (sem pacote no Thalles), CONTRATO NÃO GERADO, EXPRESS, FIT, VENDA DUPLICADA, NÃO EXIGE (Fibra dispensada do Thalles e aparelho pré da aba Diversos) e A CONFERIR (o app não conseguiu decidir).
- **OK no percentual:** LIBERADO, EXPRESS e NÃO EXIGE. O restante conta como pendente, inclusive FIT, como no documento original.
- **OBS2 e perda:** só aparelho e acessório contam como perda, com problema comprovado de documentação, fidelização, plano lançado errado, linha desativada ou não localizada. AGUARDANDO CBCF e A CONFERIR não são perda.
- **Reembolso:** soma de ADM/Price das vendas com problema de documentação. Os valores vêm da tabela da TIM ou da planilha de reembolsos.
- **Regional:** vem pronta no app (`DEFAULT_GROUPS`, desde 1.10.2). O que for editado fica só no computador (`telecel-store-groups`) e vale no lugar do padrão. Loja fora da lista e sem regional sai em RESUMO SEM REGIONAL.
- Pacotes sem venda no Datasys ficam na aba SEM BAIXA NO DATASYS, fora dos percentuais.

## 18. Histórico local, retomada e sincronização central

### 18.0 Acompanhamento entre auditorias

- **Mesma venda:** reconhecida só por ID do pacote, pedido do Datasys ou protocolo. Número que aparece em mais de uma venda da mesma auditoria não liga nenhuma.
- **Comparação:** usa, entre as 15 auditorias salvas mais recentes, a última anterior que contém a venda.
- **Aprovação reaproveitada:** só `fidelity_in_window`, com GSM, CPF/CNPJ, contrato, data da venda, data do pacote e tipo iguais, evidência gravada dentro da janela de 15 dias e motivo aceito pela tabela atual. Erros e pendências nunca são reaproveitados.
- **Agenda:** vendas já consultadas com a janela aberta, só com fidelização de outro produto ou Fibra ainda não localizada. A data limite é o 15º dia.
- **Correções:** guardadas no banco local `telecel-auditoria-correcoes`, com os números da venda e o que foi anotado, sem nome, CPF ou telefone. Não mudam o resultado da auditoria.

### 18.0.1 Ranking, cobrança e PDF

- **Vendedor:** o do relatório; sem ele, o provável pela matrícula do Thalles (sempre marcado como provável); sem os dois, a matrícula.
- **Mês:** soma a auditoria aberta e as salvas (até 16), pela data da venda. Cada venda conta uma vez, pela auditoria mais nova em que aparece.
- **Semanas:** de segunda a domingo, pela data da venda.
- **Cobrança:** só vendas com erro, sem as marcadas como corrigidas depois da auditoria. Leva data, primeiro nome e inicial do cliente, 4 últimos números do telefone, pedido ou pacote, motivo e ação. Nunca leva CPF/CNPJ, telefone completo, contrato, IMEI ou nome completo.
- **PDF:** só totais, lojas e vendedores.

### 18.0.2 Reembolso da TIM: ADM/Price e Price Back (desde 1.7.0)

Informativo, por IMEI ou serial. Não muda a situação da venda. Módulo `src/audit-reimbursement.js`.

- **Tabela semanal da TIM** (abas de aparelhos e acessórios; a aba Trade In não entra): guardada por data de início no banco local `telecel-tabela-tim`. Vale a última tabela que começou até o dia da venda. Sem tabela da época, usa a mais antiga guardada e avisa na origem do valor.
- **Tipo:** ADM quando a coluna "Regra Reembolso Pós Fidelizado" diz ADM e o plano não é Controle. Nos outros casos, Price Oferta.
- **Margem:** 1 − valor de compra ÷ base de faturamento da compra (Datasys).
- **Valor Price** (só Price Oferta): (preço base de faturamento da tabela − valor vendido) × (1 − margem) × (1 − 9,25%).
- **Valor Price Back:** (base de faturamento da venda − preço sem fidelidade da tabela) × (1 − margem) × (1 − 9,25%).
- **Planilha de reembolsos** já calculada: os valores dela valem no lugar do cálculo. Só são lidos serial, pedido, data, loja, produto, tipo e valores.
- O mesmo IMEI em duas vendas da auditoria conta uma vez só.

Pontos em aberto com a responsável pelos reembolsos: valor esperado para ADM (a planilha não calcula) e margem fixa por produto (a planilha usa valores digitados; o app usa o custo da compra).

### 18.1 Histórico local

O armazenamento local usa IndexedDB, banco `telecel-auditoria-local`, com:

- `audits`: auditorias e resultados completos;
- `auditMeta`: metadados para listar o histórico sem carregar todos os resultados.

A migração de metadados é executada fora do caminho crítico de abertura da interface. A lista apresenta até as 100 auditorias mais recentes. A restauração recupera resultados, resumo, estado e evidências CBCF salvas.

### 18.2 Sincronização central opcional

A sincronização é ativada somente quando:

- uma URL de servidor central está configurada;
- o usuário está autenticado;
- uma loja acessível está selecionada.

Nessa situação, a aplicação envia resultados, resumo, duração e arquivos de origem Datasys/Thalles ao servidor configurado. A interface informa essa transmissão.

A primeira sincronização envia a auditoria completa. As seguintes enviam somente os resultados alterados (`PATCH /api/audits/{id}/results`), com controle otimista de revisão: se outro checkpoint chegou antes, o servidor responde 409 e o aplicativo relê a revisão e tenta de novo, sem perder resultados. O servidor recusa (409) um checkpoint que reduziria a lista de resultados de uma auditoria concluída. Os identificadores de auditoria são UUID.

Sem login central e loja selecionada, os dados permanecem no navegador/dispositivo local.

### 18.3 Contas e permissões

O servidor central oferece os papéis:

- **admin:** pode acessar todas as lojas ativas e administrar lojas/usuários;
- **auditor:** só pode acessar as lojas atribuídas.

Não há cadastro público. O primeiro administrador é provisionado por variáveis de ambiente. Senhas são armazenadas com hash scrypt e o token de acesso expira em oito horas.

### 18.4 Arquivos e eventos

O servidor central:

- persiste auditorias, resultados, resumo, duração, usuário e loja;
- registra eventos de criação, atualização/checkpoint, upload e download;
- guarda nome original, tipo, tamanho e SHA-256 dos arquivos;
- aceita `.xls`, `.xlsx` e `.csv`, conferindo a assinatura do conteúdo;
- limita uploads a 100 MB;
- sanitiza o nome do arquivo e entrega downloads com `Content-Disposition: attachment` e `X-Content-Type-Options: nosniff`;
- oculta lojas inativas e limita tentativas de login (5 por e-mail e 20 por IP em 15 minutos, resposta 429);
- exige senha de administrador inicial com 12 caracteres ou mais;
- evita armazenar novamente o mesmo conteúdo quando o SHA-256 já está anexado à auditoria;
- verifica se o arquivo solicitado está dentro da raiz de armazenamento permitida.

O controle de revisão evita aplicar checkpoints fora de sequência e trata revisões repetidas de forma idempotente.

### 18.5 Separação entre servidor e CBCF

O servidor central não recebe nem compartilha:

- cookies CBCF;
- credenciais TIM;
- token RSA;
- perfil persistente do navegador;
- diretório `.both-profile` / `cbcf-profile`.

O agente CBCF continua sendo local ao computador do operador e escuta apenas em loopback.

---

## 19. Aplicativo Windows e inicialização

O launcher Windows:

1. verifica se as portas locais 8000 e 8765 estão livres;
2. prepara a pasta de dados local em `%LOCALAPPDATA%\Telecel\Both`;
3. inicia o agente CBCF em `127.0.0.1:8765`;
4. inicia o servidor da interface em `127.0.0.1:8000`;
5. confirma a disponibilidade dos dois serviços;
6. abre a janela nativa WebView2 apontando para a interface local;
7. usa a placa de vídeo (`desktop/graphics.py`); volta ao desenho por software pelo atalho "Modo estável" ou depois de duas aberturas seguidas sem confirmação da tela;
8. grava o log do launcher em `%LOCALAPPDATA%\Telecel\Both\launcher.log`.

A integração desktop permite salvar os relatórios Excel pelo diálogo nativo do Windows. O conteúdo é validado e limitado antes de ser gravado como `.xlsx`.

O build Windows instala dependências Python, Chromium do Playwright, arquivos da interface, agente e WebView2 bootstrapper. O Inno Setup cria o instalador. A geração do ícone personalizado depende de npm/node disponíveis na máquina de build; sem eles, o build pode seguir sem esse ícone.

---

## 20. Testes e o que eles comprovam

O workflow `validate.yml` (em todo push, pull request e antes de qualquer build) executa:

- verificação de versão única (`scripts/check_version.py`);
- compilação Python de agente, auxiliares, launcher, servidor local, API e backup;
- `node --check` de todos os arquivos JavaScript;
- testes Python (`unittest discover`): auxiliares CBCF, segurança do agente, API central, servidor local e versão;
- `tests/test_audit_match.js`, `tests/test_audit_thales.js`, `tests/test_excel_export.js`;
- `tests/test_audit_pipeline.js` (55 testes): os 36 casos obrigatórios de regra no fluxo completo, regressões, importação (cabeçalho deslocado, linhas em branco, CSV, aba vazia), histórico antigo e volume (20.000 vendas em menos de 30 s);
- `tests/ui_import_smoke.py`: interface real no Chromium com planilhas sintéticas e CBCF **simulado** — importação, seleção sem perder rolagem, celular, restauração após recarregar e Excel.

O workflow `windows-installer.yml` só gera o instalador depois desses testes, calcula o SHA-256 e só publica Release em tag `v<VERSION>` nova (nunca reaproveita tag existente).

Os testes sintéticos verificam fluxo de interface, exclusões, persistência e estrutura do relatório. **CBCF mockado não comprova que a coleta funciona com o portal real.** O teste real depende de conta TIM autorizada, sessão válida, acesso ao portal e homologação por operador.

A aprovação do workflow de código não substitui:

- homologação de consultas CBCF reais;
- instalação em Windows limpo;
- validação operacional de cada modalidade de venda;
- confirmação de backup/restauração do servidor central.

---

## 21. Pontos de atenção e limites conhecidos

Esta seção registra situações que não devem ser escondidas pela documentação.

1. **Serial de acessórios:** corrigido na 1.1.0 (ver 10.5). Precisa apenas de conferência com planilhas reais, porque depende de o Datasys trazer o serial na mesma coluna de serial/IMEI.
2. **Nomes de cabeçalho:** se um relatório mudar os cabeçalhos sem corresponder aos aliases reconhecidos, alguns campos ficam vazios. A aplicação evita aproximações perigosas para cliente, plano e vendedor; pode ser necessário ajustar o mapeamento no código.
3. **Vínculo sem identificador:** registros sem protocolo comum e sem combinação alternativa única permanecem pendentes. Não se deve forçar vínculo apenas por GSM ou CPF/CNPJ.
4. **Portabilidade sem GSM portado explícito:** o comparador deixa a validação de GSM como não aplicável para evitar falso erro entre número provisório e portado. A associação CBCF só pode avançar com evidência única e segura.
5. **Contrato em formato diferente:** a comparação exige o número completo. Se o CBCF apresentar um formato que não esteja coberto pelo rótulo/token reconhecido, o contrato pode não ser associado e a coleta ficará parcial ou pendente.
6. **CBCF não homologado em tempo real:** a interpretação de abas, mensagem de estado vazio e controles de detalhes depende do HTML visível no portal. Mudanças de layout podem exigir atualização do agente.
7. **Histórico de fidelização:** contrato desativado e fidelização terminada são conceitos distintos. A avaliação depende das linhas de fidelização e de seus períodos, não apenas do status geral do contrato.
8. **Loja não identificada:** linhas sem nome de loja válido são excluídas do conjunto final, mesmo que outros campos pareçam corretos. A origem precisa ser corrigida ou a regra de identificação da loja precisa ser ampliada de forma segura.
9. **Progresso:** “100% analisado” não quer dizer “100% com CBCF confirmado”. O painel mantém contagem separada das pendências e da consulta.
10. **Dados pessoais:** os relatórios contêm dados de clientes. O acesso central, os arquivos, backups e perfil local do navegador precisam de controles de acesso, criptografia e retenção adequados no ambiente implantado.

---

## 22. Arquivos que devem ser consultados ao mudar uma regra

| Tipo de mudança | Arquivos principais | Teste correspondente |
|---|---|---|
| Cabeçalho/coluna/importação | `audit-engine.js` | `tests/test_audit_pipeline.js`, `tests/ui_import_smoke.py` |
| Vínculo Datasys/Thalles | `audit-match.js`, `audit-engine.js` | `tests/test_audit_match.js`, `tests/test_audit_pipeline.js` |
| Pré-pago, Fit, Express, aparelho e plano | `audit-match.js` | `tests/test_audit_match.js`, `tests/test_audit_pipeline.js` |
| Catálogo de acessórios TIM | `audit-products.js` | `tests/test_audit_match.js` |
| Deduplicação Thalles | `audit-thales.js` | `tests/test_audit_thales.js` |
| CBCF, contrato ou fidelidade | `both-local/agent.py`, `both-local/audit_helpers.py`, `audit-engine.js` | `tests/test_audit_helpers.py`, `tests/test_audit_pipeline.js` e homologação CBCF real |
| Estados e classificações | `audit-engine.js` (`resultState`) | `tests/test_audit_pipeline.js` |
| Ranking, cobrança e PDF | `audit-ranking.js`, `audit-pdf.js` | `tests/test_ranking.js`, `tests/ui_followup_smoke.py` |
| Acompanhamento e agenda | `audit-followup.js`, `audit-store.js` | `tests/test_acompanhamento.js`, `tests/ui_followup_smoke.py` |
| Planilhas Excel | `audit-report.js` | `tests/test_excel_export.js`, `tests/test_audit_pipeline.js` |
| Histórico local | `audit-store.js`, `audit-engine.js` (`migrateAuditRecord`) | `tests/ui_import_smoke.py`, `tests/test_audit_pipeline.js` |
| Contas, lojas, histórico central | `server/app.py` e migrações | `tests/test_central_api.py` |
| Inicialização Windows | `desktop/launcher.py`, `desktop/static_server.py`, `desktop/build-windows.ps1` | `tests/test_static_server.py`, build e teste em Windows |
| Versão | `VERSION` | `tests/test_version.py`, `scripts/check_version.py` |

### Regra de manutenção

Toda mudança em regra de negócio deve atualizar este documento e adicionar/ajustar um teste que reproduza o caso. Não duplicar a mesma regra em vários módulos sem necessidade: manter a regra no módulo responsável e fazer os demais componentes chamarem essa implementação. Antes de publicar, executar a validação Python, JavaScript e Excel; para alterações CBCF, concluir também a homologação real autorizada.

---

## 23. Resumo das regras fundamentais

1. Siebel/Protocolo é a chave transacional prioritária; GSM sozinho nunca aprova vínculo.
2. Fallback só é aceito com combinações únicas e sem conflitos conhecidos.
3. Troca de chip, troca de titularidade, eSIM, pré-pago puro, Express ou Controle Fit (qualquer operação), aparelho pré da aba Diversos, acessórios de terceiros, alterações cadastrais, tentativas do Thalles sem pacote e loja não identificada ficam fora do escopo (IGNORADO). **Plano Dependente entra na auditoria, exige o contrato no Thalles e não vai ao CBCF.** Ativação/migração para plano comum faturado — inclusive pré → pós e TIM Black sem aparelho — entra.
4. Uma linha fora do escopo não elimina uma linha de aparelho/acessório TIM elegível que compartilhe o protocolo; nesse caso, somente o produto é contado.
5. Duplicidades e ambiguidades são preservadas para revisão; não são resolvidas por escolha arbitrária.
6. Green no Thalles e fidelização no CBCF são evidências separadas.
7. CBCF só recebe vendas elegíveis e vinculadas; contrato precisa ser exato ou inferido por regra única conservadora.
8. A fidelização é avaliada pela vigência na data da venda, usando as abas correntes e terminadas.
9. Falha de leitura ou período inconclusivo é pendência; contrato/fidelização ausente em venda elegível é erro de fidelidade.
10. Aparelho é contado como produto. Exige CBCF quando o protocolo tem ativação, migração ou troca de plano comum; vendido na base, exige só o contrato no Thalles (desde 1.1.4). Acessório TIM é contado como produto e mantém sua validação própria; alterações de plano dependente são excluídas.
11. Relatórios permitem filtros e anotações em cópia Excel, sem alterar fontes nem histórico.
12. A sincronização central é opcional e separada da sessão CBCF local.
