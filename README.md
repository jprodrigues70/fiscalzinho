# Fiscalzinho

**Um pequeno companheiro de desktop que fica de olho no que precisa da sua atenção no GitLab.**

Você não deveria precisar manter várias abas do GitLab abertas só para descobrir se alguém está esperando sua revisão, se um pipeline falhou ou se uma issue está prestes a vencer.

O Fiscalzinho traz essas informações para o desktop. Um widget compacto e flutuante mostra quantos itens precisam de você. Expanda o painel para entender o que aconteceu, abrir o item correspondente ou agir sem perder o fio do seu trabalho.

**Menos troca de contexto. Menos revisões esquecidas. Mais tempo para desenvolver.**

## O que ele faz

- **Merge requests:** acompanhe seus MRs e os de outras pessoas, identifique revisões pendentes e mudanças solicitadas e alterne entre MRs prontos e rascunhos.
- **Issues:** acompanhe o trabalho atribuído a você e seus prazos. Issues com vencimento em até três dias corridos, incluindo hoje, são consideradas próximas do prazo.
- **Pipelines:** inspecione jobs por etapa, acompanhe mudanças de status e continue monitorando pipelines da branch de destino após o merge, mesmo depois de reiniciar o aplicativo.
- **Múltiplas instâncias do GitLab:** monitore várias conexões em um só lugar, com filtros opcionais por projeto e grupo.
- **Notificações no desktop:** receba notificações configuráveis do Windows e consulte eventos em uma central de avisos.
- **Ações rápidas:** solicite novas revisões, feche issues ou confirme merges elegíveis diretamente no painel, respeitando as permissões do GitLab.
- **Codex Desktop:** inicie uma revisão, implementação ou investigação de pipeline com o contexto relevante já preparado.

O Fiscalzinho foi pensado para complementar o GitLab, não substituí-lo. O widget destaca o trabalho que precisa de atenção; o painel expandido também apresenta MRs e issues abertos dentro do escopo monitorado.

<!-- Adicionar um screenshot real ou GIF curto do widget recolhido e do painel expandido quando disponível. -->

## Monitorar repositórios do GitHub

Em **Configurações → Conexões**, adicione uma conexão, escolha **GitHub** e informe os repositórios no formato `dono/repositório`. Use um token pessoal de acesso restrito a esses repositórios, com permissões de leitura **Pull requests**, **Issues**, **Checks** e **Commit statuses**. O token fica no cofre do sistema.

Os PRs abertos, as issues e os checks do commit atual de cada PR aparecem junto dos itens do GitLab. O filtro de origem alterna entre os serviços quando ambos estão configurados. Os avisos de PRs e checks usam as mesmas preferências de verificação e notificações. Para ações de escrita no GitHub, abra o item pelo botão de link.

## Publicar uma versão para Windows e Linux

1. Atualize a versão em `package.json`, `package-lock.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml` e `src-tauri/Cargo.lock`.
2. Faça o commit dessas mudanças e envie a tag correspondente, como `v0.15.0`.
3. O workflow **Publicar Fiscalzinho** valida a versão, executa os testes e publica o instalador Windows x64, o pacote Debian amd64, as assinaturas e o manifesto no GitHub Releases.

O workflow usa o secret de repositório `TAURI_SIGNING_PRIVATE_KEY` e aceita o secret opcional `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. Guarde uma cópia segura da chave privada usada na primeira publicação. As instalações existentes verificam as próximas versões com a chave pública já embutida no app.

O Fiscalzinho verifica novas versões ao abrir e a cada hora. No Windows, instale pelo botão **Atualizar agora**. No Linux, **Baixar pacote .deb** abre a versão mais recente para instalar pelo gerenciador de pacotes. Quem usa a versão 0.14.0 ou anterior precisa instalar uma vez pelo [GitHub Releases](https://github.com/jprodrigues70/fiscalzinho/releases/latest).

## Instalar no Debian, Ubuntu e Linux Mint

Baixe o arquivo `_amd64.deb` do [GitHub Releases](https://github.com/jprodrigues70/fiscalzinho/releases/latest) e abra-o no instalador de pacotes da distribuição. No terminal, use `sudo apt install ./Fiscalzinho_<versão>_amd64.deb` com o nome do arquivo baixado. As bases de compatibilidade são Debian 12, Ubuntu 22.04 e Linux Mint 21, em máquinas x86-64.

## Testar no macOS

O workflow [Gerar prévia para macOS](https://github.com/jprodrigues70/fiscalzinho/actions/workflows/macos-preview.yml) gera dois arquivos `.dmg` a cada tag de versão e aceita execução manual. Baixe o artefato `arm64` para Apple Silicon ou `x86_64` para Intel. Abra a imagem e arraste o Fiscalzinho para Aplicativos.

As prévias usam assinatura ad hoc e ficam nos artefatos do GitHub Actions. O macOS pode exigir confirmação em Privacidade e Segurança na primeira abertura. Para testar outra versão, baixe o novo instalador.

O Fiscalzinho é um pequeno companheiro de desktop que mostra quando algo no GitLab precisa da sua atenção. O contador expande para uma lista de revisões pendentes, mudanças em seus MRs, pipelines com falha e issues atribuídas com prazo próximo ou vencido.

O painel tem três abas, **Meus MRs**, **MRs de outros** e **Issues**, cada uma com seu próprio contador de ações.

Nos MRs, **Revisar no Codex** abre um chat local no Codex Desktop com o pedido de revisão preenchido. Envie o pedido no Codex quando estiver pronto. Para MRs privados, o Codex precisa ter acesso ao projeto ou ao diff.

Edite o pedido em **Configurações → Mensagem de revisão no Codex**. Use `{{mr_iid}}` para o número do MR e `{{mr_url}}` para o link. Nas issues, **Resolver com Codex** preenche um pedido de implementação com o link da issue.

Os cards dos MRs mostram o pipeline do commit atual como uma sequência de indicadores conectados, um por job. Selecione um indicador para abrir a lista por etapa com aquele job destacado. Os detalhes abrem no GitLab quando há um link disponível.

Os cards mostram a miniatura ou as iniciais do autor. Passe o mouse ou use Tab para consultar o nome.

```text
      ···            Fiscalzinho                 − ×
       3             Precisa de você
    Crítico          MR !804 · O último pipeline falhou [Abrir]
