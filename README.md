# Aqualyse — protótipo acadêmico revisado

Protótipo acadêmico com frontend HTML/CSS/JavaScript, backend Node.js/Express e banco MySQL. O projeto simula a coleta de leituras de hidrômetros; não se conecta a uma API real nem a um hidrômetro físico.

Depois de extrair, abra no terminal a pasta que contém diretamente `package.json`, `server.js` e `gestao_agua.sql`. O ZIP deixa esses arquivos na raiz da pasta de destino. Se `npm.cmd install` mostrar `ENOENT` para `package.json`, o terminal está em outra pasta: entre na pasta extraída do projeto e confirme que `package.json` aparece antes de executar os comandos.

## Objetivo e principais funcionalidades

A plataforma centraliza o acompanhamento demonstrativo do consumo de água por empresa e unidade. Ela organiza leituras, metas, avisos e ações da equipe para facilitar a consulta do histórico e a investigação de variações. **Este é um projeto acadêmico para a matéria de Banco de Dados.** Os dados são fictícios e o sistema não se conecta a hidrômetros físicos nem a uma API real de abastecimento.

- **Consumo de água:** compara unidades e metas nos últimos seis meses. Clique em uma coluna do comparativo para abrir os registros diários do mês, consultar os avisos daquele período e ver possíveis causas para variações fora do padrão.
- **Alertas:** filtra os avisos por mês, ano e situação. A tela explica em linguagem simples a proximidade da meta, a meta mensal excedida e o pico de consumo.
- **Hidrômetros:** mostra exemplos visuais de hidrômetros convencionais e inteligentes e destaca onde costuma ficar o número de série.
- **Inspeções:** registra a investigação de um aviso, seu resultado e a resolução de problemas. Inclui orientações de segurança ampliadas e fáceis de consultar.
- **Tarefas:** atribui atividades, prazos e responsáveis e acompanha os resultados e o histórico da equipe.
- **Sobre:** explica o funcionamento da plataforma e dos avisos com cartões visuais e ícones.
- **Acessibilidade visual:** interfaces claras e escuras seguem a paleta Aqualyse, com textos ampliados, controles legíveis e conteúdo adaptável a telas menores.
- **Dados demonstrativos:** simula leituras e alertas para apoiar apresentações e atividades acadêmicas; nenhum aviso, por si só, confirma um vazamento.

## Modelo atualizado

- `alerta` registra apenas o evento de consumo e seu nível de prioridade.
- A tabela `ocorrencia` foi removida.
- `inspecao` se relaciona diretamente com `alerta` e mantém o histórico do que foi verificado e dos resultados.
- `tarefa` registra atividades manuais atribuídas a operadores por Administradores e Gestores.
- Cada tarefa exige um `resultado_esperado` no momento da atribuição; o operador informa o resultado da execução separadamente.
- `empresa` e `unidade` armazenam endereço em campos separados. Logradouro, número, bairro, cidade, Estado e CEP são obrigatórios; complemento é opcional. Estado oferece as 27 siglas brasileiras para busca e converte a digitação para maiúsculas. CEP tem máscara automática. `usuario_unidade` mantém apenas as chaves do vínculo, e `tarefa` obtém a empresa pela unidade.
- O cadastro da empresa cria também uma unidade principal com o nome e endereço já informados. Ela é um registro real, mas começa sem hidrômetro; o Administrador ou um Gestor associado pode adicionar o equipamento depois.
- Alertas permanecem como registros do evento. Eles passam ao histórico quando as inspeções relacionadas são concluídas e qualquer problema identificado está marcado como resolvido. Investigação e resolução ficam na inspeção.
- A configuração separa o alerta preventivo da meta do limite de aumento do consumo habitual (20% por padrão). A simulação não força alertas por contagem de leituras; variações demonstrativas só criam evento quando ultrapassam o limite da unidade.
- A página Consumo permite alternar entre m³ e litros, sem mudar o armazenamento. A página Sobre explica que os dados, leituras simuladas e notificações por e-mail são demonstrativos.
- Endereços de empresa e unidade usam listas de estados e municípios do IBGE quando disponíveis; o município pode ser digitado manualmente se o serviço estiver indisponível.

## Arquivos SQL

