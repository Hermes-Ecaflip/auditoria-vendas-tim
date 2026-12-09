# Auditoria de Vendas TIM · Grupo Telecel

Sistema local de apoio à conferência das vendas, com cruzamento de relatórios Datasys e Thalles e consulta assistida de fidelização no CBCF pelo agente Both.

## Iniciar no Windows

Execute `INICIAR.bat` com duplo clique. O inicializador prepara as dependências se necessário, inicia o agente CBCF e a interface local, e abre o sistema no navegador. Depois, basta adicionar os relatórios Datasys e Thalles e clicar em **Conferir vendas**. O primeiro login CBCF é feito pelo próprio usuário na janela aberta pelo agente.

O perfil persistente do navegador fica em `both-local/.both-profile` e não deve ser compartilhado nem enviado ao GitHub.

**Painel público de demonstração:** https://hermes-ecaflip.github.io/auditoria-vendas-tim/ (sem acesso ao agente local, a menos que ele já esteja rodando neste computador).
**Apresentação:** https://hermes-ecaflip.github.io/auditoria-vendas-tim/apresentacao.html

## Fluxo atual

1. Carregar localmente o relatório Datasys e o arquivo Thalles.
2. Consolidar registros pelo identificador transacional: \`Número Ordem Siebel\` no Datasys e \`Protocolo\` no Thalles.
3. Usar GSM, plano e identificadores de aparelho/acessório como evidências complementares, sem tratar GSM isoladamente como identificador de venda.
4. Clicar em Conferir vendas; o sistema verifica a sessão e abre a janela de login CBCF apenas quando necessário.
5. O Both pesquisa cada GSM, percorre até 500 contratos visíveis, consulta o histórico por CPF/CNPJ quando o relatório contém documento válido e lê as abas de fidelizações correntes e terminadas.
6. Quando o relatório contém um único contrato e uma única data consistentes, o agente tenta localizar o número exato do contrato em uma célula visível da linha do CBCF e compara os períodos reconhecidos com a data da venda.
7. O painel mantém o resultado como pendente quando o vínculo ou a leitura não pode ser comprovado.

## Regras de conciliação

- O vínculo transacional prioritário é Siebel ↔ Protocolo.
- GSM identifica a linha/cliente e direciona a pesquisa CBCF; sozinho, não confirma que duas linhas representam a mesma venda.
- Para aparelho, Datasys \`Serial\` é comparado com Thalles \`IMEI\`.
- Para acessório, Datasys \`Serial\` é comparado com Thalles \`Serial Acessório\`. Seriais alfanuméricos são preservados.
- Várias linhas com o mesmo protocolo podem representar uma única venda com múltiplos itens; não devem ser contadas como vendas independentes.
- Green é uma validação independente do Thalles e não substitui a conferência CBCF.
- Troca isolada de chip e venda isolada de SIM pré-pago ficam fora do escopo. Registros de chip vinculados a migração, mudança de plano ou venda de aparelho/acessório devem permanecer associados à operação.
- Fibra e móvel devem ser classificados separadamente.
- Contrato encerrado não significa, por si só, que a fidelização terminou; o histórico e as datas precisam ser avaliados.

## Estado e limitações atuais

- O painel lê os arquivos no navegador; não os envia a um servidor de aplicação.
- O agente Both roda localmente em \`127.0.0.1:8765\`, controla um Chromium do Playwright e mantém o perfil autenticado em \`both-local/.both-profile\`.
- A autenticação CBCF é feita pelo usuário na janela do navegador. Após confirmação, o agente minimiza a mesma janela e mantém o contexto autenticado ativo; fechar a aba do painel não encerra o agente local. Se o CBCF expirar a sessão, a janela será restaurada para novo login.
- A consulta em lote lê no máximo 500 contratos por GSM. Quando há contratos além desse limite, a coleta fica parcial.
- A correspondência contratual exige o número completo em uma célula visível da linha do contrato; correspondências parciais não são aceitas.
- A comparação temporal depende de o CBCF apresentar cabeçalhos de criação/início e expiração/fim reconhecidos e datas interpretáveis. Ausência ou ambiguidade mantém a venda pendente.
- O lote abre controles de fidelização explicitamente rotulados como visualização/detalhes e tenta capturar os campos permitidos; o fluxo ainda precisa de homologação numa consulta CBCF real.
- Se o portal não expuser um controle de leitura reconhecível, detalhes internos de benefício, multa e método de cálculo continuam pendentes.
- A interface classifica cada venda com base no cruzamento dos relatórios, no Green e na evidência temporal CBCF. Resultado aprovado na auditoria não executa liberação operacional no CBCF.
- O histórico e os checkpoints ficam no IndexedDB deste navegador/dispositivo; não há sincronização entre usuários ou navegadores.
- A lista da conferência usa categorias, pesquisa, detalhe sob seleção e carregamento em páginas de 100 itens. A barra de progresso reflete o estado publicado pelo agente.
- A auditoria mais recente é restaurada ao abrir a interface e consultas pendentes podem ser retomadas. Resultados CBCF concluídos são reaproveitados; se um lote falhar antes de salvar, suas consultas poderão se repetir.
- Os arquivos selecionados não são armazenados no histórico. Para uma nova auditoria, selecione os dois relatórios e clique em Conferir vendas.

## Validação técnica

O GitHub Actions executa \`py_compile\` em \`both-local/agent.py\` e \`node --check\` em \`script.js\` a cada push/PR. Isso verifica sintaxe, não substitui teste funcional no CBCF autenticado.

## Privacidade

Use os relatórios e o CBCF apenas no ambiente autorizado da operação. Não publique nomes, GSMs, CPFs, IMEIs, números de contrato, capturas com dados de clientes, credenciais ou o perfil \`.both-profile\` em issues, commits ou mensagens. Não exponha a porta local 8765 à rede.
