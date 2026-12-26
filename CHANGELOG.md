# Histórico de versões

## 1.11.1 — 26/12/2026

- **Atualizações vêm de um repositório só do instalador** (`auditoria-vendas-Telecel`), para o código poder ficar privado sem parar a atualização automática. Nada muda na auditoria.

## 1.11.0 — 26/12/2026

- **E-mail das lojas:** ao terminar a auditoria, cada loja recebe pelo Outlook do Windows um e-mail só com as vendas com erro dela: resumo por motivo, cada venda com o erro e o que fazer, e a planilha Excel anexa (com CPF, IMEI, pedido e ID do pacote). Pendente não vai; fraude (black) vai.
- **Não repete:** só sai e-mail quando a loja tem erro novo ou com motivo diferente; os novos vão em amarelo. Venda corrigida sai da lista.
- **Fica em Ranking e cobrança:** lista de e-mails (lida de um Excel ou digitada), opção "Enviar sozinho" ligada uma vez no computador da auditoria, "Enviar agora", "Enviar teste para mim" e "Ver planilha" de cada loja. Os endereços ficam só no computador, nunca no código.
- **Proteções:** auditoria interrompida, pausada ou antiga não envia. Loja sem e-mail, ou sem nenhuma venda no Datasys importado, não recebe e aparece no aviso. Precisa do Outlook clássico conectado; o app não pede nem guarda senha.
- **Venda sem pacote no Thalles agora é "Documentação não enviada"** (decisão do responsável, 26/12/2026), na tela, nos relatórios e no e-mail. Continua sendo erro.

## 1.10.2 — 25/12/2026

- **Regional das lojas já vem pronta:** as 21 lojas entram com a regional certa em todos os computadores, sem preencher nada. O quadro fica fechado em Fontes de dados; "Ver ou editar" permite mudar, e "Voltar ao padrão" desfaz. Só a mudança feita fica guardada no computador. Loja nova aparece no aviso "Sem regional".

## 1.10.1 — 24/12/2026

- **Pacote black é fraude** (informado pelo responsável, 24/12/2026): a venda mostra "Fraude no Thalles", com a orientação de conferir com a loja e a gestão, e tem coluna própria (FRAUDE) no documento do financeiro. Mesmas regras `2026.12.24-r29`.

## 1.10.0 — 24/12/2026

Documento do financeiro em Excel, red como anomalia definitiva e menos pendentes no CBCF. Mesmas regras `2026.12.24-r29`.

- **Documento do financeiro:** novo botão que gera o Excel no desenho do documento que a auditoria manual enviava: um resumo por regional (status da documentação, reembolso das vendas com problema de documentação e perda por erro operacional), percentual pendente por loja e consultor e a base de vendas. Os totais são fórmulas: ao corrigir a base, o resumo muda junto. O CPF do cliente não sai no documento.
- Pacotes sem baixa no Datasys saem em uma aba separada.
- **Regional das lojas:** em Fontes de dados, digitada ou lida de um documento pronto. Fica só no computador.
- **Red é anomalia definitiva** (decisão do responsável, 24/12/2026): a venda com pacote red mostra "Anomalia definitiva no Thalles", mesmo com registro de documentação não enviada.
- **CBCF, menos pendentes:** linha com contrato antigo encerrado e um ativo usa o ativo; na portabilidade o contrato também é achado pelo número portado; cliente com vários contratos de Fibra, todos lidos e nenhum fidelizado na venda, tem decisão (erro, ou prazo aberto).
- Venda sem contrato associado mostra quantos contratos o cadastro tem e se algum traz o telefone da venda.

## 1.9.0 — 24/12/2026

Plano conferido no CBCF para todos os planos (decisão do responsável, 24/12/2026) e tela mais fluida. Regras `2026.12.24-r29`; auditorias antigas abrem só para consulta.

- **Plano do produto:** aparelho ou acessório de qualquer plano móvel precisa ser do plano que a linha tinha no dia da venda, pelo nome completo: Família Premium lançado em linha Família Vip é erro "Plano lançado errado". Só o número da versão não conta.
- Vale o plano lançado no Datasys; se lá não houver plano, vale o do Thalles. Nome genérico ("TIM CONTROLE") ou cortado pelo relatório não vira erro dentro da mesma família.
- Linha de outro plano Dependente/Express/Fit é plano errado, sem cobrar a fidelização do produto.
- Mudança de plano depois da compra não é erro. Venda feita junto com troca de plano espera o prazo de 15 dias antes de virar erro.
- **Placa de vídeo ligada:** a tela acompanha a taxa do monitor (60, 120, 144 Hz). Antes o app abria com ela desligada. Se o app não confirmar duas aberturas seguidas, volta sozinho ao modo estável; o atalho "Telecel Both (Modo estável)" faz isso na mão.
- Lista de vendas mais leve: a tela é recalculada uma vez por tecla, não várias, e só as vendas visíveis são desenhadas.

## 1.8.0 — 24/12/2026

Plano verdadeiro da linha conferido no CBCF (decisão do responsável, 24/12/2026). Regras `2026.12.24-r28`; auditorias antigas abrem só para consulta.

- O robô lê o campo "Plano Tarifário" do contrato.
- Aparelho ou acessório lançado em linha **Dependente, Express ou Controle Fit** só é aprovado depois que o CBCF confirma esse plano. Continua sem exigir fidelização.
- Se no CBCF a linha já era de outro plano no dia da venda, é erro "Plano lançado errado", mesmo com o produto fidelizado.
- Cliente que mudou de plano depois da compra: o app procura o plano do dia da venda nas fidelizações Terminadas. Achou o plano lançado, aprova; mudou depois e o plano da venda não aparece, fica pendente.
- Plano que não aparece no CBCF ou falha na consulta: pendente, nunca erro.

## 1.7.5 — 24/12/2026

Produto em linha Dependente ou Express (decisão do responsável, 24/12/2026). Regras `2026.12.24-r27`; auditorias antigas abrem só para consulta.

- **Acessório segue a regra do aparelho:** em linha Dependente, Express/Controle Fit ou pré-pago, exige a venda no Datasys e o contrato no Thalles, sem CBCF. A data da fidelização, se existir, aparece como informação.
- Produto vendido junto com esses planos conta uma vez, pelo produto.
- Pacote de aparelho em linha Express ou Fit com a operação "fid_base", sem baixa no Datasys, é "Não lançada no Datasys". Antes ficava fora da auditoria.

## 1.7.4 — 24/12/2026

Produto sem fidelidade é erro (decisão do responsável, 24/12/2026). Regras `2026.12.24-r26`; auditorias antigas abrem só para consulta.

- **Aparelho e acessório precisam da própria fidelização no CBCF**, vendidos sozinhos, com plano ou pela Fibra. Sem ela, a venda é erro: "Produto sem fidelidade". Antes, o aparelho vendido para quem já era cliente era aprovado só com o pacote do Thalles.
- A fidelização do plano ou da Fibra não comprova o produto. Enquanto o prazo de 15 dias está aberto, a venda sem nenhuma fidelização fica pendente e é consultada de novo.
- **Venda "Ultra Fibra" de aparelho ou acessório** é procurada pelo CPF, no contrato da Fibra. Antes ficava presa por não ter telefone.
- Sem mudança: aparelho em linha Dependente, Express/Controle Fit ou pré-pago continua aprovado pelo pacote do Thalles; a data da fidelização, se existir, aparece como informação.

## 1.7.3 — 24/12/2026

Duas decisões do responsável (24/12/2026). Auditorias da 1.7.1 e da 1.7.2 continuam abertas para uso.

- **Fibra que não aparece no CBCF pelo CPF/CNPJ é erro**, mesmo dentro dos 15 dias da venda e com ou sem telefone: "Fibra não localizada no CBCF". Vale também para o cliente que só tem linha móvel. Falha de leitura ou dúvida entre duas Fibras continua pendente.
- **Linha desativada** fica pendente com o problema explícito: "PROBLEMA: linha desativada no CBCF", com a fidelização que o contrato teve.

## 1.7.2 — 24/12/2026

Data da fidelização do aparelho. As regras não mudaram: auditorias da 1.7.1 continuam abertas para uso.

