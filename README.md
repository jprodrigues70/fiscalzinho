<p align="center">
  <img src="src-tauri/icons/icon.png" width="112" height="112" alt="Fiscalzinho">
</p>

<h1 align="center">Fiscalzinho</h1>

<p align="center">
  <strong>Você cuida do código. O Fiscalzinho fica de olho no resto.</strong>
</p>

<p align="center">
  Um pequeno companheiro de desktop para acompanhar o GitLab e o GitHub<br>
  e descobrir o que precisa da sua atenção, sem interromper seu trabalho.
</p>

<p align="center">
  <a href="https://github.com/jprodrigues70/fiscalzinho/releases/latest"><img alt="Baixar Fiscalzinho" src="https://img.shields.io/badge/Baixar%20Fiscalzinho-171717?style=for-the-badge&logo=github&logoColor=white"></a>
</p>

<p align="center">
  <a href="#baixar">Instalação</a> ·
  <a href="#o-que-ele-faz">Recursos</a> ·
  <a href="#conectar-suas-contas">Configuração</a> ·
  <a href="#experimentar-sem-conta">Experimentar</a>
</p>

<!-- Insira aqui um GIF curto do widget real: recolhido → pendência → painel → ação.
<p align="center">
  <img src="docs/media/fiscalzinho-demo.gif" alt="Fiscalzinho mostrando uma pendência e abrindo o painel" width="760">
</p>
-->

## Menos abas. Menos pendências esquecidas

Você está concentrado em uma implementação. Enquanto isso, alguém solicita sua revisão, um job falha, uma issue está prestes a vencer. Para descobrir tudo isso, você precisa interromper o que está fazendo e voltar ao GitLab ou ao GitHub.

O Fiscalzinho faz esse acompanhamento por você.

Ele fica discretamente no desktop, em um widget flutuante e animado, mostrando quantos itens precisam da sua atenção. Quando quiser saber mais, abra o painel: suas revisões, issues, pipelines e notificações estão ali, em um só lugar.

**Não é mais um lugar para gerenciar seus projetos. É uma maneira de descobrir quando você precisa agir.**

Acompanhe repositórios do GitHub e múltiplas instâncias do GitLab na mesma janela, sem precisar de um servidor próprio para rodar o Fiscalzinho.

## O que ele faz

| | Recurso |
| --- | --- |
| 🔎 | **Saiba quem está esperando por você.** Acompanhe MRs e PRs, pedidos de revisão e solicitações de mudanças. Separe seus itens dos de outras pessoas, filtre rascunhos, pesquise e copie branches diretamente dos cards. |
| ⚡ | **Descubra o que falhou.** Inspecione jobs do GitLab por etapa e checks e status do commit atual dos PRs do GitHub, sem precisar abrir várias abas. |
| 🔄 | **Continue acompanhando depois do merge.** No GitLab, o Fiscalzinho monitora pipelines na branch de destino, inclusive após reiniciar o aplicativo. |
| 📅 | **Não perca prazos.** Veja issues atribuídas a você, com destaque para vencidas e aquelas que vencem em até três dias corridos, incluindo hoje. |
| 🔔 | **Receba apenas os avisos que escolher.** Personalize eventos, filtre notificações não lidas e, no Windows, abra o item correspondente diretamente pela notificação do sistema. |
| ✅ | **Resolva pequenas pendências sem sair do painel.** No GitLab, solicite nova revisão, feche issues, abra discussões sobre conflitos ou confirme merges elegíveis. |
| 🎨 | **Deixe o Fiscalzinho com a sua cara.** Mova o widget, redimensione o painel, pause o monitoramento pela bandeja e personalize cores e tipografia com prévia ao vivo e temas compartilháveis. |

## Da pendência à ação, com o Codex

Encontrar um problema é só o começo. O Fiscalzinho também prepara o próximo passo.

Com a integração ao **Codex Desktop**, você pode abrir um chat com um pedido contextualizado para:

