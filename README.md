# Madruga Sports Ultra — página de divulgação + pedidos

**Site no ar:** https://madruga-sports.pages.dev

## O que tem aqui

- `index.html` — a página inteira (catálogo, grade de medidas, formulário de pedido, lista de pedidos, painel admin). É um arquivo único, com as imagens já embutidas nele (base64), então funciona sozinho — não precisa da pasta `assets/` pra rodar.
- `raia.html` — página do evento de inauguração da raia (05/12/2026), servida em `/raia`: divulgação, inscrição, lista de inscritos e painel de pagamentos. Usa o mesmo Worker e o mesmo login de admin da loja.
- `assets/` — as mesmas imagens usadas na página, mas soltas em arquivos `.jpg` separados. Deixei aqui pra facilitar se você quiser trocar alguma foto, editar num programa de imagem, ou usar num editor de código sem lidar com a bagunça de base64 dentro do HTML.
- `worker/` — a API que grava os pedidos (Cloudflare Workers + banco D1).
- `docs/superpowers/` — o desenho e o plano de implementação do armazenamento.

## Como os pedidos são armazenados

Os pedidos são gravados de verdade, num banco Cloudflare D1, através de uma API em Cloudflare Workers que fica em `worker/`. A página conversa com essa API por `fetch`.

Três peças:

| Peça | O quê | Onde |
|---|---|---|
| Site | `index.html` (loja) + `raia.html` (evento, em `/raia`) + imagens | Cloudflare Pages — https://madruga-sports.pages.dev |
| API | Worker `madruga-pedidos` | https://madruga-pedidos.understencil.workers.dev |
| Banco | D1 `madruga_pedidos` | só acessível pelo Worker |

**O WhatsApp do cliente só é devolvido para o administrador autenticado.** O endpoint público `GET /pedidos` nunca inclui esse campo — a consulta pública nem seleciona a coluna. A separação acontece no servidor, não no navegador: por isso o telefone não vaza nem para quem abre o DevTools.

O login do admin usa usuário e senha guardados como secrets do Worker. Não estão em nenhum arquivo deste repositório nem no código da página.

Detalhes do desenho em [`docs/superpowers/specs/2026-07-24-armazenamento-pedidos-design.md`](docs/superpowers/specs/2026-07-24-armazenamento-pedidos-design.md).

## Mexendo no projeto

### Configuração inicial (só numa conta Cloudflare nova)

Se você clonou este repo e vai subir tudo do zero. Pulando qualquer passo daqui,
o Worker sobe mas todo pedido devolve 500 e o login nunca funciona — sem pista
nenhuma do motivo.

```bash
cd worker
npx wrangler login

# 1. Banco. Copie o database_id da saída para o wrangler.toml.
npx wrangler d1 create madruga_pedidos

# 2. Tabelas.
npx wrangler d1 execute madruga_pedidos --remote --file=./schema.sql

# 3. Os quatro secrets. Sem qualquer um deles a API não funciona.
printf 'madruga' | npx wrangler secret put ADMIN_USER
openssl rand -hex 32 | tr -d '\n' | npx wrangler secret put TOKEN_SECRET
openssl rand -hex 16 | tr -d '\n' | npx wrangler secret put IP_SALT

# A senha do admin: o comando abaixo lê sem exibir e imprime só o hash.
read -rs SENHA && printf %s "$SENHA" | sha256sum | cut -d' ' -f1 && unset SENHA
npx wrangler secret put ADMIN_PASS_HASH   # cole o hash

# 4. Publicar.
npx wrangler deploy
npx wrangler pages project create madruga-sports --production-branch main
```

**Importante:** a constante `ORIGEM_PERMITIDA` em `worker/src/index.js` precisa
bater exatamente com a URL do site. Se o endereço do Pages for outro, mude lá e
no `ORIGEM` de `worker/test/api.test.js`, senão o navegador bloqueia todas as
chamadas por CORS e a página fica sem gravar nada.

### Publicar uma alteração na página

Editou o `index.html`? Publique assim:

```bash
rm -rf dist && mkdir -p dist && cp index.html raia.html dist/ && cp -r assets dist/
cd worker && npx wrangler pages deploy ../dist --project-name=madruga-sports --branch=main
```

### Publicar uma alteração na API

```bash
cd worker && npm test && npx wrangler deploy
```

Rode os testes antes — são mais de 100 e cobrem, entre outras coisas, a garantia de que o telefone não vaza na listagem pública.

### Trocar a senha do admin

```bash
read -rs SENHA && printf %s "$SENHA" | sha256sum | cut -d' ' -f1 && unset SENHA
cd worker && npx wrangler secret put ADMIN_PASS_HASH
```

Cole o hash quando pedir. Não precisa mexer em código nem republicar a página.

### Ver os pedidos por fora do painel

```bash
cd worker && npx wrangler d1 execute madruga_pedidos --remote --command "SELECT * FROM pedidos ORDER BY criado_em DESC"
```

## Inscrições da raia (`/raia`)

Rotas no mesmo Worker:

| Rota | Acesso | O quê |
|---|---|---|
| `POST /inscricoes` | público | Inscrição individual ou de equipe (4 atletas). Limite de 15 por IP por hora. |
| `GET /inscricoes` | público | Nome, prova, equipe e `confirmado`. Sem telefone, nascimento, origem ou valor. |
| `GET /admin/inscricoes` | token | Tudo, com idade no dia do evento. |
| `PATCH /admin/inscricoes/:id` | token | `{ "pago": true/false }`. |

Regras (em `worker/src/validacaoInscricao.js` e `worker/src/dbInscricoes.js`), definidas com o organizador em 22/11/2026: R$ 80 por pessoa no evento todo — a primeira inscrição da pessoa (mesmo nome e data de nascimento) paga e as demais saem sem custo, apontando para ela em `coberto_por`; de 12 a 16 anos no dia 05/12/2026, isento só para quem é da Assessoria Madruga ou do IFSC (`ORIGENS_ISENTAS`); menor de 12, recusado; revezamento misto sempre mulher, homem, mulher, homem; aquathlon em equipe: cada um dos 4 nada 400 m e corre 2 km; inscrições até 04/12/2026 às 23h59 (`PRAZO_INSCRICAO`).

Se a pessoa digitar nome ou data diferente numa segunda inscrição, ela é tratada como outra pessoa e cobrada de novo: a organização resolve marcando como pago no painel.

Na lista pública, isento e pago aparecem iguais ("Confirmado") para não expor quem é menor de idade.

Ver as inscrições por fora do painel:

```bash
cd worker && npx wrangler d1 execute madruga_pedidos --remote --command "SELECT i.prova, e.nome AS equipe, i.ordem, i.nome, i.sexo, i.nascimento, i.whats, i.valor_centavos, i.pago FROM inscricoes i LEFT JOIN equipes e ON e.id = i.equipe_id ORDER BY i.prova, i.id"
```

### Rodar localmente

```bash
cd worker
# .dev.vars (ignorado pelo git) com ADMIN_USER, ADMIN_PASS_HASH, TOKEN_SECRET,
# IP_SALT e ORIGEM_DEV=http://localhost:8000
npx wrangler d1 execute madruga_pedidos --local --file=./schema.sql
npx wrangler dev --port 8787
# noutro terminal, na raiz do repositório:
python3 -m http.server 8000   # abra http://localhost:8000/raia.html
```

A página detecta `localhost` e passa a usar `http://localhost:8787`. `ORIGEM_DEV` libera o CORS só no ambiente local: nunca configure essa variável em produção.

## Decisões conscientes (não são descuido)

- **A senha do admin é guardada como SHA-256 simples, sem sal.** A revisão apontou que, se esse hash vazar, uma senha escolhida por humano cai em força bruta offline rapidamente, e recomendou PBKDF2. A escolha foi manter SHA-256 pela simplicidade do projeto. Se um dia quiser endurecer isso, o runtime do Workers já tem `crypto.subtle.deriveBits` — não precisa de dependência nova. A compensação enquanto isso: use uma senha longa e não reaproveitada.
- **A grade de tamanhos existe em dois lugares:** `SIZES` no `index.html` e `GRADE` em `worker/src/validacao.js`. Se a coleção mudar, os dois precisam mudar juntos, senão a página oferece um tamanho que a API rejeita. Não foram unificados porque a página é um arquivo único autocontido por design, sem etapa de build.
- **Limite de 5 pedidos por IP por hora.** Se a assessoria tiver gente pedindo junta no mesmo Wi-Fi, esse limite pode barrar pedido legítimo. O número está em `worker/src/rateLimit.js` (`LIMITE`).
- **A senha antiga `Ultra5*` continua visível no histórico do git.** Ela não vale mais para nada desde que o login passou a ser no servidor, mas está lá nos commits antigos.
- **A lista de provas existe em dois lugares:** `PROVAS` no `raia.html` e em `worker/src/validacaoInscricao.js`. Mesma razão da grade de tamanhos: a página não tem etapa de build.
- **`ORIGENS_ISENTAS` existe em dois lugares:** no `raia.html` e em `worker/src/validacaoInscricao.js`, como a lista de provas.
- **Os testes de inscrição fixam o relógio em 30/11/2026** (`vi.setSystemTime`). Sem isso, a suíte quebraria depois do prazo, em 05/12.

## Estrutura da página (`index.html`)

- CSS no `<head>`, dentro de `<style>`.
- HTML do conteúdo (hero, sobre, catálogo, medidas, formulário, lista, admin) no `<body>`.
- JS no final do arquivo, dentro de `<script>`, tudo dentro de uma única IIFE `(function(){ ... })();`.

Pontos fixos que talvez você queira revisar/trocar:

- Chave Pix: `alexvafmadruga@gmail.com`
- WhatsApp da assessoria: `+55 48 9131-1234`
- Endereço da API: constante `API_URL`, no começo da IIFE.
- Login do admin: usuário `madruga`; a senha é secret do Worker (veja acima como trocar).