- **Data e motivo da fidelização do aparelho ou acessório**, lidos do CBCF: no detalhe da venda, no Excel completo e na aba Reembolsos (por IMEI). A data do plano continua na coluna própria.
- Aparelho vendido na base, que não depende do CBCF para ser aprovado, passa a ser consultado por último, só para trazer a data. O resultado da venda não muda.
- **Relatório do Thalles salvo pelo Excel com tudo na coluna A** (dava "aba de dados compatível" ao conferir vendas): o app separa as colunas e remonta as linhas que o Excel quebrou. O que o Excel já tinha apagado não volta: essas vendas continuam avisando "Pacote cortado".
- Arquivo não reconhecido: a mensagem diz o que fazer.
- Sem data no prazo, o app explica: fora do prazo desta venda, não encontrada no contrato, linha não localizada ou aguardando consulta.

## 1.7.1 — 24/12/2026

Correção do robô do CBCF. Regras `2026.12.24-r25`; auditorias antigas abrem só para consulta.

- **"Linha não localizada" em cliente que está no CBCF.** Quando o cliente tem mais de um cadastro, a busca mostra uma lista de clientes. O robô não reconhecia essa tela e concluía que o cliente não existia. Agora abre cada cadastro e procura o contrato da venda, na busca pela linha e na busca pelo CPF/CNPJ.
- Cliente com cadastro, mas sem a linha da venda: fica para conferir, em vez de erro.
- Fibra: a fidelização pode nascer na instalação, antes da baixa no Datasys. Vale desde a data do pacote (até 15 dias antes da venda).
- Cliente com mais de uma Fibra: vale o único contrato com a fidelização da venda no prazo. Se houver dúvida, fica pendente.
- Fibra é procurada no CBCF só pelo CPF/CNPJ, mesmo quando a venda tem telefone. A busca pela linha foi retirada: ela não encontra a Fibra.
- Linha desativada no CBCF: aparece como "Linha desativada ou cancelada no CBCF", com a fidelização que o contrato teve. Fica para conferir; não aprova sozinha.
- Aba de fidelizações vazia (só com o cabeçalho da tabela): entendida como "sem fidelização", e não como falha de leitura.
- Portabilidade: a linha é procurada também pelo número portado nos cadastros do CPF.

## 1.7.0 — 24/12/2026

- **ADM/Price e Price Back por IMEI.** Terceiro arquivo, opcional, na importação: a tabela de preços semanal da TIM. O app calcula os valores de cada aparelho e acessório com os dados do Datasys e mostra na venda, em três colunas do Excel e na aba nova "Reembolsos".
- A tabela fica guardada no computador. Basta importar a nova a cada semana: cada venda usa a tabela que valia no dia dela.
- O mesmo cartão aceita a planilha de reembolsos já calculada. Os valores dela valem no lugar do cálculo. Nome, CPF e endereço dos clientes dessa planilha não são lidos.
- Os valores são informativos: não mudam a situação de nenhuma venda. Dá para importar depois da conferência, sem refazer a consulta do CBCF.
- **Histórico.** Auditoria terminada aparece como "concluída", com o número de pendentes. Antes, uma venda no prazo dos 15 dias bastava para a auditoria inteira aparecer como "interrompida". Quando falta consultar o CBCF, a lista diz quantas consultas faltam. Vale também para as auditorias já salvas.
- O Excel mostra em português o vínculo por número de linha diferente.
- Regras de auditoria sem mudança (`2026.12.24-r24`).

## 1.6.0 — 24/12/2026

Menos pendentes e erros falsos, cada venda com a explicação. Regras `2026.12.24-r24`; auditorias antigas abrem só para leitura.

- **Arquivo do Thalles salvo no Excel.** O Excel corta parte dos pacotes (sem plano, data e status). O app avisa ao importar quantos vieram cortados e mostra essas vendas como "Pacote cortado no arquivo do Thalles", não mais como sem pacote ou reprovadas. A solução é baixar o arquivo de novo e importar sem abrir no Excel.
- **Portabilidade.** O app passou a ler a coluna "Portado" do Datasys. O pacote e a consulta do CBCF usam também o número portado.
- **Titular e dependentes vendidos juntos.** Cada linha fica com o seu pacote, mesmo com um protocolo só. Dependente lançado cuja linha está no pacote do titular é aprovado. Dependente sem baixa no Datasys, vendido separado, continua erro.
- **Número de linha diferente entre os sistemas.** O pacote aprovado do mesmo cliente e plano é ligado à venda, com o aviso para conferir o número na baixa.
- **Loja pelo vendedor.** Venda que só tinha o código da loja no Thalles mostra a loja de quem vendeu. Antes, parte delas ficava fora da auditoria.
- **Vendedor.** A matrícula não aparece mais no lugar do nome. Sem certeza, aparecem os nomes possíveis com "(conferir)".
- **Fibra.** "LIVE TIM" aparece como TIM FIBRA na tela e no Excel. Contrato diferente entre as fontes não deixa mais a Fibra pendente.
- Pacote de plano aprovado não é mais descartado por causa de uma troca de chip no mesmo dia.

## 1.5.1 — 23/12/2026

- **Troca entre tema claro e escuro mais bonita e sem travar.** O tema novo se abre em círculo a partir do botão. Antes o app mudava a cor de cada item da tela, um por um, e travava com a lista cheia.
- Com as animações desligadas no Windows, a troca é direta.
- O resultado escrito ao lado do Both ("Conferência concluída — N pendências") não some mais segundos depois do fim.
- Regras de auditoria sem mudança (`2026.12.22-r23`).

## 1.5.0 — 23/12/2026

- **Ranking por loja e por vendedor.** Tela nova com vendas, erros, porcentagem, erro mais comum e a porcentagem de erro por semana. Mostra a auditoria aberta ou um mês inteiro, somando as auditorias salvas (cada venda conta uma vez, pela auditoria mais nova). Na ordem por porcentagem, quem tem menos de 10 vendas vai para o fim.
- **Cobrança pronta.** Um botão monta o texto dos erros da loja ou do vendedor para colar no WhatsApp, com data, primeiro nome do cliente, final do telefone, pedido ou pacote, motivo e o que fazer. Não leva CPF, telefone completo, contrato, IMEI nem nome completo do cliente. Dá para conferir e mudar o texto antes de copiar e, no mesmo clique, marcar as vendas como Cobrado. O que já foi marcado como corrigido fica de fora.
- **PDF de uma página para a gerência**, só com totais, lojas e vendedores, sem dados de clientes.
- Vendedor provável (pela matrícula do Thalles) aparece sempre identificado como tal no ranking, na cobrança e no PDF.
- O filtro de vendedor também aceita a matrícula do Thalles, quando não há nome.
- Corrigida a porcentagem que, em alguns casos exatos, aparecia 1 ponto menor (29 de 100 mostrava 28%).
- Regras de auditoria sem mudança (`2026.12.22-r23`).

## 1.4.0 — 23/12/2026

- **Controle de correção.** Cada venda com erro ou pendente pode ser marcada como A corrigir, Cobrado ou Corrigido, com responsável e observação. Dá para marcar a lista filtrada de uma vez. A marcação acompanha a venda nas próximas auditorias; se ela foi marcada como corrigida e o erro continua, o app avisa. Fica salva neste computador e, com login central, segue junto com a auditoria.
- **Comparação com a auditoria anterior.** O app reconhece a mesma venda pelo pacote, pedido ou protocolo e mostra o que foi corrigido, o que continua com erro (e desde quando), o que voltou a ter erro e o que é novo. Vale também para as auditorias já salvas.
- **Aprovação do CBCF reaproveitada.** Venda já aprovada no CBCF em auditoria anterior, com os mesmos dados e a evidência gravada, não é consultada de novo. Erros e pendências continuam sendo consultados.
- **Agenda dos 15 dias.** Lista as vendas que ainda esperam a fidelização, com a data limite, das que já venceram às que estão no prazo, inclusive as de auditorias anteriores.
- Filtros novos por correção e por mudança. O Excel ganhou as colunas "Comparação com a auditoria anterior", "Situação da correção" e "Responsável pela correção", e a observação anotada no app já sai preenchida.
- Quando chega um resultado do CBCF, o painel da venda aberta não volta mais para o topo.
- Regras de auditoria sem mudança (`2026.12.22-r23`).

## 1.3.0 — 23/12/2026

