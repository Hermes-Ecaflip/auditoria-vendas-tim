# Both Central API (base inicial)

API separada do agente CBCF. O agente continua local ao computador do operador e sua sessão/cookies não são sincronizados. A API central persiste usuários, lojas, auditorias, eventos, metadados e arquivos de origem.

## Desenvolvimento e testes

Instale server/requirements.txt no venv e rode: python -m unittest discover -s tests -v.

Sem DATABASE_URL, o servidor usa SQLite de desenvolvimento; esse caminho não deve ser usado como banco multiusuário de produção. BOTH_BOOTSTRAP_ADMIN_EMAIL e BOTH_BOOTSTRAP_ADMIN_PASSWORD criam o primeiro administrador se ainda não houver usuário com aquele e-mail.

## PostgreSQL

Copie .env.example para .env, gere valores fortes e privados, e execute docker compose --env-file server/.env -f server/docker-compose.yml up --build -d a partir da raiz. A API só é publicada em loopback até ser colocada atrás de um proxy HTTPS com controles de rede apropriados.

As migrações Alembic rodam na inicialização do container. Arquivos de vendas são gravados em volume separado; o banco guarda nome original, tipo, tamanho e SHA-256. Limite por upload: 100 MB. Os arquivos contêm dados pessoais e exigem controle de acesso, criptografia de volume e rotina de backup/retention antes de produção.

## API inicial

- POST /api/auth/login
- POST /api/admin/shops
- POST /api/admin/users
- POST /api/audits
- PUT /api/audits/{id}
- GET /api/audits
- GET /api/audits/{id}
- GET /api/audits/{id}/events
- GET /api/audits/{id}/files
- GET /api/audits/{id}/files/{file_id}
- POST /api/audits/{id}/files

O login devolve bearer token com expiração de oito horas. Auditores só acessam lojas que lhes foram atribuídas; administradores acessam todas. Não existe cadastro público.

## Limitações desta etapa

A interface já pode autenticar, selecionar a loja e sincronizar auditorias e arquivos quando uma URL central é configurada. A gravação de results substitui o conjunto inteiro; a integração do agente ainda precisa publicar checkpoints incrementais idempotentes para retomar com segurança. HTTPS, gestão operacional de secrets, backup testado/restauração, armazenamento remoto e implantação real ainda precisam ser configurados e verificados. Nunca envie cookies CBCF ou o diretório .both-profile para este serviço.
