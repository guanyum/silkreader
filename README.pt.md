# Silk Reader

**Saia da bolha. Leia com a suavidade da seda.**

[English](README.md) · [简体中文](README.zh-CN.md) · [日本語](README.ja.md) · [Español](README.es.md) · [العربية](README.ar.md) · **[Português](README.pt.md)** · [हिन्दी](README.hi.md) · [Bahasa Indonesia](README.id.md) · [Tiếng Việt](README.vi.md) · [ไทย](README.th.md) · [한국어](README.ko.md) · [Türkçe](README.tr.md) · [فارسی](README.fa.md) · [Français](README.fr.md) · [Deutsch](README.de.md)

O Silk Reader é um leitor que você hospeda no seu próprio equipamento. Assine perfis do X, canais do YouTube e podcasts do Xiaoyuzhou. O Silk verifica periodicamente se há novidades.

https://github.com/user-attachments/assets/b0d1e97e-9509-4661-8b03-1f695f581b32

[▶ Ver demonstração em inglês · 2 min](assets/demo.en.mp4)

- **Comece pelos posts com as melhores notas.** Filtre os posts não lidos das últimas 24 horas, selecione as notas de 6 a 10 e ordene da maior para a menor. Conforme você percorre a linha do tempo, o Silk marca os posts como lidos para evitar repetições.
- **Escolha por categoria.** A caminho do trabalho, escolha “IA” para acompanhar as últimas notícias no X. Na academia, mude para “Finanças” para assistir a vídeos longos do YouTube.
- **Acompanhe as conversas.** Mude para “Citações” para ler o post original e as respostas em conjunto. Traduza o texto no próprio post e tire dúvidas com a IA.
- **Guarde para depois.** Se não der para assistir a um vídeo agora, adicione-o a “Ler depois”. Você também pode buscar artigos por palavra-chave em “Salvos”.

**A interface e a tradução oferecem 15 idiomas.** Você pode escolher cada um separadamente. Na primeira instalação, o Silk usa o idioma do navegador quando disponível. Caso contrário, usa o inglês. Depois, você pode alterar essas opções em “Ajustes → Sistema”.

<details>
<summary>Ver todos os idiomas disponíveis</summary>

Chinês simplificado, inglês, japonês, coreano, francês, alemão, espanhol, português, árabe, persa, turco, hindi, indonésio, vietnamita e tailandês.

</details>

![Linha do tempo no computador com filtros de leitura, nota e data, além das categorias à esquerda](assets/desktop.en.png)

<details>
<summary>Ver a linha do tempo no celular (as duas capturas usam dados de exemplo)</summary>

<img src="assets/mobile.en.png" width="340" alt="Linha do tempo em uma coluna e filtro por categoria no celular">

</details>

## Arquitetura

![Os coletores do X, do YouTube e do Xiaoyuzhou enviam as novidades ao Silk Server, que as reúne em uma única linha do tempo no navegador. Eles podem rodar na mesma máquina do servidor ou em outras máquinas, inclusive em locais diferentes.](assets/architecture.svg)

Cada coletor consulta a respectiva plataforma. O servidor salva os posts e o status de leitura no SQLite. Você pode escolher modelos diferentes para classificar, dar notas, traduzir e responder a perguntas. Ao reproduzir áudio ou vídeo, o navegador acessa o serviço de mídia.

## Instalação

Primeiro, inicie o **Silk Server**. No navegador, crie uma instância e baixe a configuração. Por fim, use esse arquivo para iniciar o **coletor**. Para começar a ler, basta conectar uma plataforma.

![Depois de iniciar o servidor, conecte um modelo, confirme as categorias e adicione uma instância. Inicie o coletor na mesma máquina ou em outra. Quando ele estiver online, adicione assinaturas e inicie a primeira coleta.](assets/install.svg)