- **Vendedor provável nas vendas "Não lançada no Datasys".** O Thalles informa a matrícula de quem criou o pacote. Quando pelo menos 3 vendas da mesma auditoria ligam a matrícula a um vendedor em 90% dos casos, o app mostra o nome com "(provável)"; senão, mostra só a matrícula. O Excel ganhou a coluna "Vendedor provável (matrícula no Thalles)". É uma sugestão: não muda o vendedor nem o resultado da venda.
- **Motivos clicáveis.** Clicar em um motivo de erro ou de pendência, em um cartão do topo ou na legenda do gráfico abre as vendas correspondentes. A tela Divergências mostra também os motivos dos pendentes.
- **Filtros junto da lista de vendas**, com período de verdade (no lugar do "Últimos 7 dias", que não fazia nada). Os filtros ligados aparecem acima da lista e os números das categorias os acompanham.
- **Arrastar os dois relatórios para a janela:** o app reconhece qual é o Datasys e qual é o Thalles.
- **Atalhos:** setas passam as vendas, Ctrl + F pesquisa, 1 a 4 mudam a categoria, Ctrl + E exporta e F1 mostra a lista. Clicar em GSM, CPF, contrato, pacote, pedido, protocolo ou IMEI copia o número.
- **Resultado primeiro:** depois de conferir, a importação encolhe e a lista de vendas aparece. Letras maiores, menos números repetidos, percentuais iguais em toda a tela e datas no formato brasileiro.
- Corrigido o aviso "Auditoria em andamento" que continuava na tela depois do fim, e a contagem de vendas sem decisão do CBCF no resumo da consulta.
- Regras de auditoria sem mudança (`2026.12.22-r23`).

## 1.2.15 — 23/12/2026

- **O app só abre depois de atualizar** (ou se você fechar a tela de atualização, ou se o download falhar). Em alguns computadores ele abria junto com a tela, que ficava parada em 0%: o Edge entregava a tela a outro processo dele e o app achava que ela tinha sido fechada.
- Internet lenta não abre mais o app sozinha no meio do download: para não esperar, basta fechar a tela.
- A tela de atualização que sobrou de uma abertura anterior é fechada.
- A moldura preta em volta do logo não aparece mais nem ao voltar para o app depois de usar outra janela.
- Os cartões do topo não ficam mais espremidos com o zoom do app ou em telas médias.
- Regras de auditoria sem mudança (`2026.12.22-r23`).

## 1.2.14 — 23/12/2026

- **O Both da tela da auditoria agora é o desenho oficial**, maior e animado: dorme quando não há trabalho, gira os anéis durante a auditoria, acorda e chama quando precisa do login, mostra o problema quando algo para e comemora quando termina.
- **Aviso no Windows quando a auditoria termina** e o app não está na frente: o ícone pisca na barra de tarefas e aparece uma notificação, sem som. Clicar nela abre o app. O mesmo aviso aparece se a consulta ao CBCF parar e precisar de alguém.
- O aviso mostra só totais, nunca dados de clientes.
- O logo não aparece mais com uma moldura preta ao abrir o app.
- Corrigido um risco de o app travar com a janela presa por cima das outras logo depois de abrir.
- Regras de auditoria sem mudança (`2026.12.22-r23`).

## 1.2.13 — 23/12/2026

- **Tela "Verificando atualizações" em toda abertura.** Se houver versão nova, a mesma tela mostra o download e a instalação; se não houver, mostra "Tudo atualizado" e fica até a janela do app aparecer.
- Sem internet, a tela avisa que não deu para verificar e o app abre normalmente.
- Clicar no ícone de novo enquanto o app está abrindo não abre uma segunda cópia nem mostra erro.
- Regras de auditoria sem mudança (`2026.12.22-r23`).

## 1.2.12 — 23/12/2026

- **O app se atualiza assim que abre.** Antes, baixava em segundo plano e só instalava na abertura seguinte. Agora a tela "Atualizando o app" mostra o progresso do download, instala e abre o app.
  - Com pressa, basta fechar a tela: o app abre na versão atual e o download continua em segundo plano, de onde parou. O mesmo acontece se a internet estiver lenta (mais de 6 minutos de espera).
  - Sem internet ou sem versão nova, o app abre direto.
- **Versão nova com o app aberto:** ele procura a cada 30 minutos (antes, 6 horas) e mostra um aviso com o botão "Atualizar agora". O botão fica bloqueado durante a consulta ao CBCF.
- A versão instalada aparece no rodapé.
- Removido o atalho de teclado "Pular para o conteúdo", que aparecia em cima do logo.
- A busca não usa mais a consulta limitada do GitHub (60 por hora para toda a internet da loja), a não ser quando há versão nova.
- Regras de auditoria sem mudança (`2026.12.22-r23`).

## 1.2.11 — 22/12/2026

- **Auditoria muito mais rápida.** A regra de pacotes da 1.2.9 comparava cada pacote sem venda com todas as vendas e relia as datas a cada comparação. Um relatório real de cerca de 2.100 vendas levava 48 segundos; agora leva menos de 3 (na 1.2.8, eram 4).
- Resultado idêntico ao da 1.2.10, venda por venda. Regras sem mudança (`2026.12.22-r23`).
- Novo teste de volume com muitas colunas e pacotes sem venda, o caso que o teste anterior não cobria.

## 1.2.10 — 22/12/2026

- Depois de se atualizar, o app abre na frente das outras janelas. Antes podia ficar atrás, só com o ícone piscando na barra de tarefas.
- Regras de auditoria sem mudança (`2026.12.22-r23`).

## 1.2.9 — 22/12/2026

Regras `2026.12.22-r23`.

### O app se atualiza sozinho

- Com o app aberto e internet, a versão nova é baixada em segundo plano das Releases do GitHub, sem servidor próprio. O download continua de onde parou e só é usado se o SHA-256 conferir.
- Na abertura seguinte aparece a tela "Atualizando o app", com o Both animado. O app abre sozinho no fim. Histórico e perfil do CBCF são mantidos.
- Sem internet, com o disco cheio ou se a instalação falhar duas vezes, o app abre normalmente na versão atual.
- Nenhum dado de auditoria é enviado. `TelecelBoth.exe --no-update` desliga a atualização.
- **Esta versão ainda precisa ser instalada à mão.** O instalador entra por cima da anterior, sem desinstalar.

### Janela em branco ao abrir o app

- O instalador trazia o WebView2 de 32 bits. Em computadores com uma versão mais antiga do WebView2, ele substituía o de 64 bits, e o app abria com a janela em branco. Agora instala o que corresponde ao Windows e conserta quem ficou com o de 32 bits: basta instalar a 1.2.9.
- Falhas do WebView2 ficam registradas em `launcher.log`.
- O instalador ficou menor, mas precisa de internet para instalar o WebView2 em um computador que não o tenha.

### Pacote certo e pacote errado na mesma venda

- **Decisão do responsável (22/12/2026):** vale o pacote liberado que bate com a venda do Datasys, com o errado antes ou depois. A venda conta uma vez, com o ID do pacote certo.
  - Pacote reprovado depois do liberado não derruba a venda. Cancelamento posterior continua aguardando a regra da gerência.
  - Pacote com plano errado (reprovado ou liberado) não reprova a venda nem vira "Não lançada no Datasys".
  - Venda refeita porque o plano não subiu na TIM: o segundo pacote da mesma linha e operação vai para os ignorados, com o motivo.
  - Outra linha, outra operação (linha nova × troca de plano), outro aparelho ou mais de 15 dias continua sendo outra venda.
- **Baixa com plano diferente:** se a linha tem uma única baixa e um único pacote liberado, da mesma operação e com até 3 dias de diferença, é uma venda só. Conta o pacote liberado, o CBCF decide e o motivo pede para conferir a baixa.

## 1.2.8 — 22/12/2026

Regras `2026.12.22-r22`.

### Os 15 dias contam da data do pacote quando ele vem antes do Datasys

- **Decisão do responsável (22/12/2026):** quando o pacote liberado no Thalles é de poucos dias antes do lançamento no Datasys, os 15 dias da fidelização contam da data do pacote. O app aceita de 1 a 3 dias, o mesmo limite do vínculo por linha, operação e plano. Antes, a fidelização criada no dia do pacote ficava "antes da venda" e reprovava uma venda certa.
  - A janela continua com 15 dias: o dia 1 é a data do pacote.
  - Pacote do mesmo dia, posterior à venda ou de mais de 3 dias antes: nada muda, conta da data da venda.
  - O relatório mostra "contada da data do pacote" na evidência do CBCF.

