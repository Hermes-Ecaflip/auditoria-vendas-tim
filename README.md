# Auditoria de Vendas TIM · Grupo Telecel

Aplicativo Windows de auditoria local de vendas, com cruzamento Datasys e Thales e agente Playwright para consulta assistida ao CBCF. A API central opcional fornece histórico compartilhado, contas por loja e persistência em PostgreSQL.

## Aplicativo Windows

**Versão do instalador: 1.0.9.**

**Relatórios Excel:** as abas exportadas incluem filtros automáticos por coluna. No relatório completo, as colunas Motivo / evidência e Ação recomendada explicam todas as pendências, mesmo sem divergência confirmada. As colunas de cliente e resultado recebem destaque: verde (Liberado), vermelho (Reprovado) e laranja (Pendente). As regras desconsideram pré-pago puro e códigos de loja sem nome. Ativações e migrações somente de plano comum entram na auditoria; são excluídas quando o plano é Dependente, Express ou Fit. Quando houver aparelho ou acessório TIM do catálogo, somente o produto é contado; o plano associado não é comparado nem exige fidelidade por causa dessa linha. Acessório TIM mantém sua validação própria. Troca de plano comum não dependente e portabilidade permanecem sujeitas às validações aplicáveis.

**Diagnóstico por registro:** a exportação completa e a conferência Datasys + Thales incluem motivo/evidência e ação recomendada para cada venda, inclusive GSM ausente, vínculo não confirmado, status pendente no Thalles, validação CBCF e divergências. Pendência não é automaticamente tratada como reprovação. GSM com máscara/formatação também é normalizado para evitar falso aviso de número inválido.


### Baixar e instalar (Windows)