O arquivo **`gestao_agua.sql`** cria as tabelas e carrega dados fictícios de demonstração em um único script.

O script recria o schema `gestao_agua` e carrega dados fictícios de demonstração. Ele apaga as tabelas e os registros anteriores desse schema. As empresas de demonstração têm uma unidade principal cada, sem hidrômetro próprio.

Os dados do projeto são simulados. Para incorporar mudanças estruturais no banco, edite o schema principal `gestao_agua.sql` e recrie o banco demonstrativo com esse script; não é necessário manter migrações para compatibilidade com os dados descartáveis anteriores.

O modelo mantém os endereços em valores atômicos (1FN), a tabela de associação com chave composta sem atributos adicionais (2FN) e evita repetir `id_empresa` em relações onde a empresa é determinada pela unidade (3FN). Os cadastros incluídos são fictícios e usam telefones de demonstração; as senhas começam como marcadores não utilizáveis e `preparar-demo` grava uma senha demonstrativa como hash bcrypt para o login de Carlos.

## Como iniciar o projeto no Windows / PowerShell

Siga esta ordem dentro da pasta do projeto:

1. **Confira a configuração.** Altere o nome do arqquivo `.env.example`, para apenas `.env`, e coloque seu usuário e senha do MySQL

2. **Prepare o banco.** No MySQL Workbench, abra e execute `gestao_agua.sql`. Esse script recria o banco demonstrativo `gestao_agua` e apaga os dados anteriores desse banco.

3. **Instale as dependências.** Abra o terminal dentro da pasta do projeto e rode:

   ```powershell
   npm.cmd install
   ```

4. **Prepare os acessos de demonstração:**

   ```powershell
   npm.cmd run preparar-demo
   ```

5. **Inicie a plataforma:**

   ```powershell
   npm.cmd start
   ```

6. Abra `http://localhost:3000` no navegador.


### Login de demonstração

Depois de executar `npm.cmd run preparar-demo` com os dados de demonstração importados:

- **Administrador (Carlos Mendes):** `carlos.mendes@email.com`
- **Gestor (Fernanda Lopes):** `fernanda.lopes@email.com`
- **Operador (Rafael Souza):** `rafael.souza@email.com`
- **Senha dos três perfis:** `AguaDemo123!`

O comando prepara as senhas dos três usuários ativos da empresa do Carlos. Ele só substitui os marcadores fictícios do SQL; senhas já configuradas são preservadas. Essas credenciais são apenas para a base fictícia local. Não use a senha em contas reais.

## Como testar