### Menos "Não lançada no Datasys" falsa

- **Pacote reprovado que foi reenviado:** se a venda da mesma linha, tipo e plano já está aprovada por outro pacote, igual ou posterior, o pacote reprovado sai da auditoria e aparece nos ignorados. Antes, virava um erro separado.
- **Alteração de endereço (`alt_endereco`):** não é venda e sai da auditoria, como as outras alterações cadastrais.

## 1.2.7 — 22/12/2026

Regras `2026.12.22-r21`.

### "Super Desc Fidel" é a fidelização do plano

- **Decisão do responsável (22/12/2026):** no CBCF, a fidelização do plano pode aparecer com categoria "Benefício" e motivo "Super Desc Fidel". Ela comprova a venda de plano, em todos os planos móveis. Substitui, só para esse motivo, a decisão de 17/12/2026.
  - A janela continua a mesma: início em até 15 dias da venda.
  - Aparelho, acessório e Fibra continuam exigindo a fidelização própria deles.
  - Resultado gravado por versão anterior é reinterpretado quando a data de início está registrada.
- **Fibra lida no contrato do celular:** versões anteriores do agente podiam ler o contrato móvel do cliente e reprovar a Fibra. Agora esse resultado não é erro: fica pendente e é consultado de novo.

### Pacote reenviado: vale o que foi liberado e bate com a venda

- **Decisão do responsável (22/12/2026):** quando o pacote da venda não está liberado, o app procura outro pacote green que bata com a venda do Datasys. Vale para qualquer status (black, red, CPF não encontrado, cancelado, desativado, abandonado, sem status e outros). Antes, pacote reprovado nunca era substituído.
  - Bater é ter o mesmo cliente, linha, tipo e nome de plano. IMEI ou serial igual dispensa comparar o plano; IMEI ou serial diferente impede a troca.
  - A liberação pode ser em qualquer data depois da venda. Pacote criado mais de 14 dias antes não serve.
  - Green de outra linha ou de outro plano não substitui mais nenhum pacote. Antes, isso era aceito para pacote abandonado ou desativado.
  - Contrato diferente entre o green e o Datasys continua pendente para conferência.
- **Mesma venda lançada duas vezes:** se o green estava em outro lançamento da mesma linha e plano, mas a data da transação é a da venda reprovada, ele volta para ela. O outro lançamento fica como "Venda duplicada".

## 1.2.6 — 20/12/2026

Regras `2026.12.20-r19`.

### Plano diferente não reprova a venda

- **Decisão do responsável (20/12/2026):** na venda vinculada (mesmo protocolo ou vínculo alternativo), plano diferente entre Datasys e Thalles não é erro, nem com nome diferente (ex.: TIM Controle Plus × TIM Controle Premium) nem com número diferente (ex.: TIM Fibra 1GB × TIM Fibra 600M).
  - A diferença fica registrada no motivo, com o plano de cada fonte. O pacote, o contrato e o CBCF decidem a venda.
  - GSM, CPF/CNPJ, IMEI e serial do acessório diferentes continuam sendo erro.
  - No relatório real, as 2 vendas que davam "Plano diverge entre Datasys e Thalles" deixaram de ser erro e seguem para a consulta CBCF.

## 1.2.5 — 20/12/2026

Regras `2026.12.20-r18`.

### Só o nome do plano conta, a numeração não

- **Decisão do responsável (18/12/2026):** o número que vem depois do nome do plano não tem ligação com o plano. "TIM BLACK A 6.0" no Datasys e "TIM Black A 9 0" no Thalles são o mesmo plano. Vale para todos os planos (TIM Black, TIM Controle, Família, Premium, Smart, Redes Sociais e outros).
  - O nome do plano é comparado sem nenhum número solto: "TIM CONTROLE REDES SOCIAIS 8.0" = "TIM Controle Redes Sociais 9 0"; "TIM BLACK FAMÍLIA PREMIUM 2.0" = "TIM Black Família Premium 2".
  - Números que fazem parte da oferta continuam contando (600M, 1GB, 30GB). Nome diferente continua divergência: TIM Controle Plus × TIM Controle Premium; Fibra 1GB × Fibra 600M.
- **Pacote certo pelo nome do plano:** venda e pacote do mesmo cliente, da mesma linha (mesmo GSM), do mesmo tipo de operação e com o mesmo nome de plano, até 15 dias, são vinculados mesmo com protocolos diferentes. A venda é auditada normalmente (status do pacote, contrato e CBCF).
  - Antes esses pares ficavam como "pacote candidato" e, desde a 1.2.3, viravam "Sem pacote no Thalles".
  - Com vários pacotes desse cliente e plano, vale o aprovado (green), o de data mais próxima da venda e, no empate, o mais recente. Os outros ficam como pacotes substituídos (evidência, não contados).
  - Mesmo CPF com outra linha (GSM diferente, ex.: dependente) não é o pacote da venda: continua "Sem pacote no Thalles".
  - No relatório real (só contagens): 40 vendas que estavam com erro "Sem pacote no Thalles" ganharam o pacote certo. Dessas, 9 ficaram aprovadas, 29 seguem para a consulta CBCF e 2 têm erro real (pacote reprovado; contrato não gerado). Os erros caíram de 894 para 862.

## 1.2.4 — 18/12/2026

Regras `2026.12.18-r17`.

### Fibra / TIM Live: fidelização da Fibra marcada como erro

- **Correção:** venda de Fibra fidelizada, com contrato liberado e venda baixada no Datasys aparecia como "Erro de fidelidade — só benefício/motivo incompatível em até 15 dias".
  - No CBCF, a fidelização da Fibra aparece com categoria "Benefício" e motivo "Taxa Habilitação TIM Live". O sistema não reconhecia "TIM Live" como Fibra e tratava a linha como benefício avulso.
  - Agora "TIM Live" é reconhecido como motivo de Fibra, no agente CBCF (Both) e no app. Essa fidelização, iniciada em até 15 dias, aprova a venda de Fibra.
  - Na venda móvel (plano, aparelho, acessório), o motivo da Fibra continua sem comprovar a venda. Outro benefício (ex.: "Super Desc Fidel") continua incompatível.
  - Resultado já recebido do agente como "motivo incompatível" com essa fidelização no prazo é reinterpretado como aprovado ao ser aplicado. Auditorias antigas reabertas mantêm o resultado gravado: reprocesse a auditoria para aplicar a correção.

### Zoom do app

- **Ctrl + roda do mouse** aumenta ou diminui o zoom do app (de 50% a 200%, 10% por passo). **Ctrl + "+"** e **Ctrl + "-"** fazem o mesmo, e **Ctrl + 0** volta a 100%.
  - Funciona também no aplicativo desktop. Um aviso mostra o nível atual, e o nível fica salvo no computador.

## 1.2.3 — 17/12/2026

Regras `2026.12.17-r16`. Decisões do responsável sobre o pacote green e sobre venda sem pacote ou pacote sem venda, e correção do pacote certo quando o cliente tem várias vendas no mesmo dia.

### Pacote green e pacote certo

- **Pacote green comprova a liberação (decisão de 17/12/2026, G1):** o pacote aprovado (green) da venda indica que ela está liberada no Thalles.
  - A opção "Pacote aprovado (green) comprova o envio da documentação" passa a vir marcada. Quem desmarcar volta à regra estrita, e a mudança fica registrada na auditoria.
  - Registro explícito de "documentação não enviada", ou registros contraditórios no histórico, continuam pendentes.
  - Auditorias antigas reabertas mantêm o resultado gravado.
- **Pacote certo quando o cliente tem várias vendas no mesmo dia:** o vínculo alternativo (sem protocolo comum) só junta venda e pacote do mesmo grupo: produto (aparelho/acessório), plano ou Fibra.
  - Antes, a venda de aparelho ou acessório podia "pegar" o pacote da migração do mesmo cliente (mesmo GSM, CPF, plano e data). A venda de plano ficava sem pacote, e a de aparelho era julgada pelo pacote errado.
  - Na venda de aparelho ou acessório, o plano da linha não impede o vínculo com o pacote do produto (`fid_base`).

### Venda sem pacote ou pacote sem venda é erro