```

## Executar no Windows

Instale Node.js 22.12+, Rust estável com a toolchain MSVC, Visual Studio Build Tools com **Desenvolvimento para desktop com C++** e o WebView2. [Pré-requisitos do Tauri](https://v2.tauri.app/start/prerequisites/)

```powershell
npm ci
npm run tauri dev
```

Para experimentar com dados fictícios, defina `$env:VITE_USE_MOCK_GITLAB = 'true'` antes de iniciar. Para testar somente a interface de demonstração no navegador, use `npm run dev` com a mesma variável. Execute `npm test` para testar as regras, `npm run build` para compilar o frontend ou `npm run tauri build` para gerar o instalador NSIS no Windows.

## Configuração

Em **Configurações → Conexões**, cadastre uma conexão GitLab por URL base, cada uma com seu token pessoal de escopo `read_api`. Nos campos **Projetos** e **Grupos**, cole as URLs das páginas iniciais ou informe os IDs numéricos. Separe as entradas por vírgulas. Os filtros de grupo incluem os subgrupos. Com os campos vazios, o Fiscalzinho consulta todos os projetos acessíveis naquela instância. Os tokens ficam no cofre de credenciais do sistema.

O painel reúne as pendências de todas as conexões e permite filtrar por instância. A configuração de uma única instância continua disponível após atualizar.

O painel começa em **MRs de outros**, com o filtro **Ready**. Use **Draft** para rascunhos, **Todos** para combinar os dois estados e a busca para localizar itens por título, número, projeto ou pessoa. As abas incluem MRs abertos e issues abertas dentro do escopo monitorado. O contador do widget continua contando as pendências.

Clique em **Fechar issue** para fechar uma issue no GitLab. O avatar de um revisor associado solicita uma nova revisão ao ser acionado. Essas ações precisam de um token com escopo `api` e da permissão correspondente na instância.

O check ao lado do autor abre a confirmação de merge. Ele é habilitado quando o GitLab permite o merge, os revisores terminaram e não há tarefas, discussões ou pipelines pendentes. O Fiscalzinho revalida o MR e o commit antes de enviar o merge com um token de escopo `api`.

O Fiscalzinho usa as notificações do Windows para mudanças em MRs e issues monitorados e para transições de status dos pipelines. A primeira consulta estabelece a lista de referência. Depois de um merge, o pipeline é procurado pelo commit e pela branch de destino, como `master` ou `main`, mesmo após o MR sair da lista. Acompanhamentos pendentes sobrevivem a reinícios e duram até o primeiro sucesso ou sete dias. Pausar o monitoramento também pausa as notificações.

Em **Configurações → Verificação automática**, ajuste o intervalo entre consultas em segundos. O padrão é 300 segundos e o mínimo é 30.

O botão **Notificações** abre a central de avisos com filtro de não lidos e atalhos para MRs, issues e pipelines. No Windows, clique no aviso ou use **Abrir MR**, **Abrir issue** ou **Abrir pipeline** para abrir o item no navegador.

Em **Configurações → Notificações**, escolha quais eventos geram avisos no Windows e na central. Os eventos de pipeline do MR e pós-merge têm controles separados. Os eventos estão ativos por padrão. O botão **Testar notificação** envia um exemplo interativo.

Mudanças no mesmo pipeline atualizam o aviso existente. Falhas de pipeline, revisões que precisam de você e issues vencidas podem aparecer como banners. As demais atualizações ficam na central e no histórico do Windows.

Em um job que falhou, **Investigar com Codex** abre uma conversa com o job, a etapa, o pipeline, o MR e a branch e o commit quando o GitLab os fornece. Use **Ver jobs** em avisos de pipeline para inspecionar a execução exata, inclusive após o merge.

Use **Ctrl+Alt+F** para abrir ou recolher o painel. No painel, use **Tab** para chegar à lista, **↑** e **↓** para navegar entre os itens e **Enter** para abrir o item focado no GitLab.

Arraste o canto inferior direito para redimensionar o painel aberto. Ao recolher, o widget retorna à posição em que estava. O tamanho escolhido é mantido enquanto o aplicativo estiver rodando.

Arraste pelas reticências para posicionar o widget. O botão × oculta a janela. Na bandeja é possível exibir o Fiscalzinho, atualizar, pausar por uma hora, abrir as configurações ou sair. Prazo próximo significa até três dias corridos, incluindo hoje.

## Código

React apresenta os `ActionItem` calculados pela engine em `src/rules`. O cliente em `src/services/gitlab` pagina a API oficial e converte as respostas para o domínio. O detalhe do MR fornece o pipeline principal e os sinais de mudanças solicitadas ou discussões bloqueantes. Os sinais de revisão disponíveis variam por versão e edição do GitLab. O código em `src-tauri` cuida da bandeja, do cofre, do transporte HTTP e da integração com o navegador padrão.

