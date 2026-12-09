# Relatório de homologação — Both / Telecel

## Atualização do escopo atual — 9 de dezembro de 2026

Após a solicitação de remoção do DOC CENTER, a versão atual aceita somente Datasys e Thales. A interface, o processamento, a exportação e os testes foram adaptados; o relatório novo contém sete abas. A deduplicação Thales permanece ativa. O antigo XLSX de três fontes foi preservado, sem alteração, como histórico e não representa o escopo do executável atual.

- Testes Python: 10 aprovados.
- JavaScript: testes de conciliação e deduplicação Thales aprovados; `node --check` aprovado.
- Smoke Playwright: importação de Datasys + Thales, persistência após reload e relatório de sete abas aprovados com dados sintéticos; CBCF mockado.
- Build Windows: executável e instalador recompilados com sucesso.
- Esta etapa não reprocessou as planilhas reais no escopo novo; portanto, não há contagens ou relatório real Datasys + Thales atualizados.
- A nova compilação ainda não foi instalada/testada em uma VM limpa. CBCF real, PostgreSQL e operação central permanecem pendentes.

Artefatos atualizados:

- Executável: `dist/TelecelBoth/TelecelBoth.exe`
- Instalador: `dist/installer/TelecelBothSetup.exe`
- XLSX de três fontes anterior: `dist/conferencia-vendas-telecel-2026-12-09.xlsx` (preservado; histórico)

Os resultados detalhados abaixo pertencem à homologação anterior de três fontes e devem ser lidos como histórico, não como resultado da versão atual.

## Homologação anterior (três fontes) — histórico

## Conclusão

Foi integrada a conferência de três fontes, processadas localmente as planilhas recebidas, ampliados os testes, recompilados o aplicativo Windows e o instalador, e testadas instalação e desinstalação em uma pasta temporária. **A versão ainda não está homologada para produção.** CBCF real, PostgreSQL, inicialização da janela instalada e validação em máquina virtual continuam pendentes.

Base preservada: branch `main`, commit de referência `d63dca3`. As alterações desta etapa permanecem no worktree, sem commit. Os arquivos originais das planilhas não foram modificados; seus SHA-256 foram comparados antes e depois do processamento.

## Implementado

- Tela de conferência com importação Datasys, Thales e DOC CENTER.
- Leitura da aba de dados Datasys, de todas as abas Thales compatíveis e da aba `BASE DE VENDAS` do DOC CENTER.
- Cruzamento documental por Pedido/ID do pacote; protocolo/ordem Siebel como chave transacional prioritária e GSM como validação complementar.
- Classificações documentais originais preservadas. Status diferente de `LIBERADO`, ausência ou ambiguidade documental deixam a auditoria pendente, não reprovam comercialmente.
- Cópias Thales preservadas no relatório; divergências de dados entre registros com o mesmo pacote impedem aprovação automática e exigem revisão manual.
- Detalhes por fonte e exportação Excel com nove abas, inclusive documentação, duplicidades e registros exclusivos.
- Adicionado `INICIAR_BOTH.bat` para abrir o executável existente e evitar instâncias duplicadas do próprio `TelecelBoth.exe`.

## Processamento dos arquivos reais

| Fonte | Linhas lidas | Observação |
|---|---:|---|
| Datasys — `RelTotalAtivacoes (3).xls` | 8.323 | Arquivo original permaneceu inalterado |
| Thales — `Thales 01.11 a 08.12.26.xlsx` | 14.068 | Cinco abas de dados; 6.746 IDs de pacote únicos após deduplicação analítica |
| DOC CENTER — `11.DOC CENTER NOVEMBRO.xlsx` | 4.262 | Aba `BASE DE VENDAS` |

| Resultado da conferência | Quantidade |
|---|---:|
| Registros considerados | 14.730 |
| Vínculos Datasys/Thales sem divergência nos campos comparados | 331 |
| Divergências/validações Thales sinalizadas | 169 |
| Pendências ou revisão manual | 14.561 |
| Registros liberados neste processamento | 0 |
| Cópias/linhas com chave repetida preservadas | 7.340 |
| Exclusivos Datasys | 4.055 |
| Exclusivos Thales | 2.978 |
| Exclusivos DOC CENTER | 4 |