- **Decisão de 17/12/2026:** "quando a venda não gera contrato no Thalles ou não tem a venda no Datasys, é erro".
  - Venda do Datasys sem pacote que confira no Thalles: erro **Sem pacote no Thalles**. Vale também quando há pacote candidato do cliente que não confere (protocolo, plano ou data), quando o único pacote do cliente já comprova outra venda e para o produto da base (aparelho ou acessório). O pacote candidato aparece no motivo.
  - Pacote do Thalles sem venda que confira no Datasys: erro **Não lançada no Datasys**.
  - Venda vinculada a pacote green que não traz número de contrato, com o contrato do Datasys ausente em todo o relatório Thalles: erro **Contrato não gerado no Thalles**. Se o pacote traz outro número de contrato, a venda fica pendente para conferência.
  - Continuam pendentes: o dependente cujo pacote do cliente é o da linha titular, a Fibra (o CBCF decide), a venda fora do período do Thalles importado, a operação não classificada, o aparelho da aba Diversos sem indicação de pré-pago e o pacote só não aprovado, cancelado ou com falha técnica.
  - No relatório real, as pendências caíram de 587 para 485 (102 viraram erro; nenhuma venda liberada mudou). A concordância com o relatório conferido subiu de 651 para 705 de 910 vendas.

## 1.2.2 — 17/12/2026

Regras `2026.12.17-r14`. São decisões do responsável sobre o terceiro relatório real, medidas só com contagens agregadas.

### Menos pendências e erros falsos

- **Fibra / TIM Live (decisão de 17/12/2026):** as vendas de Fibra conferidas estavam corretas, mas contavam como pendentes.
  - O pacote de Fibra do Thalles (`ativ_fibra_pf`) não traz o número do contrato da Fibra. A venda vinculada a esse pacote não fica mais pendente por "Contrato do Datasys não consta no Thalles".
  - A Fibra sem pacote próprio vinculado também é decidida pelo CBCF (consulta pelo CPF), como a Fibra sem nenhum pacote. Vale para o pacote candidato do mesmo CPF, o pacote do CPF já usado por outra venda ou mais de um pacote candidato.
  - Pacotes de Fibra sem venda do mesmo CPF, até 15 dias, viram evidência dessa venda e não são contados separadamente.
  - No relatório real, as vendas "ATIVAÇÃO LIVE TIM" que iam à consulta CBCF passaram de 28 para 132 de 135.
- **Migração × troca de plano (decisão de 17/12/2026):** migração é só do pré-pago para um plano; de um plano para outro é troca de plano/upgrade.
  - Quando o Datasys informa o "Plano Antigo", ele decide a operação, mesmo que a modalidade ou o contrato digam o contrário. Exemplo: "UPGRADE PÓS-PÓS" saindo de "TIM PRÉ" é migração.
  - Troca de plano no Datasys com pacote de migração no Thalles é a mesma operação, e o motivo registra que no Thalles consta migração.
  - O pacote de migração sem venda, da linha que tem troca de plano/upgrade no Datasys, deixa de ser "Não lançada no Datasys". Antes isso valia só para o plano Família; agora vale para qualquer plano.
- **Venda feita com troca de chip (decisão de 17/12/2026):** ativação, migração, troca de plano, aparelho ou acessório feitos junto com a troca de chip estavam corretos, mas ficavam como erro, pendentes ou fora da auditoria.
  - Às vezes a venda está num sistema e o outro registrou só a troca de chip da mesma linha (mesmo protocolo, ou mesmo GSM até 3 dias). Nesse caso a troca de chip vale como evidência da venda.
  - O pacote `trc_chip` do Thalles comprova a venda do Datasys. O lançamento "TROCA DE CHIP" do Datasys conta como o lançamento do pacote de plano, aparelho ou acessório do Thalles.
  - A operação, o produto e a exigência de CBCF vêm da venda. Os campos (plano, IMEI) não são comparados com o registro da troca de chip.
  - Só vale quando a venda não tem nenhum outro correspondente (mesmo protocolo, ou mesmo GSM/CPF até 15 dias). A troca de chip sozinha continua fora da auditoria.
  - No relatório real: 23 vendas. 3 eram vendas do Datasys sem pacote, e 20 eram pacotes de plano do Thalles que eram ignorados como troca de chip. Dessas, 17 vão ao CBCF.

## 1.2.1 — 17/12/2026

Regras `2026.12.17-r13`. Correções feitas a partir do terceiro relatório real conferido pelo responsável. O relatório tinha a observação dele em cada linha, e cada mudança foi medida contra essas observações, só com contagens agregadas e sem dados de cliente. As decisões tomadas pelo responsável nessa conferência estão marcadas como "decisão de 17/12/2026".

### Leitura do relatório "RelTotalAtivacoes" (Datasys)

- **Plano lido da coluna errada (principal causa de erros):** o "Plano Antigo" (o plano anterior da linha) era usado como plano da venda. Por isso as ativações ficavam sem plano e cerca de 310 migrações pré → pós eram ignoradas como pré-pago. Agora o plano vendido vem de "Plano Operadora", e o "Plano Antigo" nunca o substitui.
- **TIM Play e "Criação de Protocolo":** são serviço sem venda e passam para a aba Ignorados.
- **"Troca de acessório" / "Venda de acessório":** passam a ser acessório TIM, a menos que o estoque ou o tipo do produto diga o contrário.

### Menos pendências e erros falsos

- **Venda duplicada (decisão de 17/12/2026):** mesmo cliente, operação, plano e aparelho em até 15 dias, com protocolo diferente. Uma ocorrência segue a auditoria normal e as outras ficam como "Venda duplicada", sem apagar nenhuma linha. A ocorrência que fica é a de melhor evidência (pacote aprovado vinculado); no empate, o primeiro lançamento. O pacote do Thalles fica com o primeiro lançamento, em vez de deixar as duas vendas sem vínculo.
- **Pacote a mais sem venda no Datasys (decisão de 17/12/2026):** antes era "possível pacote repetido", pendente. Agora é "Não lançada no Datasys".
- **Pacote errado (ID do pacote):** uma venda vinculada só a um pacote abandonado ou não aprovado passa a usar o pacote aprovado do mesmo cliente e tipo, até 15 dias, que estava sem venda. O pacote antigo fica como evidência substituída. O ID do pacote no Excel mostra só o pacote que decide a venda. Um pacote não aprovado sem venda, com pacote aprovado do mesmo cliente até 15 dias, sai da auditoria como "substituído".
- **Fibra sem pacote no Thalles (decisão de 17/12/2026):** "ATIVAÇÃO LIVE TIM" sem nenhum pacote deixa de ser erro "Sem pacote no Thalles". Ela vai ao CBCF pelo CPF e é aprovada ou reprovada pela fidelização.
- **Pendente de vínculo:** um pacote livre de Fibra não deixa mais a venda móvel do mesmo CPF pendente, e vice-versa. Nome de plano genérico no Datasys ("TIM CONTROLE" × "TIM Controle Smart") e Fibra com a mesma velocidade não impedem o vínculo nem viram "Plano diverge".
- **Pacote do cliente já usado por outra venda:** para venda de plano (não dependente), vira "Sem pacote no Thalles". Dependente e Fibra continuam pendentes.
- **Upgrade para plano Família:** quando o contrato (Thalles) registra migração e o Datasys registra troca de plano/upgrade da mesma linha, o pacote é tratado como parte da venda e não como "Não lançada no Datasys".

### CBCF

- **Benefício não é fidelização (decisão de 17/12/2026):** quando, dentro do prazo, só existe benefício ou desconto ("Benefício Super Desc Fidel", ou "Benefício Fidelização Aparelho" numa venda de acessório), o resultado vira erro "só benefício/motivo incompatível em até 15 dias". Se a janela ainda estava aberta na consulta, a venda é consultada de novo. Resultados gravados pela versão anterior do agente são reinterpretados com a mesma regra.
- **Linha não localizada no CBCF (decisão de 17/12/2026):** vale quando as buscas pelo GSM e pelo CPF terminam sem nenhum contrato nem cadastro, mas o CBCF não exibe a mensagem explícita de ausência. Antes ficava "resultado não reconhecido" (pendente); agora é um erro próprio. Cadastro encontrado no CPF continua pendente.

### Relatório Excel

- Nova coluna **"Pedido de venda (Datasys)"** (coluna "Pedido", ex.: SV-/PV-).
- Dados da fidelização em colunas próprias: **"Início da fidelização (CBCF)"** (data e dia da janela), **"Motivo da fidelização (CBCF)"**, **"Contrato CBCF"** e **"Janela de 15 dias (CBCF)"**.

