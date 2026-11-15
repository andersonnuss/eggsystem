# Eggsystem

Sistema web simples para gerenciar o que o sítio produz e vende para conhecidos:

- **Produtos**: nome, unidade de venda (dúzia, kg, pote…) e preço padrão. Opcionalmente, uma unidade de produção diferente (ex.: produção por **ovo**, venda por **dúzia**, 12 ovos = 1 dúzia)
- **Produção**: lançamentos diários de produção e de perdas/consumo, na unidade de produção
- **Estoque**: calculado automaticamente (produção − perdas − vendas ± ajustes), mostrado nas duas unidades. Tocando no produto abre o **extrato**: todos os movimentos por data com o saldo após cada um. Lá também fica a **contagem de estoque**: informe quanto tem de verdade e o sistema lança um ajuste com a diferença (útil para o estoque inicial e para corrigir divergências)
- **Clientes**: CPF (para nota fiscal de produtor), contato, link direto pro WhatsApp e histórico de compras
- **Vendas**: vários itens por venda, controle de pago / a receber ("fiado"). Vendas do **mês atual** podem ser **editadas** (cliente, data dentro do mês, itens, quantidades, preços, pagamento e observação); cada edição fica no Histórico com o que mudou, inclusive item a item
- **Painel**: resumo do mês, estoque e quem está devendo
- **Gráfico de produção** (Painel ou Produção → 📈 Gráfico): produção por dia (7 e 30 dias), por semana (6 meses) ou por mês (1 ano), com total, média por dia, melhor período e tabela. Abre nos ovos; dá para escolher outro produto e um **mês específico** (mostrado dia a dia). O botão **Compartilhar** gera uma imagem do gráfico com os números e abre o compartilhamento do celular (WhatsApp etc.); onde o navegador não compartilha arquivos, a imagem é baixada
- **Histórico de vendas** (Vendas → 📈 Histórico ou Painel → 📈 Vendas): valor vendido por dia (30 dias), por semana (3 e 6 meses) ou por mês (1 e 2 anos), com comparação com o período anterior, nº de vendas e média por venda, melhor dia/semana/mês, quanto ainda falta receber, tabela, o que mais vendeu e quem mais comprou. Dá para filtrar por produto (mostra também a quantidade) e/ou por cliente, escolher um **mês específico** (mostrado dia a dia e comparado com o mês anterior; se o mês ainda não acabou, com os mesmos dias do mês anterior) e compartilhar a imagem do gráfico
- **Alexa**: lançamento de produção e perdas por voz ("Alexa, diga ao meu sítio que hoje a produção foi de 30 ovos")
- **Histórico**: log de tudo que foi cadastrado, alterado ou excluído (produtos, clientes, produção, vendas, usuários) e dos acessos, com o que mudou e quem fez; dá para filtrar por pessoa
- **Usuários**: vários usuários, todos com os mesmos acessos (o cadastro serve para saber quem fez cada coisa). Cada um entra **com a conta Google (Gmail), sem senha**, ou com usuário e senha. Usuário desativado não entra e é desconectado na hora

Feito para usar no navegador do celular. Stack: Node.js 22.13+ (usa o SQLite embutido, `node:sqlite`), Express e EJS. Não precisa de servidor de banco de dados: tudo fica em um único arquivo `.db`.

## Rodando localmente

```bash
npm install
cp .env.example .env    # edite SESSION_SECRET
npm run dev
```

Acesse http://localhost:3000. No primeiro acesso o sistema pede para criar o usuário.

## Estrutura

```
src/
  server.js       # app Express, sessão e rotas
  db.js           # conexão SQLite e migrações (PRAGMA user_version)
  auth.js         # primeiro acesso, login e logout
  consultas.js    # consultas compartilhadas (estoque etc.)
  historico.js    # registro do log de alterações
  google.js       # "Entrar com Google" (OAuth 2.0 / OpenID Connect)
  producao.js     # lançar/excluir produção (usado pela tela e pela Alexa)
  alexa/          # endpoint da skill, verificação de assinatura, interpretação e modelo de voz
  util.js         # formatação de dinheiro/datas
  routes/         # painel, produtos, clientes, producao, vendas
views/            # páginas EJS (partials/topo.ejs tem o menu)
public/style.css  # estilo mobile-first, com modo escuro
```

Para mudar o banco, acrescente uma nova entrada no array `migrations` em `src/db.js`. Nunca altere migrações já aplicadas.

## Instalando no servidor Linux

