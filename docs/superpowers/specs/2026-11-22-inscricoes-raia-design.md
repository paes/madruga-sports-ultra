# Inscrições para a inauguração da raia — Madruga Sports Ultra

Data: 2026-11-22

## Contexto

A Madruga Sports Ultra, com a Comunidade Sisrun Openwater, vai inaugurar a
primeira raia de treinamento em águas abertas de Garopaba no **sábado,
05/12/2026, no Deck Central**. O evento é para atletas da assessoria e
convidados com experiência em águas abertas.

O site (https://madruga-sports.pages.dev) já tem uma loja de camisetas com
pedidos gravados num D1 através do Worker `madruga-pedidos`, lista pública e
painel admin com login no servidor. Este desenho estende essa infraestrutura
para receber as inscrições do evento.

## Requisitos

Definidos com o usuário:

1. **Inscrição gravada + painel.** As inscrições ficam no banco; a organização
   acompanha tudo e marca pagamentos pelo painel admin.
2. **R$ 80 por atleta, por prova.** Numa equipe de 4, cada atleta tem seu
   próprio valor e seu próprio status de pago. Quem corre duas provas faz duas
   inscrições e paga as duas.
3. **12 a 16 anos não pagam**, sejam da assessoria ou convidados. A idade vale
   no dia do evento (05/12/2026). **Menor de 12 anos não se inscreve.**
4. **Página nova em `/raia`.** A loja continua igual, com um banner apontando
   para o evento.
5. **Lista pública** com nome, prova, equipe e Confirmado/Pendente. Data de
   nascimento, idade, WhatsApp, origem e isenção só no painel.
6. **Prazo:** inscrições fecham em **04/12/2026 às 23h59** (horário de Brasília).
7. **Limite de envios:** 15 inscrições por IP por hora. É separado do limite de
   pedidos (5/h), porque um responsável pode inscrever várias equipes da mesma
   rede (IFSC, assessoria).

## Provas

| Código | Nome na página | Tipo | Regra |
|---|---|---|---|
| `travessia_2k` | Travessia 2 km | individual | — |
| `travessia_3k` | Travessia 3 km | individual | — |
| `travessia_4k` | Travessia 4 km | individual | — |
| `aquathlon_solo` | Aquathlon 400 m + 2 km | individual | — |
| `revezamento_misto` | Revezamento misto 4×400 m | equipe de 4 | ordem obrigatória: mulher, homem, mulher, homem |
| `aquathlon_equipe` | Aquathlon 4×400 m / 2 km | equipe de 4 | mista ou não; qualquer combinação de sexo |

A lista de provas existe em dois lugares (`PROVAS` em `raia.html` e no módulo de
validação do Worker), pelo mesmo motivo da grade de tamanhos: a página é um
arquivo autocontido, sem etapa de build. Mudar uma prova exige mudar os dois.

## Arquitetura

Mesma do armazenamento de pedidos: página estática no Cloudflare Pages, Worker
como única porta para o D1. Nada de infraestrutura nova.

| Peça | Mudança |
|---|---|
| `raia.html` (novo) | Página do evento. O Pages serve em `/raia`. |
| `assets/arte-raia.jpg` (novo) | Arte oficial de divulgação, usada na página. |
| `index.html` | Ganha um banner/link para `/raia`. |
| Worker `madruga-pedidos` | Rotas novas de inscrição, validação e consultas. |
| D1 `madruga_pedidos` | Tabelas novas `equipes` e `inscricoes`. |

O login do admin é o mesmo (`POST /admin/login`, token HMAC de 12h). O token
vale para as duas páginas.

## Banco

```sql
CREATE TABLE IF NOT EXISTS equipes (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  prova      TEXT    NOT NULL,
  nome       TEXT    NOT NULL,
  origem     TEXT    NOT NULL,
  whats      TEXT    NOT NULL,
  criado_em  TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS inscricoes (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  prova           TEXT    NOT NULL,
  equipe_id       INTEGER REFERENCES equipes(id),  -- NULL em prova individual
  ordem           INTEGER,                          -- 1..4 em equipe; NULL individual
  nome            TEXT    NOT NULL,
  sexo            TEXT    NOT NULL CHECK (sexo IN ('F','M')),
  nascimento      TEXT    NOT NULL,                 -- AAAA-MM-DD
  origem          TEXT    NOT NULL,
  whats           TEXT    NOT NULL,
  valor_centavos  INTEGER NOT NULL,                 -- 8000 ou 0
  pago            INTEGER NOT NULL DEFAULT 0,
  criado_em       TEXT    NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_inscricoes_prova ON inscricoes (prova, equipe_id, ordem);
```

- **Uma linha por atleta.** Em equipe, os 4 atletas apontam para a mesma linha
  de `equipes` e herdam dela `origem` e `whats` (o WhatsApp do responsável).
  Copiar para a linha do atleta deixa a listagem do painel numa consulta só.
- **`origem`** é texto livre normalizado: `"Assessoria Madruga"` ou o nome do
  grupo do convidado (ex.: `"IFSC"`). Se o convidado não informar grupo, fica
  `"Convidado"`.
- **Gratuidade com valor zero.** Atleta isento entra com `valor_centavos = 0`;
  o painel mostra "Isento" e esconde o botão de marcar pago. Na lista pública
  ele aparece como "Confirmado", igual a quem pagou, para não revelar que o
  atleta tem de 12 a 16 anos.
- A equipe e seus 4 atletas são gravados num único `db.batch`, para nunca
  sobrar equipe com 2 atletas se algo falhar no meio.

## API

| Rota | Acesso | O quê |
|---|---|---|
| `POST /inscricoes` | público | Cria inscrição individual ou de equipe. |
| `GET /inscricoes` | público | Só prova, equipe, ordem, nome e `confirmado` (pago ou isento). |
| `GET /admin/inscricoes` | token | Lista completa, com idade calculada no dia do evento. |
| `PATCH /admin/inscricoes/:id` | token | `{ "pago": true\|false }` para um atleta. |

Segue o padrão das rotas de pedido: CORS só para `https://madruga-sports.pages.dev`,
`Cache-Control: no-store`, erro em `{ "erro": "..." }`.

**Corpo de `POST /inscricoes`:**

```json
// individual
{ "prova": "travessia_3k", "nome": "...", "sexo": "F", "nascimento": "1990-04-12",
  "whats": "48999999999", "origem": "Assessoria Madruga", "experiencia": true }

// equipe
{ "prova": "revezamento_misto", "equipe": "Tubarões do IFSC", "origem": "IFSC",
  "whats": "48999999999", "experiencia": true,
  "atletas": [ { "nome": "...", "sexo": "F", "nascimento": "..." }, ...4 ] }
```

**Resposta 201:** as linhas criadas (sem expor nada além do que o próprio
inscrito mandou) e o `total_centavos`, que a página usa na tela de PIX.

**Validação no servidor** (o navegador também valida, mas não é confiável):

- `prova` precisa estar na tabela de provas; o tipo da prova define se o corpo
  é individual ou de equipe.
- Nome do atleta: 3–80 caracteres após `trim`. Nome da equipe: 2–60. Origem:
  até 60.
- `sexo` em `F`/`M`. `nascimento` é uma data real em `AAAA-MM-DD`.
- **Idade em 05/12/2026 ≥ 12**, senão 400 com o nome do atleta barrado.
- Equipe com exatamente 4 atletas. No `revezamento_misto`, a sequência de
  `sexo` precisa ser exatamente `F, M, F, M`.
- `whats` com 10 ou 11 dígitos depois de tirar tudo que não é número.
- `experiencia === true`, senão 400.
- Depois de **04/12/2026 23:59:59 (-03:00)**, 403 "Inscrições encerradas." O
  prazo é a constante `PRAZO_INSCRICAO`.
- **Valor calculado só no servidor:** 0 se a idade no dia do evento for de 12 a
  16, senão 8000. Qualquer valor mandado pelo navegador é ignorado.
- Duplicata: mesmo nome (normalizado: minúsculo, sem acento) + mesmo nascimento
  + mesma prova já inscrito → 409 "Esse atleta já está inscrito nessa prova."

**Limite:** usa a tabela `rate_limit` existente, com um prefixo próprio
(`inscricao:<hash>`, como o `login:` já faz) e `LIMITE_INSCRICAO = 15`. Um
envio de equipe conta como 1.

## Página `/raia`

Arquivo único autocontido, como o `index.html`: CSS no `<head>`, JS numa IIFE
no final, a arte em `assets/arte-raia.jpg` (não embutida em base64, para a
página ficar leve).

**Visual:** a paleta oficial é a da arte de divulgação (confirmado pelo
usuário), amostrada da imagem: azul do cartaz `#01314b` (fundo `#012236`, céu
`#0b689f`), laranja da faixa `#f96203`, laranja do "EM GAROPABA" `#fb9a14`,
brilho amarelado `#ffd27a`. Títulos brancos em itálico pesado, faixas laranja
inclinadas como "SÁBADO • 05 DE DEZEMBRO". Cores em variáveis no `:root`.
Mobile primeiro: o público abre pelo link do Instagram/WhatsApp.

**Seções, em ordem:**

1. **Topo:** logos Madruga + Sisrun Openwater, "Inauguração da primeira raia de
   treinamento em águas abertas em Garopaba", faixa com a data, "Deck Central",
   botão "Inscreva-se".
2. **Provas:** um cartão por prova, com distância e formato (no revezamento,
   "2 homens e 2 mulheres — larga mulher, depois homem, mulher, homem").
3. **Programação:** 7h00 concentração · 7h30–8h30 aquathlon e revezamentos ·
   8h30 largada das travessias.
4. **Estrutura e apoio:** hidratação, café pós-evento, duas tendas, área
   reservada, raias e boias de navegação (inclusive as emprestadas pelo Circuito
   Ocean), Corporação de Bombeiros de Garopaba (possível apresentação de
   salvamento), Secretaria de Esporte, Cultura e Lazer de Garopaba, Federação de
   Triathlon de Santa Catarina. Aviso: evento para a assessoria e convidados com
   experiência em águas abertas; grupos de fora (ex.: IFSC) são bem-vindos para
   montar equipe.
5. **Arte oficial** do evento.
6. **Formulário de inscrição:**
   - Seletor de prova (cartões clicáveis ou `<select>`).
   - Individual: nome, sexo, data de nascimento, WhatsApp, origem
     (Assessoria Madruga / Convidado + campo "grupo").
   - Equipe: nome da equipe, origem, WhatsApp do responsável, 4 blocos de
     atleta (nome, sexo, nascimento). No revezamento misto, os blocos vêm
     rotulados "1ª perna — Mulher", "2ª perna — Homem"…, com o sexo travado.
   - Caixa obrigatória: "Declaro ter experiência em natação em águas abertas."
   - Resumo ao vivo: cada atleta com "R$ 80" ou "Isento (12–16 anos)", total no
     fim. Menor de 12 aparece em vermelho e trava o envio.
   - Depois do prazo, o formulário dá lugar a "Inscrições encerradas".
7. **Confirmação:** total a pagar, chave PIX `alexvafmadruga@gmail.com` com
   botão Copiar, e "envie o comprovante no WhatsApp da assessoria" com link para
   `wa.me/554891311234`. Se o total for zero, só a confirmação.
8. **Inscritos:** agrupados por prova; nas equipes, nome da equipe com os 4
   atletas na ordem. Cada atleta com selo Confirmado / Pendente. Contagem
   por prova.
9. **Rodapé:** WhatsApp da assessoria e link "Área restrita".

**Painel admin** (overlay, igual ao da loja): login com o mesmo usuário/senha;
tabela com prova, equipe, ordem, nome, sexo, idade, origem, WhatsApp, valor e
botão de pago por atleta (oculto para isentos); filtro por prova; totais de
inscritos, a receber e recebido.

**`index.html`:** um banner no topo ("Inauguração da raia · 05/12 · Inscreva-se →")
apontando para `/raia`.

## Erros

- Falha de rede ou 5xx: mensagem "Não foi possível enviar agora. Tente de novo."
  O formulário mantém o que foi digitado.
- 400/403/409/429: mostra o `erro` do servidor ao lado do botão.
- Lista pública que não carrega: "Lista indisponível no momento", sem quebrar o
  resto da página.
- Token expirado no painel: volta para a tela de login, como já acontece na loja.

## Testes

Vitest com `@cloudflare/vitest-pool-workers`, como os 65 atuais:

- Validação: cada prova, idade-limite (11, 12, 16, 17 anos exatos no dia
  05/12/2026), ordem F-M-F-M do revezamento, equipe com 3 ou 5 atletas, prazo
  antes/depois, `experiencia` ausente, valor do navegador ignorado.
- Duplicata → 409.
- Equipe gravada atomicamente (4 linhas + 1 equipe, ou nada).
- **Não vazamento:** `GET /inscricoes` nunca traz `whats`, `nascimento`,
  `origem`, `valor_centavos` nem `pago` separado de isento (isento e pago
  saem iguais, `confirmado: true`).
- Admin: 401 sem token; `PATCH` alterna pago; 404 em id inexistente.
- Limite: 16º envio na hora → 429, sem afetar pedidos nem login.

A página é verificada no navegador (desktop e 375 px): fluxo individual, equipe,
revezamento com sexo travado, isento, menor de 12 barrado, PIX, lista e painel.

## Deploy

1. `npx wrangler d1 execute madruga_pedidos --remote --file=./schema.sql`
   (o `schema.sql` usa `IF NOT EXISTS`, então reaplicar não mexe nos pedidos).
2. `cd worker && npm test && npx wrangler deploy`.
3. Copiar `raia.html` junto com `index.html` e `assets/` para `dist/` e
   publicar no Pages (o comando do README ganha o arquivo novo).
4. README: seção nova sobre o evento, as rotas e a lista de provas duplicada.

## Fora do escopo

- Pagamento automático (o PIX continua conferido à mão pelo painel).
- Exportar planilha/CSV.
- Editar ou cancelar inscrição pela página (a organização resolve direto).
- Uma página genérica para eventos futuros.

## Regras do organizador — 22/11/2026

Respostas do organizador, que substituem os requisitos 2 e 3 acima:

- **R$ 80 por pessoa no evento todo**, não por prova. A primeira inscrição da pessoa (nome normalizado + nascimento) paga; as seguintes ficam com valor 0 e `coberto_por` apontando para ela, e herdam o "Confirmado" dela na lista pública.
- **Isenção de 12 a 16 anos só para Assessoria Madruga e IFSC.** Convidado de outro grupo paga. Menor de 12 continua recusado.
- **Mais de uma prova:** permitido, "dentro do que der nos horários"; sem regra de bloqueio.
- **Aquathlon em equipe:** cada um dos 4 nada 400 m e corre 2 km.
- **Travessias:** largada em horário a combinar, depois dos revezamentos.
- Sem resposta (mantido): sem limite de vagas; comprovante no WhatsApp da assessoria.