### Interface

- Nova opção **"Pacote aprovado (green) comprova o envio da documentação"** (regra 4, decisão G1 da gerência). O padrão continua desmarcado (política estrita). Cada mudança fica registrada na auditoria.

## 1.2.0 — 17/12/2026

Preparada localmente, **sem tag nem release**: a publicação fica bloqueada enquanto o histórico público do repositório tiver dados pessoais reais (ver `docs/SEGURANCA_DADOS_PESSOAIS.md`). Regras `2026.12.16-r12`. Matriz completa em `PRINCIPIOS/REGRAS_AUDITORIA_GERENCIA.md`; o que ainda depende da gerência está em `docs/DECISOES_GERENCIA_PENDENTES.md`.

### Motor de auditoria

- **Documentação do Thalles (regra 4):** o pacote aprovado só libera a venda quando o envio da documentação está registrado no histórico do pacote ("Documento liberado"). Sem esse registro, a venda fica pendente e não vira erro. A política "estrita" é a padrão. A alternativa "pacote green comprova" existe no motor e aguarda a decisão G1.
- **Seis situações do Thalles:** pacote inexistente, não aprovado, aprovado com documentação enviada, aprovado com documentação não enviada, sem informação conclusiva e contrato vazio. Contrato vazio sozinho não é erro.
- **Cancelamento e reativação** (Thalles e CBCF) ficam pendentes até a regra da gerência. Falha técnica não é tratada como reprovação comercial.
- **Pacote reenviado:** vale o mais recente. Sem data e hora para decidir, fica pendente.
- **Repetições na janela de 15 dias:** todas são sinalizadas e a mais recente é indicada. Nada é excluído automaticamente.
- **Aparelho + acessório no mesmo pedido:** cada item é vinculado ao seu pacote e o conjunto conta uma vez.
- **Aba Diversos:** a exceção vale só para aparelho pré-pago comprovado. O pós-pago segue a regra normal.
- **Fibra:** é consultada no CBCF pelo CPF/CNPJ, sem depender do GSM. Contrato móvel nunca comprova Fibra. Nos dados reais, as 21 vendas presas em "Aguardando consulta CBCF" passam a ser consultadas.

### Agente CBCF

- **Fibra sem GSM:** vai em lote próprio, pesquisada só pelo CPF/CNPJ. Não encontrar contrato vira pendência apenas depois da busca completa.
- **Contrato cancelado ou fidelização só com registros cancelados:** vira pendência de decisão comercial, nunca erro nem aprovação.
- **Sessão expirada no meio do lote:** o agente faz uma nova tentativa depois do login. Se o login não for confirmado, o lote para e a tela pede novo login, sem perder as consultas.
- **Progresso:** nunca mostra 100% antes de terminarem todas as consultas possíveis.

### Interface

- **Avatar do Both:** rosto laranja circular com olhos e quatro estados (aguardando, trabalhando, problema e concluído), com texto acessível. Corrigido o painel que voltava a mostrar "CBCF NÃO CONECTADO" a cada atualização.
- **Painel com seis indicadores:** total, aprovadas, com erro, pendentes, ignoradas e conclusão real. O percentual nunca arredonda para 100% e não mostra valores pequenos como 0%.
- **Histórico:** auditoria aberta do histórico aparece identificada na tela e no seletor, nunca como a atual.
- **Filtros:** novo filtro por cliente (nome ou parte do CPF/CNPJ), além de loja, vendedor, operação e situação.
- **Relatório:** método do vínculo em linguagem do operador, coluna "Documentação no Thalles (regra 4)" e a política de documentação na aba Resumo.
- **Telas estreitas (320 a 420 px):** o botão "Entrar no Both" não fica mais espremido no cabeçalho.

### Instalador

- **Idioma:** assistente em português do Brasil. O script passou a ser salvo em UTF-8 com BOM, para os acentos aparecerem corretamente.
- **Atualização:** a nova versão é instalada na mesma pasta da anterior e mantém o histórico. Esse já era o comportamento padrão do Inno Setup; agora `UsePreviousAppDir=yes` está explícito no script.
- **Desinstalação:** fecha o aplicativo e pergunta se também apaga os dados locais (histórico com dados de clientes, perfil do navegador do CBCF e registro). O padrão é manter os dados. Na desinstalação silenciosa, nada é apagado.

### Segurança

- **Verificador de dados pessoais:** `scripts/check_sensitive_data.py` roda no CI (`tests/test_sensitive_data.py`). Ele falha se encontrar planilha versionada, CPF/CNPJ com dígito verificador válido, celular fora da faixa fictícia ou IMEI/ICCID não sintético. A saída é sempre mascarada.
- **Inventário e plano de saneamento:** registrados em `docs/SEGURANCA_DADOS_PESSOAIS.md`, sem valores reais.

### Testes

- **`tests/test_regras_gerencia.js`:** 46 cenários.
- **`tests/test_regras_gerencia_cbcf.py`:** 20 testes.
- **`tests/test_cbcf_agent_flow.py`:** 12 casos, com CBCF simulado.
- **Smoke test da interface:** cobre indicadores, estado do Both, histórico, filtro por cliente e exportação só de erros.
- Todos os testes usam dados fictícios. Nenhum teste consulta o CBCF real: a homologação com o CBCF segue `docs/HOMOLOGACAO.md`.

### Achado para a gerência (G1, crítico)

- Nos pacotes reais, o histórico do Thalles está vazio em 189 de 197 e em 539 de 559 pacotes. Das 163 vendas com pacote green, só 3 têm "Documento liberado".
- Na política estrita, a maioria das vendas com pacote green fica pendente, mesmo com o CBCF confirmando.
- Os números estão em `docs/DECISOES_GERENCIA_PENDENTES.md` (G1). A gerência precisa definir qual evidência comprova o envio da documentação.

### Regras oficiais da gerência (16/12/2026)

- **Quatro status distintos** (aprovado, erro, pendente, ignorado). Devolução ignorada e listada na nova aba **Ignorados**, que não entra nos totais.
- **Express/Controle Fit** e **aparelho pré-pago da aba Diversos** contam como venda, sem Thalles e CBCF.
- **Thalles:** pacote inexistente, não aprovado e documentação não enviada têm textos próprios. Um contrato ausente no pacote fica pendente, não é erro. Um pacote green com "documento não enviado" no histórico fica pendente.
- **CBCF:** fidelização com motivo compatível iniciada em até 15 dias (o dia da venda é o dia 1). Fidelização antiga não comprova. "Sem contrato" só vira erro depois da busca completa por GSM e CPF. Janela aberta, motivo não comprovado e falha técnica ficam pendentes. Fibra busca a conta de Fibra pelo CPF. Resultados da regra antiga voltam para a consulta.
- **Lote CBCF** com ID da auditoria e ID do lote: resposta atrasada ou de outra auditoria é descartada, e o agente recusa um segundo lote simultâneo (409).
- **Histórico:** auditoria concluída mantém o resultado gravado. A gerada com regras anteriores abre somente para leitura.
- **Dependente** com nome de plano diferente é aprovado quando o protocolo e o GSM ou o CPF comprovam a correspondência.
- **Vendas repetidas:** fica a cópia comprovada mais recente, e a repetição sem prova fica pendente. **CNPJ** fica pendente.
- **Relatório e tela:** colunas Produto(s) do pedido, Evidência CBCF e Buscas CBCF realizadas.
- **Testes:** `tests/test_regras_gerencia.js` (31 cenários) e `tests/test_regras_gerencia_cbcf.py` (20 testes), com dados fictícios.
- **Segurança:** valores de relatórios reais em testes, comentários e documentos foram trocados por fictícios. O histórico Git não foi alterado.

## 1.1.9 — 16/12/2026

Decisões do responsável (16/12/2026):

- **Garantia/seguro fora da auditoria:** é produto de empresa parceira, separada da TIM; consta no Datasys, mas não vai ao Thalles nem gera fidelidade na TIM. Antes ficava como "Operação não classificada" ou "Sem pacote no Thalles". Motivo de exclusão `garantia_seguro`. Troca de chip em garantia continua sendo troca de chip.
- **Plano com versão diferente** ("TIM BLACK A 6.0" × "TIM Black A 9 0") confirmado como válido: segue sem erro (comportamento da 1.1.8).
- Versão das regras `2026.12.16-r10`.