Você precisa do Node.js 24 e de um shell POSIX. Pode usar uma assinatura do ChatGPT ou a API oficial da OpenAI ou da DeepSeek. As plataformas e os provedores de modelos podem cobrar pelo uso. Antes de instalar, leia a seção “Dados e privacidade” e o [aviso de privacidade](PRIVACY.md).

<details>
<summary>Copiar as instruções de instalação para o assistente de programação</summary>

> Baixe o pacote oficial do Silk Reader na página Releases de https://github.com/guanyum/silkreader e verifique o hash SHA-256. Se não houver uma versão oficial, pare e me avise. Preserve os dados existentes e inicie o servidor apenas localmente. Informe o endereço de configuração inicial e aguarde até que eu verifique o modelo, confirme as categorias, crie a instância e baixe a configuração. Inicie o coletor na máquina que eu escolher e me ajude a verificar se a instância está online e a conferir o resultado da primeira coleta. Eu mesmo vou informar as chaves e os dados de autorização.

</details>

### Inicie o servidor

Baixe [Silk Reader v0.9.0 · silkreader-0.9.0.tar.gz](https://github.com/guanyum/silkreader/releases/download/v0.9.0/silkreader-0.9.0.tar.gz) e compare o hash SHA-256 do arquivo com o da [página de versões](https://github.com/guanyum/silkreader/releases). O pacote inclui os três coletores e as dependências necessárias para executá-los.

Na pasta de downloads, execute os comandos abaixo.

```sh
tar -xzf silkreader-0.9.0.tar.gz
cd silkreader-0.9.0
./start.sh
```

Mantenha o terminal aberto. No navegador da mesma máquina, abra o endereço exibido no terminal. Por padrão, é `http://127.0.0.1:3000`. O assistente de configuração inicial não exige login. Não o exponha diretamente à internet.

### Etapa 1 · Conectar um modelo de IA

Escolha separadamente o idioma da interface e o idioma de destino da tradução. Se você assina o ChatGPT, siga as instruções de autorização e cole a URL de retorno completa. Se usar a API oficial da OpenAI ou da DeepSeek, informe a chave de API correspondente. Clique em “Verificar conexão”.

<img src="assets/setup.png" width="350" alt="Na primeira das quatro etapas de configuração do Silk Reader, escolha os idiomas e o modelo de IA">

### Etapa 2 · Confirmar categorias

Mantenha as categorias sugeridas ou altere os nomes e a ordem. Você também pode adicionar ou remover categorias. Por exemplo, mude “Investimentos” para “Finanças”. Clique em “Confirmar categorias”.

### Etapa 3 · Assinar uma fonte

**Primeiro, crie uma instância.** Clique em “Adicionar instância”, escolha a plataforma e o local de instalação e informe o endereço do servidor acessível pelo coletor.

- **A · No servidor.** Use o endereço local exibido no terminal.
- **B · Em outro dispositivo.** Configure um acesso HTTPS restrito ao servidor pela rede interna ou por VPN. Informe o endereço HTTPS acessível pela máquina do coletor. O coletor do X também precisa de suporte a WebSocket seguro (WSS).

<img src="assets/instance.png" width="350" alt="Ao adicionar uma instância do YouTube, escolha a máquina e informe o endereço do servidor">

Clique em “Criar e obter configuração” → “Baixar configuração”. Cada instância usa seu próprio arquivo. Mantenha o endereço do servidor e o token e preencha os dados da plataforma escolhida.

| Plataforma | Antes de iniciar |
| --- | --- |
| X | Mantenha a configuração baixada. Autorize o acesso quando a instância estiver online. |
| YouTube | Preencha `COLLECTOR_YOUTUBE_API_KEY`. Para sincronizar as assinaturas da conta, você também precisa de [acesso somente para leitura](YOUTUBE.md). Instalar o Python 3 ajuda a identificar os Shorts. |
| Xiaoyuzhou | Você pode adicionar podcasts manualmente sem fazer login. Para sincronizar as assinaturas por QR Code, remova o `#` do início da linha `COLLECTOR_XYZ_CHROMIUM_PATH` e informe o caminho do executável do Chrome ou Chromium. |

**Em seguida, inicie o coletor.** Escolha A ou B de acordo com o local de instalação. Os exemplos usam o YouTube. Substitua `silk-youtube-api-4.env` pelo nome do arquivo baixado e escolha a pasta da sua plataforma.

| Plataforma | A · Nome do arquivo na mesma máquina | B · Pasta na máquina do coletor |
| --- | --- | --- |
| X | `x-api.env` | `collector-x-api/` |
| YouTube | `youtube-api.env` | `collector-youtube-api/` |
| Xiaoyuzhou | `xyz.env` | `collector-xyz/` |

#### A · No servidor

O inicializador lê um arquivo de configuração local por plataforma. Abra outro terminal e use o nome da coluna A. Se definiu `SILK_DATA_DIR` ao iniciar o servidor, defina o mesmo caminho absoluto neste terminal. Se aparecer `EEXIST`, o arquivo existente foi preservado. Confira a qual instância ele pertence antes de continuar.

```sh
data="${SILK_DATA_DIR:-$HOME/.local/share/silkreader}"
node -e '
  const fs = require("node:fs")
  const [source, target] = process.argv.slice(1)
  const config = fs.readFileSync(source)
  fs.mkdirSync(require("node:path").dirname(target), { recursive: true, mode: 0o700 })
  fs.writeFileSync(target, config, { flag: "wx", mode: 0o600 })
' "$HOME/Downloads/silk-youtube-api-4.env" "$data/youtube-api.env"
```

No terminal do servidor, pressione Ctrl+C e execute `./start.sh` novamente. Atualize a página do assistente. Se houver um erro de configuração, o script exibe uma mensagem e ignora apenas o coletor afetado. O servidor e os demais coletores configurados corretamente iniciam normalmente. Corrija a configuração, pressione Ctrl+C e execute `./start.sh` novamente.

Enquanto estiver em execução, o script reinicia automaticamente qualquer coletor do YouTube ou do Xiaoyuzhou que parar. Se o coletor parar várias vezes seguidas, o intervalo entre as tentativas aumenta até o limite de 60 segundos. Pressione Ctrl+C para interromper o script e cancelar as tentativas pendentes.

#### B · Em outro dispositivo

Deixe o servidor em execução na máquina original. Na máquina do coletor, instale o Node.js 24 e descompacte o pacote da mesma versão. Transfira o arquivo de configuração de forma segura para a máquina do coletor e coloque-o na pasta da coluna B, mantendo o nome original. Se usar várias instâncias da mesma plataforma, extraia cada uma em uma pasta diferente para manter os dados separados.

Na máquina do coletor, entre na pasta descompactada do Silk Reader e execute os comandos abaixo.

```sh
cd collector-youtube-api
chmod 600 silk-youtube-api-4.env
node --env-file=silk-youtube-api-4.env service.mjs
```

Mantenha o terminal aberto. Nessa máquina, basta executar o coletor escolhido. Não é necessário iniciar outro servidor.

#### Adicione assinaturas quando a instância estiver online

Volte à etapa 3 no navegador e configure a plataforma escolhida.

- **X** · Clique em “Configurar app do X”, autorize seu próprio app do X pelo OAuth 2.0 e escolha os perfis que você segue, uma lista ou um único autor.
- **YouTube** · Adicione um canal e selecione a categoria ou use as assinaturas da conta autorizada.
- **Xiaoyuzhou** · Adicione um podcast diretamente ou escaneie o QR Code para sincronizar as assinaturas da conta.

Ative pelo menos uma assinatura e clique em “Confirmar fontes”.

### Etapa 4 · Iniciar coleta

Confira o modelo, as categorias e as fontes e clique em “Iniciar coleta”. Quando o Silk verificar pelo menos uma assinatura com sucesso, clique em “Entrar no Silk”. Mesmo que não haja conteúdo novo, você pode consultar o resultado em “Atividade”.

<details>
<summary>Opcional · Ler no celular a distância com Cloudflare Tunnel e Zero Trust</summary>

Se você só lê na máquina local, pule esta seção. Para acesso remoto, **o Access verifica sua identidade e o Tunnel encaminha as solicitações**. O navegador usa um domínio público. O servidor continua aceitando conexões apenas no endereço local, sem precisar expor a porta 3000 à internet.

1. **Restrinja o acesso primeiro.** No Cloudflare Zero Trust, acesse “Access controls → Applications” e crie um [aplicativo auto-hospedado](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/). Escolha um subdomínio exclusivo gerenciado pela Cloudflare, como `silk.example.com`. Deixe o caminho em branco para proteger todo o site. Crie uma política Allow que permita apenas seu endereço de e-mail. Você pode entrar com um [código de uso único por e-mail](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/one-time-pin/).
2. **Conecte a máquina local.** Em “Networking → Tunnels”, [crie um túnel](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/get-started/create-remote-tunnel/) e siga as instruções para executar `cloudflared` na máquina do servidor. Em “Routes → Add route → Published application”, direcione o mesmo domínio para `http://127.0.0.1:3000`, usando a porta indicada pelo script de inicialização. Ative **Protect with Access** e selecione o aplicativo criado na etapa anterior.
3. **Confira as restrições de acesso.** Em uma janela anônima no celular, abra a página inicial e `/api/version`. Sem login, ambos os endereços devem exigir autenticação ou negar o acesso. Entre com o e-mail autorizado e confira se a linha do tempo abre. Se conseguir ver conteúdo sem fazer login, desative a rota e revise a política do Access.

**Os coletores continuam usando o endereço de conexão original.** Na mesma máquina, use o endereço local. Em outra, use o endereço HTTPS da rede privada. O token de instância do Silk não substitui o login pelo navegador. Os coletores também não têm suporte nativo a [tokens de serviço do Access](https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/). Não libere o acesso a todo o caminho `/api/*` por esse motivo.

</details>

## Dados e privacidade

- **O que fica salvo localmente?** A máquina que hospeda o Silk armazena assinaturas, posts, informações de mídia, status de leitura, itens salvos, traduções e credenciais. O navegador guarda filtros e preferências de reprodução. Não compartilhe chaves, URLs de retorno de autorização nem o banco de dados.
- **O que muda com o acesso remoto?** Na configuração acima, a Cloudflare processa os dados de autenticação e as solicitações encaminhadas pelo túnel. Guarde o token do túnel em local seguro.
- **Quais usos são permitidos?** Acesse apenas conteúdo autorizado. Respeite os direitos autorais, os limites de acesso, a [política do X para desenvolvedores](https://docs.x.com/developer-terms/policy) e os [termos do Xiaoyuzhou](https://post.xiaoyuzhoufm.com/podcast-agreement/). Não use conteúdo do X para treinar modelos fundacionais. O Silk usa os serviços da API do YouTube. Ao usar esses recursos, você aceita os [Termos de Serviço do YouTube](https://www.youtube.com/t/terms). Leia a [Política de Privacidade do Google](https://policies.google.com/privacy).
- **Como parar a coleta e apagar os dados?** Pause a coleta em “Ajustes → Fontes” e revogue as permissões no [Google](https://myaccount.google.com/permissions), no [X](https://x.com/settings/connected_apps) ou na plataforma correspondente. O histórico permanece salvo até que você o exclua. Para limpar completamente uma instância pessoal, pare o serviço e apague os dados, as credenciais, o armazenamento do navegador e os backups dessa instância. Se outra pessoa hospeda a instância, solicite a exclusão em uma mensagem privada.

A [licença MIT](LICENSE) se aplica apenas ao software. Consulte também os [avisos de licenças de terceiros](THIRD_PARTY_NOTICES).