1. Instale o Node.js 22 ou mais novo (por exemplo, via [NodeSource](https://github.com/nodesource/distributions) ou `nvm`).
2. Copie o projeto para `/opt/eggsystem` (via `git clone` ou `rsync`) e rode:

   ```bash
   cd /opt/eggsystem
   npm ci --omit=dev
   cp .env.example .env
   ```

   No `.env`, defina `SESSION_SECRET` com o resultado de `openssl rand -hex 32`.

3. Crie um serviço systemd em `/etc/systemd/system/eggsystem.service`:

   ```ini
   [Unit]
   Description=Eggsystem
   After=network.target

   [Service]
   Type=simple
   User=eggsystem
   WorkingDirectory=/opt/eggsystem
   ExecStart=/usr/bin/node --env-file=.env src/server.js
   Restart=on-failure

   [Install]
   WantedBy=multi-user.target
   ```

   ```bash
   sudo useradd --system --home /opt/eggsystem eggsystem
   sudo chown -R eggsystem: /opt/eggsystem
   sudo systemctl daemon-reload
   sudo systemctl enable --now eggsystem
   ```

4. **HTTPS**: para acessar pelo celular fora de casa, coloque um proxy reverso na frente. O mais simples é o [Caddy](https://caddyserver.com), que gera o certificado sozinho:

   ```
   seu-dominio.com.br {
       reverse_proxy localhost:3000
   }
   ```

   Deixe `COOKIE_SECURE=auto` (padrão): o cookie de sessão é marcado como seguro quando a requisição chega por HTTPS. Se o proxy (Caddy, `cloudflared`) não roda na mesma máquina (ex.: Docker), inclua o IP/rede dele em `TRUST_PROXY` para o sistema reconhecer o HTTPS e o IP real dos acessos. Se houver problema, o log do serviço avisa.

## Entrar com Google

Ao cadastrar um usuário, escolha **"Com a conta Google (Gmail)"** e informe só o nome e o e-mail: a pessoa é identificada pelo e-mail e não tem senha no sistema. Para entrar, ela clica em **Entrar com Google** e escolhe a conta. Também funciona com e-mail de Google Workspace (domínio próprio).

O sistema só aceita contas cujo e-mail verificado pelo Google é igual ao de um usuário **ativo**; ninguém consegue criar acesso sozinho. Quem não tem conta Google continua com **usuário e senha** (o campo de login também aceita o e-mail). Um usuário pode trocar de forma de acesso na edição; para não ficar trancado do lado de fora, você só consegue mudar o **seu próprio** usuário para Google depois que o login com Google estiver configurado.

Para ativar (precisa do endereço HTTPS público já funcionando):

1. Em https://console.cloud.google.com crie um projeto (ex.: "Eggsystem").
2. *APIs e serviços → Tela de permissão OAuth* (ou *Google Auth Platform*): tipo **Externo**, nome do app, seu e-mail de suporte. Em *Público-alvo*, deixe em **Teste** e adicione os e-mails Gmail de quem vai usar como **usuários de teste** (até 100; não precisa de verificação do Google). Escopos: só `openid`, `email` e `profile`.
3. *Credenciais → Criar credenciais → ID do cliente OAuth*, tipo **Aplicativo da Web**:
   - *Origens JavaScript autorizadas*: `https://eggsystem.nusscorp.com.br`
   - *URIs de redirecionamento autorizados*: `https://eggsystem.nusscorp.com.br/auth/google/retorno`
4. Copie o ID e a chave secreta para o `.env`:
   ```
   PUBLIC_URL=https://eggsystem.nusscorp.com.br
   GOOGLE_CLIENT_ID=....apps.googleusercontent.com
   GOOGLE_CLIENT_SECRET=...
   ```
5. Reinicie o serviço. O botão aparece na tela de login.

O fluxo usa OAuth 2.0 / OpenID Connect com PKCE, `state` e `nonce`, sem bibliotecas extras. Os logins com Google (e as tentativas recusadas) ficam no Histórico.

## Alexa (registro por voz)

O sistema tem um endpoint `/alexa` para uma skill própria (não publicada, roda só nas Echos da sua conta). Exemplos:

- "Alexa, diga ao meu sítio que hoje a produção foi de 30 ovos"
- "Alexa, diga ao meu sítio que tive 10 quilos de aipim"
- "Alexa, diga ao meu sítio que perdi 3 ovos"
- "Alexa, diga ao meu sítio para desfazer" (remove o último lançamento por voz feito nos últimos 30 minutos)

Sem unidade, vale a unidade de produção do produto. Falando a unidade de venda ("2 dúzias de ovos"), o sistema converte. Tudo fica no Histórico com o usuário "Alexa".

### Requisito: endereço HTTPS público

A Alexa roda na nuvem da Amazon, então ela precisa alcançar o servidor por **HTTPS com certificado válido**. Duas formas:

- **Cloudflare Tunnel** (não precisa abrir porta no roteador; precisa de um domínio na Cloudflare): instale o `cloudflared`, crie um túnel apontando para `http://localhost:3000` e use a URL do túnel.
- **Caddy + domínio + redirecionamento das portas 80/443** no roteador (veja "HTTPS" acima). Se o IP da sua internet muda, use um DNS dinâmico.

O endpoint só aceita requisições assinadas pela Amazon para o seu Skill ID (assinatura conferida com o `crypto` do Node, sem bibliotecas extras).

### Criando a skill

O passo a passo também aparece no sistema em **Painel → Registrar produção por voz**, com o modelo pronto para copiar.

1. Em https://developer.amazon.com/alexa/console/ask (mesma conta Amazon da Echo): *Create Skill* → nome à sua escolha → idioma **Portuguese (BR)** → modelo **Custom** → hospedagem **Provision your own**.
2. *Interaction Model → JSON Editor*: cole o JSON de `/integracoes/alexa/modelo.json` → *Save* → *Build*.
3. *Endpoint*: **HTTPS**, URL `https://seu-dominio/alexa`, certificado "from a trusted certificate authority".
4. Copie o **Skill ID** para o `.env` (`ALEXA_SKILL_ID=amzn1.ask.skill...`) e reinicie o serviço.
5. Aba *Test*: mude para **Development** e teste digitando "diga ao meu sítio que tive 30 ovos".

Ao cadastrar produtos novos, baixe o JSON de novo e faça o *Build*, para a Alexa reconhecer os nomes. O nome de invocação ("meu sítio") pode ser mudado em `ALEXA_INVOCACAO`, mas tem que ser igual ao da skill.

## Backup

Todos os dados ficam em `data/eggsystem.db`. Para fazer uma cópia segura com o sistema rodando:

```bash
sqlite3 /opt/eggsystem/data/eggsystem.db ".backup '/caminho/backup/eggsystem-$(date +%F).db'"
```

Vale agendar esse comando no `cron` para rodar todo dia.