- revisar um merge request do GitLab;
- implementar uma issue do GitLab;
- investigar um job com falha no GitLab.

Você pode personalizar o pedido de revisão em **Configurações → Codex**. Para trabalhar com itens privados, o Codex precisa ter acesso ao conteúdo correspondente.

<!-- Uma captura real ou GIF da integração com o Codex pode entrar aqui. -->

## Baixar

Escolha seu sistema e comece a usar o Fiscalzinho.

| Sistema | Download | Instalação |
| --- | --- | --- |
| **Windows x64** | [Instalador `.exe` — v0.18.1][windows] | Execute o instalador. |
| **Debian, Ubuntu e Linux Mint (x86-64)** | [Pacote `.deb` — v0.18.1][linux] | Abra o arquivo no instalador de pacotes. |
| **macOS Apple Silicon (arm64)** | [Prévia `.dmg`][macos-arm] | Extraia o ZIP, abra o `.dmg` e arraste o app para **Aplicativos**. |
| **macOS Intel (x86_64)** | [Prévia `.dmg`][macos-intel] | Extraia o ZIP, abra o `.dmg` e arraste o app para **Aplicativos**. |

[Versão estável mais recente][latest] · [Histórico de versões][releases] · [Prévias para macOS][macos-workflow]

<details>
<summary>Compatibilidade e atualizações</summary>

**Linux:** as bases de compatibilidade são Debian 12, Ubuntu 22.04 e Linux Mint 21. Se preferir instalar pelo terminal, rode na pasta do download:

```bash
sudo apt install ./Fiscalzinho_0.18.1_amd64.deb
```

**macOS:** as builds ainda são prévias. Entre no GitHub para baixar o artefato. Elas usam assinatura ad hoc e a primeira abertura pode pedir confirmação em **Privacidade e Segurança**. Para atualizar, baixe um novo instalador na [lista de execuções do workflow][macos-workflow].

**Windows e Linux:** o Fiscalzinho verifica novas versões ao abrir e a cada hora. Também é possível verificar manualmente em **Configurações → Sobre → Buscar atualizações**. No Windows, clique em **Atualizar agora**. No Linux, **Baixar pacote .deb** abre a página da versão.

Quem utiliza a v0.14.0 ou anterior precisa instalar uma vez pelo [GitHub Releases][latest].

</details>

## Conectar suas contas

Abra **Configurações → Conexões**, adicione suas contas e escolha o que deseja acompanhar.

| Serviço | Configuração |
| --- | --- |
| **GitLab** | URL base da instância e token pessoal com escopo `read_api`. Opcionalmente, limite a consulta por URLs ou IDs de projetos e grupos separados por vírgula. Grupos incluem subgrupos. |
| **GitHub** | Repositórios no formato `dono/repositório`, separados por vírgula, e token pessoal restrito a esses repositórios, com leitura de **Pull requests**, **Issues**, **Checks** e **Commit statuses**. |

Em cada conexão, preencha **Labels para acompanhar** com os nomes separados por vírgulas. Itens abertos com qualquer uma dessas labels ficam sinalizados, mesmo sem sua participação. Abra o menu de três pontos ao lado da busca para filtrar por uma ou mais delas ou para adicionar labels seguidas em cada conexão. Use a engrenagem ao lado da lista para editar ou remover uma label seguida.

### Suas credenciais ficam no seu computador

Os tokens são armazenados no cofre de credenciais do sistema operacional. Para começar a monitorar, bastam permissões de leitura.

As ações de escrita no GitLab exigem escopo `api` e as permissões correspondentes. No GitHub, as ações de escrita são realizadas pelo navegador, acessível pelo botão de link de cada item.

Em **Configurações → Verificação automática**, personalize a frequência de consulta (padrão de cinco minutos, mínimo de 30 segundos). Em **Configurações → Notificações**, configure separadamente os eventos de pipelines de MRs e pós-merge.

## Experimentar sem conta