- Em **Alertas**, consulte os eventos de consumo e sua prioridade. Os alertas registram eventos; a investigação é acompanhada em Inspeções.
- Em **Inspeções**, Admin/Gestor pode selecionar um alerta, atribuir um operador e registrar atividade, resultado e se foi encontrado um problema. A investigação e a situação do problema ficam registradas na inspeção. Um problema encontrado só é considerado resolvido quando isso é informado explicitamente.
- Em **Tarefas**, Admin/Gestor pode atribuir atividades manuais a operadores da unidade; o operador atualiza o andamento e registra o resultado. Tarefas concluídas ou canceladas saem da lista principal e ficam disponíveis em **Mostrar histórico de tarefas**. O acesso respeita as unidades vinculadas; o Operador visualiza somente tarefas atribuídas a ele.
- Nas telas de **Tarefas** e **Inspeções**, a data e o horário são informados em campos separados e salvos juntos no campo de data/hora já existente no banco.
- Gestores visualizam somente as unidades associadas ao seu usuário. Também podem cadastrar hidrômetros, criar/editar metas mensais e executar a simulação de consumo apenas nas unidades vinculadas e selecionadas. A aba Empresa e o cadastro de usuários permanecem exclusivos do Administrador.
- Operadores não visualizam as abas Empresa, Consumo de água e Metas mensais. Permanecem com acesso à Visão geral, Unidades, Hidrômetros, Alertas, Inspeções e Tarefas; na Visão geral, um gráfico agrupa os alertas de pico por horário dos últimos 30 dias para facilitar a observação de recorrências. Como as leituras são simuladas, esses padrões são apenas demonstrativos e não comprovam defeitos reais.
- Alertas podem receber inspeções relacionadas; tarefas continuam independentes e são criadas manualmente pelo Gestor. Inspeções encerradas com problema ainda pendente mantêm o alerta em acompanhamento. Pico, proximidade da meta e meta excedida são eventos diferentes; a leitura individual também é apresentada separada do consumo mensal acumulado.
- A aba **Metas mensais** permite definir, por unidade, o percentual de alerta preventivo (80% inicialmente) e uma tarifa fictícia. Em 100% da meta é registrado o alerta de meta excedida; picos continuam sendo calculados separadamente.
- A aba **Histórico de consumo** reúne contas demonstrativas, permite cadastrar referências manualmente e apresenta média, maior/menor mês, comparação e recomendações. `valor_conta` continua preservado como dado informado para a conta; não há projeção de custo com tarifa fictícia.
- O formulário de hidrômetro pede nome fácil de reconhecer e unidade. Série, modelo e outros detalhes técnicos ficam fora do fluxo de cadastro.
- Em **Consumo de água**, selecione uma ou mais unidades e escolha o mês consultado. O gráfico principal compara o consumo e a meta do mês escolhido; outro gráfico compara o total das unidades selecionadas nos seis meses até o mês escolhido. Clique novamente em uma unidade para removê-la do comparativo.
- Para simular leituras no navegador, o Administrador ou o Gestor abre **Consumo de água** e inicia a simulação. O Administrador simula os hidrômetros ativos da empresa; o Gestor simula somente as unidades vinculadas que estiverem selecionadas. Uma leitura é gerada a cada oito segundos no ritmo normal e representa um intervalo de consumo simulado. Os valores variam suavemente conforme o histórico e o horário. Quando o hidrômetro ainda não tem histórico positivo, ou possui somente leituras zeradas, o simulador usa uma referência inicial para conseguir registrar a primeira leitura. Alertas de pico intencional são classificados como risco alto; quando a meta mensal é ultrapassada, o alerta é crítico. Use **Pausar simulação** para interromper.


## Observações técnicas

- O cadastro público cria a empresa, sua unidade principal e o primeiro usuário `Admin_Empresa`; depois, só esse perfil pode cadastrar outros usuários da própria empresa.
- Gestores e Operadores visualizam apenas as unidades às quais foram associados. Os operadores disponíveis para atribuição precisam estar ativos e vinculados à unidade da inspeção.
- O nome de cada usuário aceita somente letras e espaços. A validação é aplicada no cadastro inicial, no cadastro de usuários e na edição, tanto na interface quanto no servidor. Na seleção de unidades permitidas, o comando para selecionar todas fica visualmente separado da lista de unidades.
- A data de instalação de hidrômetros não pode ser posterior à data atual; a regra é validada no formulário e também no servidor.
- A área **Configurações** permite alternar entre tema claro e escuro. A preferência fica salva no navegador.
- No celular, a navegação e a seleção de unidades do gráfico preservam a posição horizontal ao trocar de tela ou atualizar o comparativo. Gráficos e tabelas largos podem ser rolados horizontalmente; a atualização automática preserva a posição da rolagem. Os formulários se adaptam a telas menores.
- A senha dos usuários é armazenada com hash bcrypt na coluna `usuario.senha_hash`. Alterações dos dados da empresa e edições/exclusões de unidades, usuários e metas exigem nova confirmação da senha do usuário conectado. O código e o CNPJ da empresa ficam mascarados na tela e só são revelados após autenticação.
- Leituras de consumo são mantidas como histórico e não são editáveis pela interface.
- O protótipo é voltado para aprendizagem e demonstração local, não para publicação direta na internet. Antes de uso real, seriam necessários controles adicionais de autenticação, armazenamento persistente de sessão, proteção contra CSRF, recuperação de senha e logs.

## Estrutura do banco

As tabelas incluem `empresa`, `usuario`, `unidade`, `usuario_unidade`, `hidrometro`, `registro_consumo`, `meta_consumo`, `alerta`, `inspecao`, `tarefa`, `configuracao_unidade`, `fornecimento_unidade` e `historico_consumo`. Consumo faturado permanece separado dos valores de conta (`valor_conta`); não existe tarifa projetada por m³. `acao_corretiva` não existe neste schema e não tem referências no código atual. Inspeções e tarefas permanecem independentes conforme seus objetivos.