**[⬇️ BAIXAR E INSTALAR O TELECEL BOTH — TelecelBothSetup.exe](https://github.com/Hermes-Ecaflip/auditoria-vendas-tim/releases/latest/download/TelecelBothSetup.exe)**

Clique no link para baixar o instalador mais recente. Quando o download terminar, abra `TelecelBothSetup.exe` e siga as etapas do assistente. O navegador/Windows não permite que um link execute um `.exe` automaticamente; é necessário confirmar a abertura do arquivo. Como este repositório é privado, o usuário precisa estar autenticado no GitHub e ter acesso ao repositório. O link sempre aponta para a versão mais recente publicada.

O instalador está em `dist/installer/TelecelBothSetup.exe` após o build. Ele instala o Both sem exigir terminal no uso normal. Ao iniciar, o Both abre a interface e inicia o agente local automaticamente. `INICIAR_BOTH.bat` também pode abrir o executável gerado em `dist/TelecelBoth/TelecelBoth.exe`. No primeiro uso, o próprio operador autentica no CBCF; a sessão fica no perfil Windows do operador em `%LOCALAPPDATA%\Telecel\Both\cbcf-profile`. Esse perfil não é enviado à API central nem deve ser copiado entre usuários.

Para compilar em uma máquina Windows com Python 3.12 e Inno Setup 6:

```powershell
py -3.12 -m venv both-local/.venv
both-local/.venv/Scripts/python.exe -m pip install -r both-local/requirements.txt -r server/requirements.txt -r desktop/requirements.txt
./desktop/build-windows.ps1
```

O script instala o Chromium do Playwright, baixa o bootstrapper oficial do WebView2, empacota UI, leitor Excel local (SheetJS Community Edition 0.18.5, Apache-2.0; licença incluída), agente e runtime local e cria o instalador. npm/node são opcionais e servem somente para criar o ícone personalizado do executável; sem eles, o build usa o ícone padrão. O arquivo JS bundled tem SHA-256 `C9506197CAF809A075B6DEE1DA0D36FB19DA7158FFE8A88E7B0C96C5D8623C99`. Para gerar pelo GitHub Actions, execute manualmente o workflow `Build Telecel Both Windows installer`; o artefato publicado chama-se `TelecelBothSetup`.

## Uso

1. Abra **Auditoria de Vendas TIM** pelo atalho do menu Iniciar.
2. Faça login no Both central e escolha a loja, se o servidor estiver configurado.
3. Na tela **Conferência de Vendas**, selecione os relatórios Datasys e Thales.
4. Clique em **Conferir vendas**. O Both lê todas as abas Thales compatíveis e cruza as fontes por Pedido/ID do pacote e, para a validação comercial, pelo protocolo/ordem Siebel. GSM isolado não aprova uma venda.
5. Consulte os valores e linhas de origem de cada registro; exporte o relatório Excel com sete abas de auditoria e uma aba de instruções, incluindo resumo, vínculos, divergências, pendências, exclusividades e duplicidades.
6. Acompanhe o progresso, os resultados e as pendências. Consulta CBCF incompleta não é reprovação comercial e pode ser retomada.

Sem login central, histórico e arquivos permanecem neste navegador e dispositivo. Com login e loja selecionada, os resultados e arquivos de origem são enviados à URL central configurada. A tela informa essa transmissão antes do envio. Credenciais e cookies CBCF permanecem locais.

## Regras de auditoria

- O vínculo transacional prioritário é Siebel ↔ Protocolo; GSM é usado para direcionar a pesquisa e não confirma sozinho uma venda.
- Para aparelho, o serial Datasys cruza com IMEI Thalles. Prefixo `8955` identifica ICCID e permanece separado de IMEI na exportação.
- Para acessório, cruza serial com serial de acessório; seriais alfanuméricos são mantidos.
- Trocas de chip e trocas de titularidade (incluindo o código `troca_tit`) são operações distintas, ambas excluídas dos resultados e das consultas ao CBCF. Ativações/migrações somente de plano comum são auditadas; Dependente, Express e Fit são excluídos. `trc_plano` comum, sem indicação de dependente, continua sendo auditável; se houver aparelho/acessório TIM, somente o produto é contado.
- Linhas do mesmo protocolo podem ser itens da mesma venda e não são contadas como operações distintas.
- O status comercial do Thales é exibido como **Liberado**; liberação no Thales e fidelização no CBCF são evidências separadas. Resultado inconclusivo continua pendente.
- Duplicatas Thales com identificadores divergentes são preservadas e impedem aprovação automática até revisão manual. As linhas de origem não são apagadas.
- Trocas de chip e trocas de titularidade são sempre excluídas do cruzamento e da auditoria, mesmo quando compartilham protocolo com outra linha. Ativações/migrações somente de plano comum são contadas; Dependente, Express e Fit não são; linhas de aparelho/acessório TIM no mesmo protocolo permanecem como produto. Venda isolada de SIM pré-pago também fica fora do escopo.
- Contratos e fidelizações atuais e encerradas são tratados separadamente. A aprovação não ocorre sem evidência do vínculo e período.

## Servidor central PostgreSQL

O servidor fica separado do agente CBCF. A API não recebe nem compartilha perfil de navegador, cookies ou credenciais TIM.

1. Instale Docker Desktop e copie `server/.env.example` para `server/.env`.
2. Gere segredos privados, defina senha longa para o administrador inicial e não publique o arquivo `.env`.
3. Na raiz do projeto, execute:

```powershell
docker compose --env-file server/.env -f server/docker-compose.yml up --build -d
```

As migrações Alembic são aplicadas ao iniciar a API em `http://127.0.0.1:8001`. Essa publicação é local ao servidor. Para acesso remoto, configure domínio, proxy HTTPS, firewall e política de backup/retenção antes de abrir acesso à rede. Não exponha as portas do agente local `8000` e `8765`.

O primeiro administrador é criado por `BOTH_BOOTSTRAP_ADMIN_EMAIL` e `BOTH_BOOTSTRAP_ADMIN_PASSWORD`. Ele pode criar lojas e usuários por `/docs` ou API. Não existe cadastro público; auditores enxergam apenas lojas atribuídas.

### Backup PostgreSQL

Com `.env` configurado e os containers ativos, rode:

```powershell
python server/backup_postgres.py
```

O dump PostgreSQL no formato custom é criado em `server/backups/`, que está ignorado pelo Git. Os arquivos fonte ficam num volume Docker separado (`both-files`), portanto devem ser incluídos num plano de backup/restauração próprio e criptografado. Teste uma restauração isolada antes de depender de qualquer backup.

## API e dados

- Autenticação: `POST /api/auth/login`, consulta de sessão em `GET /api/auth/me`.
- Lojas e usuários: `GET /api/shops`, `POST /api/admin/shops`, `POST /api/admin/users`.
- Auditorias, resultados e retomada: `POST/PUT/GET /api/audits`, `GET /api/audits/{id}/events`.
- Fontes: `POST /api/audits/{id}/files`, listagem e download sob autorização da loja.
- O servidor salva auditorias, resumo, resultados, duração, usuário, loja, timestamps, arquivos de origem e trilha de eventos.
- Senhas são armazenadas com scrypt; tokens expiram após oito horas. O armazenamento PostgreSQL e o volume de arquivos precisam de criptografia e backup operacional no ambiente implantado.

## Verificação local

```powershell
both-local/.venv/Scripts/python.exe -m unittest discover -s tests -v
node --check script.js
node tests/test_audit_match.js
node tests/test_audit_thales.js
git diff --check
```

Os testes do CBCF real dependem de conta TIM autorizada, sessão válida e acesso ao ambiente da operadora. Eles não devem ser simulados; conclua a homologação no ambiente da Telecel antes de operar em produção.

## Limites operacionais

- Desktop e agente local são Windows; o Chromium Playwright é instalado dentro do pacote do aplicativo. O WebView2 Runtime do Windows é pré-requisito da janela nativa.
- A API/PostgreSQL estão implementados e têm testes de autenticação, persistência, isolamento por loja, upload/download e trilha de eventos; implantação real e backup/restauração dependem do Docker/servidor da Telecel.
- A coleta CBCF depende do que o portal autenticado torna visível e dos controles de segurança próprios. MFA e login são feitos pelo operador; a automação não tenta contorná-los.
- Exportações e histórico local continuam disponíveis; a sincronização central é ativada apenas com login e loja selecionada.


**Conciliação de fontes e progresso (1.0.9):** a leitura identifica os cabeçalhos exatos de Nome do Cliente, Nome do Plano e Nome do Vendedor, evitando confundir tipo de cliente, ID do pacote ou usuário criador com esses dados. O cruzamento alternativo exige combinações únicas de GSM, CPF/CNPJ, plano de destino e data; quando um GSM estiver ausente, pode usar CPF/CNPJ, plano e data sem conflito. Códigos de PDV do Thalles recebem nome de loja somente quando uma única loja Datasys é corroborada pelos cruzamentos. O painel separa registros analisados, liberados, reprovados e pendentes, sem tratar a fila CBCF como o total da auditoria.


**Aprimoramentos 1.0.9:** o leitor Excel é carregado sob demanda, reduzindo o trabalho executado na abertura inicial da janela. O WebView2 usa perfil próprio persistente, renderer EdgeChromium explícito e confirmação de disponibilidade dos serviços locais antes de abrir a interface; falhas de inicialização são registradas em `%LOCALAPPDATA%\\Telecel\\Both\\launcher.log`. Os relatórios trazem a coluna **Ação na planilha** (Manter/Ocultar/Excluir) e **Observação do usuário**, com aba de instruções. Quando há um contrato no Datasys para plano faturado, fibra, aparelho ou acessório e o mesmo número não aparece no Thalles, a auditoria retorna **Documentação não enviada**. Fit, Express e operações pré-pagas puras não entram nessa regra.


**Modo de renderização WebView2:** o atalho padrão usa renderização por software para priorizar estabilidade na abertura e maximização. O Menu Iniciar oferece **Telecel Both (Aceleração gráfica)** como alternativa, caso o hardware do computador funcione melhor com aceleração. O log fica em `%LOCALAPPDATA%\\Telecel\\Both\\launcher.log`.


**Aprimoramentos 1.0.9:** o histórico local passou a manter um índice leve de metadados, evitando carregar todas as auditorias completas na abertura. A restauração da última auditoria e a verificação do agente CBCF são adiadas até a interface aparecer. O relatório Excel inclui Linha (GSM), CPF/CNPJ e Contrato. A ausência de contrato/fidelização confirmada no CBCF para operações elegíveis retorna **Erro de fidelidade — Fidelidade não criada**. A elegibilidade de acessórios usa apenas os 119 códigos e descrições da aba **ACESSÓRIOS REV** da tabela de preços TIM/Telecel; acessórios de terceiros não entram na auditoria.


**Estabilidade na abertura (1.0.9):** o aplicativo inicia com renderização por software e aguarda o DOM estar pronto antes de exibir a janela. O histórico do seletor usa um índice leve e a restauração da última auditoria ocorre depois da primeira renderização. O Menu Iniciar oferece um atalho alternativo **Telecel Both (Aceleração gráfica)**, caso o hardware do computador funcione melhor com aceleração.


**Regra de fibra:** a classificação documental também reconhece "Fibra" no campo Plano/Nome do Plano, além da descrição e modalidade, para não depender apenas do nome da operação.


**Publicação 1.0.9:** versão final com inicialização WebView2 estabilizada, histórico local indexado sem carregar todos os resultados no primeiro quadro, relatório contendo linha (GSM), CPF/CNPJ e contrato, diagnóstico de fidelidade não criada e documentação não enviada, whitelist dos 119 acessórios TIM da aba ACESSÓRIOS REV e exclusão dos acessórios de terceiros. A validação automática Python, JavaScript e Excel passou antes desta publicação.


**Correção da auditoria (1.0.10):** todas as linhas de troca de chip são removidas antes do cruzamento por protocolo/Siebel, independentemente de estarem vinculadas a outra operação. Migrações, mudanças de plano e vendas legítimas no mesmo protocolo continuam elegíveis; trocas de chip não geram pendências nem entram nos totais de auditoria.


**Correção da auditoria (1.0.11):** troca de titularidade foi separada da classificação de troca de chip. O código `troca_tit` e as descrições de troca/transferência de titularidade são reconhecidos como operação fora do escopo; ambos os tipos são excluídos dos totais, resultados, histórico restaurado e CBCF, sem remover uma migração ou mudança de plano legítima que compartilhe o mesmo protocolo.


## Mapa dos códigos e manutenção manual

Os principais arquivos de código receberam comentários em português. Este mapa ajuda a localizar a regra certa antes de fazer uma alteração:

| Arquivo | Responsabilidade | Quando editar |
|---|---|---|
| `script.js` | Interface, importação, cruzamento, CBCF, painel e Excel | Fluxo principal ou comportamento da tela |
| `audit-match.js` | Correspondência entre fontes, elegibilidade e regras de auditoria | Regras de negócio e critérios de conferência |
| `audit-products.js` | Catálogo e identificação de aparelhos e acessórios TIM | Inclusão ou correção de produtos TIM |
| `audit-thales.js` | Tratamento e deduplicação do Thalles | Leitura e tratamento do relatório Thalles |
| `audit-store.js` | Salvamento e histórico local no navegador | Persistência e retomada de auditorias |
| `both-local/agent.py` | Automação do navegador e consultas CBCF | Pesquisa de cliente, contrato e fidelidade |
| `both-local/audit_helpers.py` | Funções auxiliares de datas, documentos e contratos | Validações auxiliares do robô |
| `desktop/launcher.py` | Inicialização do aplicativo Windows | Janela desktop e arquivos locais |
| `desktop/build-windows.ps1` | Compilação e empacotamento | Processo de geração do instalador |
| `server/app.py` | API central, usuários, lojas e auditorias | Recursos do serviço central |
| `tests/` | Testes automáticos das regras e integrações | Sempre que uma regra for modificada |

### Como alterar sem quebrar outras partes

1. Comece pelo arquivo indicado no mapa e leia os comentários da seção correspondente.
2. Faça a mudança no módulo responsável pela regra. Evite copiar a mesma regra para vários arquivos.
3. Se alterar uma regra de negócio, atualize ou acrescente um teste em `tests/`.
4. Rode a validação antes de publicar: testes Python, sintaxe JavaScript, testes de cruzamento e exportação Excel.
5. Quando alterar scripts carregados pelo navegador, confira as versões de cache no `index.html` para garantir que a página carregue o código atualizado.

### Arquivos que não devem ser editados manualmente

Bibliotecas de terceiros e arquivos gerados — como `xlsx.full.min.js`, `xlsx-js-style.bundle.js`, `cpexcel.js`, arquivos de licença e planilhas exportadas — não receberam comentários internos. Eles são dependências ou artefatos gerados; faça alterações no código-fonte do projeto.

Os comentários explicam o propósito de cada parte, mas não substituem os testes. Sempre valide o comportamento depois de uma alteração.