Quer conhecer a interface antes de conectar seus repositórios? O Fiscalzinho oferece um modo de demonstração com dados fictícios, sem precisar de um token.

Com Node.js 22.12 ou superior, rode no PowerShell, na pasta do projeto:

```powershell
npm ci
$env:VITE_USE_MOCK_GITLAB = 'true'
npm run dev
```

Abra [localhost:1420](http://127.0.0.1:1420) para explorar a interface. Com os pré-requisitos do Tauri instalados, use `npm run tauri dev` com a mesma variável para experimentar a versão desktop.

<details>
<summary>Desenvolver e publicar</summary>

### Desenvolvimento

O Fiscalzinho usa **Tauri, React e TypeScript**.

No Windows, instale Rust estável com a toolchain MSVC, Visual Studio Build Tools com **Desenvolvimento para desktop com C++** e WebView2. Consulte os [pré-requisitos do Tauri][tauri] para detalhes por plataforma.

| Comando | Resultado |
| --- | --- |
| `npm ci` | Instala as dependências. |
| `npm run tauri dev` | Inicia o app desktop em desenvolvimento. |
| `npm test` | Executa os testes. |
| `npm run build` | Verifica os tipos e compila o frontend. |
| `npm run tauri build` | Gera o instalador NSIS no Windows. |

As regras de pendências ficam em [`src/rules`](src/rules), os clientes dos serviços em [`src/services`](src/services) e a integração com o desktop em [`src-tauri`](src-tauri).

### Publicação

Escreva as mudanças da nova versão em `release-notes/vX.Y.Z.md`, junto do commit da tag. O workflow usa esse texto no GitHub Releases e o Fiscalzinho mostra as notas da versão instalada em **Configurações → Sobre**. Sem um arquivo para a tag, o GitHub gera as notas automaticamente.

Atualize a versão em `package.json`, `package-lock.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml` e `src-tauri/Cargo.lock`. Faça o commit e envie uma tag no formato `vMAJOR.MINOR.PATCH`.

O [workflow de publicação](.github/workflows/release.yml) executa os testes e publica os instaladores de Windows e Linux, suas assinaturas e o manifesto de atualização. A tag também dispara as prévias para macOS.

A publicação usa o secret `TAURI_SIGNING_PRIVATE_KEY` e aceita `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. Mantenha uma cópia segura da chave privada para que as instalações existentes continuem validando as próximas versões.

</details>

## O Fiscalzinho também pode melhorar com você

Encontrou um problema, sentiu falta de alguma coisa ou tem uma ideia para tornar sua rotina de desenvolvimento mais tranquila? [Abra uma issue][issues].

Se o Fiscalzinho facilitou seu trabalho, considere dar uma estrela ao repositório ou apresentá-lo a outro desenvolvedor. Isso ajuda o projeto a chegar a mais pessoas.

<p align="center">
  <strong>Volte para o código. Deixe o Fiscalzinho de olho nas pendências.</strong>
</p>

[windows]: https://github.com/jprodrigues70/fiscalzinho/releases/download/v0.18.1/Fiscalzinho_0.18.1_x64-setup.exe
[linux]: https://github.com/jprodrigues70/fiscalzinho/releases/download/v0.18.1/Fiscalzinho_0.18.1_amd64.deb
[latest]: https://github.com/jprodrigues70/fiscalzinho/releases/latest
[releases]: https://github.com/jprodrigues70/fiscalzinho/releases
[macos-arm]: https://github.com/jprodrigues70/fiscalzinho/actions/runs/47522565999/artifacts/15933774051
[macos-intel]: https://github.com/jprodrigues70/fiscalzinho/actions/runs/47522565999/artifacts/15933014193
[macos-workflow]: https://github.com/jprodrigues70/fiscalzinho/actions/workflows/macos-preview.yml
[issues]: https://github.com/jprodrigues70/fiscalzinho/issues
[tauri]: https://v2.tauri.app/start/prerequisites/