As 169 sinalizações foram: 141 status `red`, 18 `CPF_NOTFOUND`, 7 `CPF_NOTMATCH` e 3 `black`. São sinalizações dos dados/regra Thales e devem ser avaliadas conforme o procedimento comercial da Telecel; não representam resultado do CBCF. As 14.561 pendências incluem vínculos ausentes/ambíguos, evidência incompleta e consultas não homologadas. Nenhum resultado real do CBCF foi inventado.

O CBCF foi **mockado somente nos testes de interface**; o mock não devolveu contratos nem fidelizações. Portanto, estes números são uma fotografia da execução dos arquivos com CBCF não homologado, não uma aprovação operacional.

## Testes e evidências

- Python: 10 testes via `unittest discover` — aprovados.
- JavaScript: testes de conciliação e de três fontes — aprovados; `node --check script.js` aprovado.
- Smoke Playwright: três arquivos sintéticos, 4 resultados incluindo vínculo e fontes exclusivas, documento `FRAUDE` mantido pendente, restauração do histórico local após reabrir e exportação com nove abas — aprovado. CBCF explicitamente mockado.
- Planilhas reais: importação local, conferência e exportação Excel concluídas; SHA-256 dos três originais permaneceu inalterado.
- Relatório Excel: nove abas; contagens conferidas contra o resumo exportado.
- Agente local: `GET http://127.0.0.1:8765/health` retornou `{"ok":true,"service":"both-local-agent","version":"0.1.0"}` usando perfil temporário.
- Instalador Inno Setup: compilação concluída com sucesso.
- Instalação isolada em pasta temporária: executável e módulo `audit-three-source.js` instalados; atalho do menu Iniciar verificado apontando ao executável instalado; desinstalação removeu diretório e atalho sem resíduos.
- `git diff --check` aprovado.

**Limite do teste de inicialização:** a porta `127.0.0.1:8000` já estava ocupada por outro processo local. Para preservar o processo do usuário, ele não foi encerrado; assim, não foi possível abrir a janela do executável instalado nem comprovar a interface servida nessa porta nesta sessão. O teste temporário de instalação/desinstalação não equivale a uma máquina virtual limpa.

## Artefatos

- Executável: `dist/TelecelBoth/TelecelBoth.exe`
  SHA-256: `0768D2A874E4C244650F9EF5AE75406AA566EE706EE58E7E369C7C2908B6F56F`
- Instalador: `dist/installer/TelecelBothSetup.exe`
  SHA-256: `A5793C19222AA4F8C00BEA82AE109855A99454FD54BA79DB15703248D7CD45ED`
- Relatório real: `dist/conferencia-vendas-telecel-2026-12-09.xlsx`
  SHA-256: `145B51982A0239B97E66DD4E183CD20691832432801781064113252AE135EE3E`
- Atalho auxiliar: `INICIAR_BOTH.bat`

O relatório Excel contém dados comerciais das fontes e permanece somente no diretório local ignorado pelo Git; não deve ser enviado a repositórios públicos.

## Pendências para implantação

1. **CBCF:** operador com conta autorizada deve testar login manual, autenticação, busca de GSM, contratos correntes/encerrados, fidelizações, minimização, expiração da sessão e retomada. Não compartilhar cookies nem perfil.
2. **PostgreSQL:** Docker não está disponível neste ambiente. Migrações em PostgreSQL real, isolamento/persistência após reinicialização, backup e restauração não foram homologados; os testes de API existentes não substituem essa validação.
3. **Inicialização da janela:** repetir teste do executável instalado quando as portas locais estiverem livres e validar WebView2 no computador-alvo.
4. **Instalação limpa:** validar atualização e desinstalação em VM Windows limpa, incluindo atalhos, perfil do operador e resíduos.
5. **Servidor central:** configurar domínio/HTTPS, segredos, firewall, política de retenção e backup antes de acesso operacional. CBCF e seus cookies não devem ser enviados ao servidor central.
6. **Revisão operacional:** conferir os 169 casos Thales sinalizados e as 14.561 pendências com a equipe autorizada antes de qualquer decisão comercial.

Consulte [README.md](./README.md) para uso do aplicativo e procedimento de implantação do servidor. **O projeto não deve ser declarado 100% homologado nem implantado operacionalmente antes de concluir as validações externas acima.**