## 1.1.8 — 16/12/2026

Correções a partir do relatório real nº 2 (Datasys 03–29/11 × Thalles 10/11–10/12). Na base enviada, os erros caíram de 88 para 27 e o progresso do CBCF chega a 100%.

- **Plano com outra versão no Datasys não é mais erro:** "TIM BLACK A 6.0" (Datasys) × "TIM Black A 9 0" (Thalles) no mesmo protocolo era "Plano diverge" → Reprovada. Agora é "plano: confere (versão diferente)".
- **Venda fora do período do Thalles importado:** venda do Datasys sem par em data que o relatório Thalles não cobre (pela "Data de Criação" dos pacotes) fica **pendente "Fora do período do Thalles"**, não "Sem pacote no Thalles" nem "Documentação não enviada". Na base enviada eram 33 vendas de 03 a 09/11 com o Thalles começando em 10/11.
- **Data do pacote Thalles:** com "Data da Transação" vazia (174 de 559 pacotes), usa "Data de Criação". Antes esses pacotes ficavam sem data e não vinculavam pelas regras com data.
- **Fibra:** o "Contrato" do Datasys que é o telefone do cliente (o pacote de Fibra no Thalles traz esse telefone no MSISDN e o contrato vazio) não é mais tratado como contrato e não gera "Documentação não enviada".
- **Protocolo no campo Contrato:** quando o "Contrato" do Datasys é o protocolo de um pacote do Thalles, a venda é vinculada por ele.
- **Novo vínculo pelo cliente e tipo de operação** (GSM + CPF/CNPJ + plano/produto na base/Fibra, até 3 dias; Fibra até 7 dias; par único): cobre protocolos diferentes entre os sistemas, por exemplo troca de acessório no Datasys × `fid_base` no Thalles.
- **Pacote combinado** "migração + troca de chip" (`migr_pre_cont_fat;trc_chip`) não é mais descartado como troca de chip.
- **Sem erro onde não há certeza:** garantia/seguro e outras operações não classificadas sem pacote ficam em análise manual; venda sem pacote livre cujo cliente tem pacote no mesmo dia já vinculado a outra venda fica pendente ("Pacote do cliente vinculado a outra venda").
- **Progresso:** a barra conta só as vendas que o Both consegue consultar no CBCF e chega a 100% quando todas foram consultadas. As que exigem CBCF mas ainda não têm vínculo Datasys×Thalles aparecem à parte ("aguardam vínculo"). Antes a barra parava em ~30% e parecia travada.
- **Exportação no app Windows:** a ponte com o pywebview não expõe mais a janela ao JavaScript (podia travar o "Salvar como"); se a janela de salvar falhar, o relatório sai pelo download (pasta Downloads); a mensagem da exportação aparece ao lado dos botões.
- Versão das regras `2026.12.16-r9`.

## 1.1.7 — 16/12/2026

- **Relatório:** nova coluna **"ID do pacote Thalles"** (ao lado de "Protocolo / ordem Siebel") em todas as abas de vendas e no relatório completo. Venda com mais de um pacote lista todos, separados por " | "; venda sem pacote vinculado fica em branco.
- **Tela:** o detalhe da venda mostra "ID DO PACOTE THALES", e cada linha Thales de origem mostra o ID do pacote e o protocolo separados.
- Sem mudança de regras.

## 1.1.6 — 15/12/2026

- **CBCF com várias contas do cliente:** quando a busca do GSM cai na tela "Buscar Clientes" (vários códigos de cliente, sem telefone nem contrato na lista), o robô agora abre cada conta (até 10, só leitura) e associa a venda à conta que mostra o número do contrato, ou à única conta de Fibra (venda de Fibra) ou à conta móvel do GSM (plano, aparelho, acessório). Antes ele tratava os códigos de cliente como contratos, não achava o número e acusava "Fidelidade não criada" numa Fibra fidelizada.
- Sem conta associável com segurança, a venda fica **pendente** ("Várias contas no CBCF; nenhuma associada"), nunca erro de fidelidade.
- **Vale para todo tipo de venda** (plano, aparelho, acessório, Fibra): quando o número de contrato do relatório não aparece no CBCF, a venda agora segue para a associação pela linha (telefone/contrato único) ou pelo tipo (Fibra), como uma venda sem número; o resultado avisa que o número não apareceu. Se mesmo assim não houver associação segura, "Contrato não localizado no CBCF" fica **pendente**, e não mais "Fidelidade não criada". Erro de fidelidade só com contrato achado sem vigência na data, sem nenhuma fidelização, ou com o CBCF dizendo explicitamente que não há contrato.

## 1.1.5 — 15/12/2026

- **Instalador:** encerra o `TelecelBoth.exe` aberto (ou preso em segundo plano) antes de atualizar. Antes, atualizar com o app aberto dava "DeleteFile failed; code 32" em `base_library.zip` e, ao abrir, "A porta local 8000 já está sendo usada". Sem mudança de regras.

## 1.1.4 — 15/12/2026

Regras enviadas pela gerência:

- **Ativação, migração e troca de plano, com ou sem aparelho:** contrato no Thalles e fidelização no CBCF. O aparelho vendido junto com essas operações passa a exigir o CBCF da operação.
- **Aparelho vendido na base** (troca de aparelho, `fid_base`, sem operação de plano no protocolo): só contrato no Thalles, sem CBCF.
- **Dependente** (ativação, migração ou troca de plano): passa a exigir o contrato no Thalles; continua sem CBCF.
- **Aparelho pré vendido na aba Diversos:** fora da auditoria (motivo "Aparelho pré-pago vendido na aba Diversos").
- **Express e Controle Fit:** fora da auditoria em qualquer operação (antes só ativação/migração; troca de plano e portabilidade entravam).
- Versão das regras `2026.12.15-r8`.

## 1.1.3 — 14/12/2026

- **Aparelho e Fibra exigem fidelização própria no CBCF** (decisão do responsável). Antes só acessório TIM e planos iam ao CBCF. Sem consulta CBCF, a venda fica pendente; sem fidelização vigente na data, vira erro de fidelidade.
- **Contrato certo por tipo:** venda de Fibra sem número de contrato usa a única linha "Fiber" da lista do cadastro; plano, aparelho e acessório nunca são associados ao contrato de Fibra. Contrato de outro tipo deixa a venda pendente.
- **Mesmo GSM com mais de uma venda** (ex.: aparelho + troca de plano) sem número de contrato: agora vai ao CBCF e usa o único contrato móvel da linha; antes ficava para sempre em "Aguardando consulta CBCF". Venda com contrato no mesmo GSM não impede mais a consulta das outras.
- O resultado CBCF mostra o motivo da fidelização vigente (ex.: "Multa TIM Controle").
- Versão das regras `2026.12.14-r7`.

- CBCF: venda sem número de contrato num cadastro com vários contratos passa a ser associada à única linha da lista do CBCF cujo telefone é o GSM da venda (antes ficava "Contrato ausente no relatório"). Telefone repetido ou ausente continua pendente.

- Automação: merge automático de PRs `claude/**` validados (com freios), apagamento de branches mescladas e Release publicada sem tag manual.

- Organização do repositório: código da interface em `src/`, imagens em `assets/`, bibliotecas de terceiros e licenças em `vendor/`; documentos em `docs/`. `index.html` e `apresentacao.html` continuam na raiz (GitHub Pages). Sem mudança de regras. O servidor local e o instalador passaram a usar caminhos de pasta; novos testes garantem que a lista do instalador, a lista do servidor e as páginas coincidem.

## 1.1.2 — 14/12/2026

Correções a partir de uma auditoria real (96 registros, 22 com erro e 52 pendentes antes da correção):

