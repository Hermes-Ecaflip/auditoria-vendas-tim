# Auditoria de Vendas TIM · Grupo Telecel

Sistema local de apoio à conferência das vendas, com cruzamento de relatórios Datasys e Thalles e consulta assistida de fidelização no CBCF pelo agente Both.

## Acesso

- **Painel:** https://hermes-ecaflip.github.io/auditoria-vendas-tim/
- **Apresentação:** https://hermes-ecaflip.github.io/auditoria-vendas-tim/apresentacao.html

## Fluxo atual

1. Carregar localmente o relatório Datasys e o arquivo Thalles.
2. Consolidar registros pelo identificador transacional: \`Número Ordem Siebel\` no Datasys e \`Protocolo\` no Thalles.
3. Usar GSM, plano e identificadores de aparelho/acessório como evidências complementares, sem tratar GSM isoladamente como identificador de venda.
4. Conectar o agente Both, autenticar manualmente no CBCF e executar a consulta em lote.
5. O Both pesquisa cada GSM, percorre até 50 contratos visíveis e lê as abas de fidelizações correntes e terminadas.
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
- A autenticação CBCF é feita manualmente na janela do navegador. Não coloque senha, token RSA ou cookies no código.
- A consulta em lote lê no máximo 50 contratos por GSM. Quando há contratos além desse limite, a coleta fica parcial.
- A correspondência contratual exige o número completo em uma célula visível da linha do contrato; correspondências parciais não são aceitas.
- A comparação temporal depende de o CBCF apresentar cabeçalhos de criação/início e expiração/fim reconhecidos e datas interpretáveis. Ausência ou ambiguidade mantém a venda pendente.
- A inspeção estrutural de ações das fidelizações identifica linhas, células e controles potencialmente clicáveis, mas ainda não abre automaticamente os detalhes individuais.
- Benefício detalhado, multa, método de cálculo e outros campos de telas internas ainda não estão homologados.
- A interface mantém os registros como provisórios; a aprovação/liberação automática ainda não está habilitada.
- Não há persistência compartilhada nem histórico central entre usuários.

## Validação técnica

O GitHub Actions executa \`py_compile\` em \`both-local/agent.py\` e \`node --check\` em \`script.js\` a cada push/PR. Isso verifica sintaxe, não substitui teste funcional no CBCF autenticado.

## Privacidade

Use os relatórios e o CBCF apenas no ambiente autorizado da operação. Não publique nomes, GSMs, CPFs, IMEIs, números de contrato, capturas com dados de clientes, credenciais ou o perfil \`.both-profile\` em issues, commits ou mensagens. Não exponha a porta local 8765 à rede.
