# Auditoria de Vendas TIM · Grupo Telecel

Sistema de conferência diária das vendas das lojas Telecel, com cruzamento de informações do Datasys e Thalles e consulta automatizada de fidelização pelo Both no navegador autenticado.

## Acesso ao sistema

**Sistema operacional:** https://hermes-ecaflip.github.io/auditoria-vendas-tim/

**Página de apresentação para diretoria e coordenação:** https://hermes-ecaflip.github.io/auditoria-vendas-tim/apresentacao.html

## Objetivo

Centralizar a auditoria diária das vendas, identificar inconsistências que possam comprometer o reconhecimento e pagamento pela TIM e acompanhar a correção por loja e vendedor.

## Fluxo da auditoria

1. Importar o relatório Excel do Datasys.
2. Importar o relatório CSV do Thalles.
3. Cruzar os registros pelo GSM, considerando o Thalles como referência.
4. Conferir IMEI quando houver aparelho e plano quando houver contratação.
5. Sinalizar vendas existentes em apenas um dos sistemas.
6. Both acessa o CBCF pelo navegador com sessão autenticada e consulta a fidelização do plano e/ou aparelho.
7. Acompanhar divergências, pendências e liberações por loja e vendedor.

## Regras principais

- GSM do Thalles é a referência para comparação.
- IMEI deve corresponder quando houver aparelho.
- Plano deve corresponder quando houver contratação.
- Venda apenas no Datasys: verificar processamento no Thalles.
- Venda apenas no Thalles: verificar baixa no Datasys.
- Green indica conclusão sem erro/fraude no Thalles, mas não substitui a consulta de fidelização CBCF.
- Troca de chip e chip pré-pago são ignorados.
- A liberação exige os campos aplicáveis conferidos, status Green e fidelização confirmada no CBCF pelo Both.

## Operações contempladas

Ativação de plano controle, ativação pós-paga, migração de pré para pré-controle, migração de pré para pós-pago, venda de aparelhos e acessórios, plano junto com aparelho e fibra.

## Estado técnico

A interface pública está em evolução. A leitura dos arquivos e o cruzamento inicial acontecem no navegador; os relatórios não são enviados a um servidor. O estado da auditoria é temporário e é perdido ao atualizar ou fechar a página. A interface ainda não possui o serviço de automação do navegador CBCF. A integração deverá executar o Both em um navegador controlado com sessão autenticada, sem expor credenciais no front-end. Até essa integração ser instalada e homologada, o CBCF permanece como aguardando Both e nenhuma fidelização é presumida. Também faltam backend de operação, persistência e histórico compartilhado entre usuários.

Os percentuais de erros e vendas liberadas são calculados sobre os registros carregados e classificados. Antes de uso operacional definitivo, os campos identificados automaticamente devem ser validados com os layouts oficiais completos de Datasys e Thalles e a lógica deve ser homologada com a equipe.

## Desenvolvimento

- HTML semântico, CSS responsivo e JavaScript.
- SheetJS para leitura local de arquivos Excel.
- GitHub Pages para hospedagem da interface.

## Privacidade

Não utilize a versão pública com dados reais de clientes, CPF, GSM, IMEI, contratos ou credenciais. A operação real exigirá ambiente privado, controle de acesso, armazenamento seguro e trilha de auditoria.