- **Contrato do Datasys:** quando a coluna "Contrato" traz o número da linha sem DDD (ex.: GSM 61900009823 → 00009823) ou o protocolo, o valor não é mais usado como contrato. Antes isso gerava "Documentação não enviada" (o Thalles não traz contrato nos pacotes de plano) e "Contrato exato não localizado no CBCF". O valor original aparece no campo Cruzamento.
- **Tentativas do Thalles sem pacote** (sem operação, GSM e plano: AbandonedAPP, Pending, NOT_SAMEPERSON, LIVENESS_ERROR, CPF_NOTFOUND…) saem das vendas e aparecem no resumo "Fora do escopo", separadas entre abandonadas e com identidade reprovada.
- **Alteração cadastral / perfil de fatura** (`alt_cadastro`, `alt_pfl_fatura`) sai das vendas.
- **Vínculos alternativos novos:** mesmo IMEI (troca de aparelho × `fid_base` com protocolos diferentes), mesmo número de contrato (Fibra × pacote "Contrato de Permanência") e GSM + tipo de operação + plano com até 3 dias de diferença (upgrade lançado no Datasys depois do pacote).
- **Conclusão para registros sem par:** pacote abandonado sem venda e pacote de outro período saem do escopo; pacote do Thalles sem nenhuma venda do mesmo GSM/CPF vira erro **"Não lançada no Datasys"**; venda do Datasys sem nenhum pacote do mesmo GSM/CPF vira erro **"Sem pacote no Thalles"**. Só fica pendente o que tem candidato do outro lado sem vínculo seguro.
- **Nome do cliente:** registros só do Thalles buscam o nome no Datasys pelo CPF/CNPJ ou GSM (antes: "Cliente não identificado").
- Fibra sem GSM no Datasys usa o GSM do pacote Thalles vinculado.
- Versão das regras `2026.12.14-r6`.

## 1.1.1 — 14/12/2026

Correções encontradas ao rodar o motor em um Datasys e um Thalles reais (processados só localmente):

- `Modalidade Venda` do Datasys passa a ser lida como operação (antes o motor usava a descrição do chip e deixava a maioria dos registros "não classificados").
- `DEPENDENTE FAMILIA + CHIP` conta como ativação de dependente: entra na auditoria, sem CBCF.
- Thalles "PF N/A Ativação Sem Venda de Aparelho/Acessório" deixa de ser classificado como venda de aparelho.
- Versão das regras `2026.12.14-r4`: auditorias antigas restauradas avisam que as regras mudaram.

## 1.1.0 — 14/12/2026

Auditoria técnica completa. Detalhes em `docs/RELATORIO_AUDITORIA_TECNICA.md`; o que ainda depende de homologação está em `docs/HOMOLOGACAO.md`.

- **Regras:** Dependente/Express/Fit reconhecidos também na modalidade e no nome do plano; **Dependente é auditado (cruza Datasys × Thalles) e não é enviado ao CBCF**, só Express/Fit (ativação/migração) ficam fora; migração pré→pós e ativação/migração para plano comum faturado entram e exigem CBCF; eSIM só por token; produto (aparelho/acessório TIM) prevalece sobre o plano do mesmo protocolo; serial de acessório comparado com Serial Acessório do Thalles; operação não classificada fica pendente; categoria IGNORADO com motivos no Resumo.
- **Motor testável:** `audit-engine.js` e `audit-report.js` (sem DOM). Painel, Excel e servidor usam a mesma classificação e os mesmos totais.
- **Importação:** cabeçalho nas 12 primeiras linhas não vazias, linha de origem real, datas do Excel sem inversão dia/mês, CSV com vários separadores e codificações, validação de tipo, tamanho e conteúdo.
- **CBCF:** GSM não consultado, falha técnica e tela não reconhecida ficam pendentes (antes podiam virar "Fidelidade não criada"); "sem contrato" só com mensagem explícita do portal; só controles de consulta são clicados; o navegador não esconde mais do portal que é automatizado.
- **Segurança:** servidor local só em `127.0.0.1` com lista branca (o `INICIAR.bat` publicava a pasta na rede); agente com CORS e Host restritos; API central com limite de login, UUID, conferência de uploads, lojas inativas ocultas, proteção contra perda de resultados e sincronização incremental com concorrência otimista; planilha com dados reais removida.
- **Interface:** seleção sem perder a rolagem, progresso de CBCF separado, layout de celular, detalhes com motivo, ação, CPF/CNPJ, contrato, data, aba e linha.
- **Excel:** Resumo com os mesmos totais da tela e ignorados por motivo; "Vendas conferidas" só com aprovadas.
- **Versão e CI:** `VERSION` como fonte única; CI roda todas as suítes (incluindo fluxo completo e interface); instalador só depois dos testes; Release só em tag nova `v<VERSION>`, com SHA-256.

## Notas das versões 1.0.9 a 1.0.11 (como estavam no README)

**Conciliação de fontes e progresso (1.0.9):** a leitura identifica os cabeçalhos exatos de Nome do Cliente, Nome do Plano e Nome do Vendedor, evitando confundir tipo de cliente, ID do pacote ou usuário criador com esses dados. O cruzamento alternativo exige combinações únicas de GSM, CPF/CNPJ, plano de destino e data; quando um GSM estiver ausente, pode usar CPF/CNPJ, plano e data sem conflito. Códigos de PDV do Thalles recebem nome de loja somente quando uma única loja Datasys é corroborada pelos cruzamentos. O painel separa registros analisados, liberados, reprovados e pendentes, sem tratar a fila CBCF como o total da auditoria.

**Aprimoramentos 1.0.9:** o leitor Excel é carregado sob demanda, reduzindo o trabalho executado na abertura inicial da janela. O WebView2 usa perfil próprio persistente, renderer EdgeChromium explícito e confirmação de disponibilidade dos serviços locais antes de abrir a interface; falhas de inicialização são registradas em `%LOCALAPPDATA%\\Telecel\\Both\\launcher.log`. Os relatórios trazem a coluna **Ação na planilha** (Manter/Ocultar/Excluir) e **Observação do usuário**, com aba de instruções. Quando há um contrato no Datasys para plano faturado, fibra, aparelho ou acessório e o mesmo número não aparece no Thalles, a auditoria retorna **Documentação não enviada**. Fit, Express e operações pré-pagas puras não entram nessa regra.

**Modo de renderização WebView2:** o atalho padrão usa renderização por software para priorizar estabilidade na abertura e maximização. O Menu Iniciar oferece **Telecel Both (Aceleração gráfica)** como alternativa, caso o hardware do computador funcione melhor com aceleração. O log fica em `%LOCALAPPDATA%\\Telecel\\Both\\launcher.log`.

**Aprimoramentos 1.0.9:** o histórico local passou a manter um índice leve de metadados, evitando carregar todas as auditorias completas na abertura. A restauração da última auditoria e a verificação do agente CBCF são adiadas até a interface aparecer. O relatório Excel inclui Linha (GSM), CPF/CNPJ e Contrato. A ausência de contrato/fidelização confirmada no CBCF para operações elegíveis retorna **Erro de fidelidade — Fidelidade não criada**. A elegibilidade de acessórios usa apenas os 119 códigos e descrições da aba **ACESSÓRIOS REV** da tabela de preços TIM/Telecel; acessórios de terceiros não entram na auditoria.

**Estabilidade na abertura (1.0.9):** o aplicativo inicia com renderização por software e aguarda o DOM estar pronto antes de exibir a janela. O histórico do seletor usa um índice leve e a restauração da última auditoria ocorre depois da primeira renderização. O Menu Iniciar oferece um atalho alternativo **Telecel Both (Aceleração gráfica)**, caso o hardware do computador funcione melhor com aceleração.

**Regra de fibra:** a classificação documental também reconhece "Fibra" no campo Plano/Nome do Plano, além da descrição e modalidade, para não depender apenas do nome da operação.

**Publicação 1.0.9:** versão final com inicialização WebView2 estabilizada, histórico local indexado sem carregar todos os resultados no primeiro quadro, relatório contendo linha (GSM), CPF/CNPJ e contrato, diagnóstico de fidelidade não criada e documentação não enviada, whitelist dos 119 acessórios TIM da aba ACESSÓRIOS REV e exclusão dos acessórios de terceiros. A validação automática Python, JavaScript e Excel passou antes desta publicação.

**Correção da auditoria (1.0.10):** todas as linhas de troca de chip são removidas antes do cruzamento por protocolo/Siebel, independentemente de estarem vinculadas a outra operação. Migrações, mudanças de plano e vendas legítimas no mesmo protocolo continuam elegíveis; trocas de chip não geram pendências nem entram nos totais de auditoria.

**Correção da auditoria (1.0.11):** troca de titularidade foi separada da classificação de troca de chip. O código `troca_tit` e as descrições de troca/transferência de titularidade são reconhecidos como operação fora do escopo; ambos os tipos são excluídos dos totais, resultados, histórico restaurado e CBCF, sem remover uma migração ou mudança de plano legítima que compartilhe o mesmo protocolo.
