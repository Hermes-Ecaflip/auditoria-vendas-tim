# Both — agente local CBCF

Este serviço é a ponte local entre a auditoria e um navegador controlado pelo Both. Ele foi preparado para Windows 11 e não recebe senha, usuário PDV ou token RSA por API.

## Primeira execução

1. Abra a pasta do projeto no VS Code.
2. Execute `both-local/iniciar-both.bat` (duplo clique ou pelo terminal).
3. Na primeira execução, o script cria um ambiente Python, instala as dependências e instala o Chromium do Playwright.
4. O navegador do Both será aberto diretamente no portal CBCF.
5. Faça a autenticação diretamente na janela do navegador, quando solicitada.

O perfil persistente fica em `both-local/.both-profile`, no seu computador. Não compartilhe essa pasta e não a envie ao GitHub. Ela pode conter cookies de sessão.

## Endpoints locais

- `GET http://127.0.0.1:8765/health`
- `GET http://127.0.0.1:8765/api/cbcf/status`
- `POST http://127.0.0.1:8765/api/cbcf/start`
- `GET http://127.0.0.1:8765/api/cbcf/inspect`
- `POST http://127.0.0.1:8765/api/cbcf/stop`

A inspeção retorna apenas a estrutura da interface (rótulos, controles e seletores), nunca valores preenchidos nem dados pessoais de clientes.

## Segurança e estado atual

- O serviço escuta somente em `127.0.0.1`.
- Nenhuma senha, token RSA ou cookie é enviado ao site público ou gravado no código.
- A autenticação acontece manualmente no navegador local.
- O agente ainda não executa pesquisas de GSM nem classifica fidelizações. Primeiro precisamos validar os seletores e o fluxo real do CBCF nessa sessão autenticada; depois conectaremos o processamento em lote à fila de vendas da auditoria.
- Não exponha a porta 8765 à rede e não publique `.both-profile`.
