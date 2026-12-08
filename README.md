<div align="center">

# Auditoria de Vendas TIM

**Plataforma de conferência e acompanhamento operacional do Grupo Telecel**

Uma experiência centralizada para visualizar divergências entre Datasys, Thalles e a validação de fidelização no CBCF.

[**Acessar demonstração visual**](https://hermes-ecaflip.github.io/auditoria-vendas-tim/)

<br>

![Status](https://img.shields.io/badge/status-frontend%20em%20desenvolvimento-ff5a1f)
![Interface](https://img.shields.io/badge/interface-responsiva-2f855a)
![Dados](https://img.shields.io/badge/dados-demonstrativos-64748b)
![License](https://img.shields.io/badge/licen%C3%A7a-a%20definir-lightgrey)

</div>

---

## Sobre o projeto

O **Auditoria de Vendas TIM** é um projeto independente criado para apoiar a rotina de conferência das vendas das lojas do Grupo Telecel.

A proposta é reunir em uma única interface as informações necessárias para identificar vendas ausentes, inconsistências cadastrais, divergências de produto e pendências de contrato ou fidelização. O objetivo é reduzir conferências manuais repetitivas e facilitar o acompanhamento por loja e vendedor.

> **Estado atual:** front-end com importação local de arquivos e cruzamento inicial no navegador. Os arquivos selecionados não são enviados a um servidor. A página pública não armazena os relatórios e não possui backend, login ou banco de dados. Os resultados dependem dos cabeçalhos identificados automaticamente e precisam ser validados com os relatórios oficiais antes de qualquer uso operacional.

## Demonstração

### [Abrir a página de apresentação](https://hermes-ecaflip.github.io/auditoria-vendas-tim/)

A demonstração foi preparada para desktop, tablet e dispositivos móveis.

## Fontes e responsabilidades

| Fonte | Papel na auditoria | Situação nesta versão |
|---|---|---|
| **Datasys** | Registro da venda no caixa, vendedor, loja, GSM, produto, IMEI e valores | Integração futura via relatório Excel |
| **Thalles** | Referência principal para o GSM e conferência de pacote, plano, IMEI e status do processo | Integração futura via CSV |
| **CBCF** | Consulta de fidelização do plano e/ou aparelho pelo GSM | Conferência manual, com registro futuro no sistema |

## Regras de negócio mapeadas

- O **GSM do Thalles é a referência** para comparação do número de telefone informado no Datasys.
- Quando houver aparelho, o **IMEI deve corresponder** entre as fontes.
- Quando houver contratação de plano, o **plano deve corresponder** entre as fontes.
- Uma venda presente no Datasys e ausente no Thalles deve ser sinalizada.
- Uma venda presente no Thalles e sem baixa no Datasys também deve ser sinalizada.
- O status **Green** no Thalles indica processo concluído sem erro ou fraude, mas não substitui a verificação de fidelização no CBCF.
- A fidelização do plano e do aparelho deve ser verificada conforme os itens da venda.
- Operações de **troca de chip** e **chip pré-pago** ficam fora da auditoria.
- A auditoria deve permitir acompanhamento por período, loja e vendedor, além do controle de correções.

### Operações contempladas no escopo

- Ativação de plano controle;
- Ativação pós-paga;
- Migração de pré para pré-controle;
- Migração de pré para pós-pago;
- Venda de aparelho e acessórios;
- Venda de plano junto com aparelho;
- Fibra.

## Funcionalidades planejadas

- [x] Estrutura inicial da interface responsiva;
- [x] Identidade visual alinhada ao Grupo Telecel;
- [x] Painel demonstrativo e filtros visuais;
- [x] Listagem demonstrativa de vendas e divergências;
- [ ] Importação e leitura real dos relatórios Datasys (.xls/.xlsx);
- [ ] Importação e leitura real do relatório Thalles (.csv);
- [ ] Motor de cruzamento e validação das regras;
- [ ] Registro manual das consultas CBCF;
- [ ] Acompanhamento de correções e histórico;
- [ ] Indicadores reais por loja e vendedor;
- [ ] Exportação de relatórios operacionais.

## Tecnologias

A primeira versão utiliza tecnologias web nativas:

- HTML5 semântico;
- CSS3 com layout responsivo;
- JavaScript;
- GitHub Pages para publicação da demonstração.

A estrutura foi pensada para evoluir com a integração de uma API e uma camada de persistência, sem misturar a apresentação visual com as regras de auditoria.

## Como testar a importação

1. Abra a [demonstração pública](https://hermes-ecaflip.github.io/auditoria-vendas-tim/).
2. Selecione o relatório completo do Datasys em formato `.xls` ou `.xlsx`.
3. Selecione o relatório completo do Thalles em formato `.csv`.
4. Clique em **Conferir vendas**.
5. Revise as divergências e selecione o resultado da consulta CBCF em cada venda que tenha plano ou aparelho.
6. Acompanhe os indicadores de erros, liberação e pendências. É possível exportar o resultado apresentado em CSV.

### Critérios do indicador de liberação

- A venda precisa ser localizada no cruzamento dos relatórios.
- GSM, IMEI (quando houver aparelho) e plano (quando houver contratação) precisam corresponder.
- O status **Green** deve estar confirmado no Thalles.
- Quando houver plano ou aparelho, o CBCF precisa ser marcado manualmente como **Fidelizado**.
- Uma consulta CBCF marcada como **Não fidelizado** conta como erro; uma consulta pendente não é liberada.

**Limite importante do cruzamento:** o sistema usa GSM como chave principal. Quando o GSM diverge, tenta reconhecer a mesma venda pelo IMEI. Se não houver IMEI nem outro identificador comum, não é possível afirmar com segurança que dois registros com números diferentes pertencem à mesma venda; nesses casos, eles aparecem como ausentes no relatório oposto. Os nomes das colunas são identificados automaticamente e ainda precisam ser validados para os layouts oficiais.

**Percentuais:** erro = registros com divergência ou não fidelizados ÷ total de registros auditados. Liberação = registros aprovados ÷ total de registros auditados. Pendências ficam fora das vendas liberadas. Como os dados são processados apenas no navegador, atualizar ou fechar a página limpa a sessão e exige importar os arquivos novamente.

## Executar localmente

Como esta versão é estática, basta clonar o repositório e abrir o arquivo `index.html` em um navegador.

```bash
git clone https://github.com/Hermes-Ecaflip/auditoria-vendas-tim.git
cd auditoria-vendas-tim
```

Também é possível utilizar a extensão Live Server do Visual Studio Code para visualizar a página durante o desenvolvimento.

## Privacidade e dados

A demonstração pública não deve conter dados reais de clientes, CPF, GSM, IMEI, contratos, credenciais ou relatórios internos. Utilize somente dados fictícios na página publicada.

As integrações futuras deverão considerar controle de acesso, proteção de credenciais, rastreabilidade e tratamento seguro dos dados comerciais e pessoais.

## Roadmap

1. Finalizar e validar a experiência visual com a operação.
2. Definir o mapeamento definitivo das colunas dos relatórios.
3. Implementar importação e normalização dos dados.
4. Desenvolver o cruzamento por GSM e as validações de plano/IMEI.
5. Integrar o fluxo de conferência manual do CBCF.
6. Implementar acompanhamento de pendências, correções e relatórios.

---

<div align="center">

**Grupo Telecel · Projeto independente de auditoria de vendas TIM**

*Front-end demonstrativo — integração funcional em desenvolvimento.*

</div>
