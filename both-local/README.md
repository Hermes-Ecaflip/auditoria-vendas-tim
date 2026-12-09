# Both — agente local CBCF

Este serviço faz a ponte entre o painel de auditoria e o navegador autenticado no CBCF. Foi preparado para Windows 11 e não recebe senha, usuário PDV ou token RSA por API.

## Inicialização do sistema

Execute `INICIAR.bat` na raiz do projeto com duplo clique. O script prepara o ambiente Python e o Chromium quando necessário, inicia o agente e a interface local e abre o sistema no navegador. Para cada auditoria, carregue os dois relatórios e clique em **Conferir vendas**.

O agente testa primeiro o perfil persistente em segundo plano. Se não encontrar sessão CBCF autenticada, abre uma janela para o usuário fazer login. Após detectar o botão LOGOUT no CBCF, minimiza essa mesma janela e mantém o contexto autenticado em execução, sem fechar e recriar o navegador. Se a sessão expirar durante a auditoria, restaura a janela para novo login e retoma as consultas pendentes. Fechar a aba do painel não encerra o agente local; encerrar o agente ou o navegador CBCF interrompe a sessão ativa.

O perfil persistente fica em \`%LOCALAPPDATA%\Telecel\Both\cbcf-profile\` no aplicativo instalado e no mesmo diretório no uso via desktop. Para INICIAR.bat em desenvolvimento, o launcher configura explicitamente essa pasta no diretório de dados do Windows. Não compartilhe essa pasta nem a envie ao GitHub: ela pode conter cookies de sessão.

## Endpoints locais

- \`GET /health\`
- \`GET /api/cbcf/status\`
- \`POST /api/cbcf/start\`
- \`GET /api/cbcf/inspect\`
- \`POST /api/cbcf/search-gsm\`
- \`POST /api/cbcf/search-cpf-cnpj\`
- \`POST /api/cbcf/open-contract\`
- \`POST /api/cbcf/read-fidelities\`
- \`POST /api/cbcf/inspect-fidelity-actions\`
- \`POST /api/cbcf/batch-fidelities\`
- \`POST /api/cbcf/stop\`

Base local: \`http://127.0.0.1:8765\`.

### Inspeção segura das ações de fidelização

Com um contrato aberto na janela do Both, consulte a estrutura da aba atual:

\`\`\`powershell
$body = @{ tab = "current" } | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:8765/api/cbcf/inspect-fidelity-actions" -ContentType "application/json" -Body $body | ConvertTo-Json -Depth 10
\`\`\`

Para a aba encerrada, use \`tab = "terminated"\`.

Essa rota informa cabeçalhos, quantidade de linhas, posição de possíveis controles, rótulos e se a linha/célula parece clicável. Não retorna valores das células, GSM, nome, contrato, URL ou código JavaScript. A presença de um controle clicável não prova que ele abre detalhes; a ação precisa ser validada no portal antes de automatizar o clique.

## Consulta em lote

O painel envia GSMs e referências locais de venda (GSM, número do contrato e data); quando existe CPF/CNPJ válido e não ambíguo, também pesquisa o histórico por documento. O agente consulta até 500 contratos visíveis por GSM, lê abas correntes e terminadas e tenta localizar o número exato do contrato em uma célula visível da linha do CBCF. A busca por documento retorna contagens e GSMs relacionados, sem devolver o CPF/CNPJ.

A avaliação temporal só é produzida quando:
- existe um único número de contrato confiável no registro da venda;
- a linha do contrato CBCF contém esse número completo em uma célula;
- as duas abas de fidelização foram lidas;
- a data da venda e as datas de criação/expiração são reconhecidas.

Casos ambíguos, incompletos ou sem datas ficam pendentes. Controles de fidelização explicitamente rotulados como visualização/consulta podem ser abertos para tentar ler campos de benefício e multa; esse caminho é condicional e ainda precisa de homologação numa consulta CBCF real. A coleta não executa liberação operacional no CBCF.

## Segurança

- O serviço escuta somente em \`127.0.0.1\`.
- A autenticação acontece manualmente no navegador local.
- Não exponha a porta 8765 à rede.
- Não compartilhe \`.both-profile\`, credenciais, tokens, capturas ou respostas contendo dados de clientes.
