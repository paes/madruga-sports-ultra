# Raia — regras do organizador (valor por pessoa, isenção restrita) — Plano

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Aplicar as respostas do organizador (22/11/2026) às inscrições da raia já implementadas: R$ 80 por pessoa no evento todo, isenção de 12–16 anos só para Assessoria Madruga e IFSC, textos do aquathlon em equipe e do horário das travessias.

**Architecture:** Mesma arquitetura (Worker + D1 + `raia.html`). Validação passa a considerar a origem na isenção. O banco ganha `inscricoes.coberto_por`: a primeira inscrição da pessoa (nome normalizado + nascimento) paga; as seguintes apontam para ela, saem com valor 0 e herdam o "confirmado" dela. As tabelas ainda **não existem em produção** (nada foi publicado), então o `CREATE TABLE` é editado direto, sem migração.

**Tech Stack:** Cloudflare Workers + D1, Vitest + `@cloudflare/vitest-pool-workers`, HTML/JS puro.

**Spec:** `docs/superpowers/specs/2026-11-22-inscricoes-raia-design.md` (seção "Regras do organizador — 22/11/2026").

## Global Constraints

- Valor: **8000 centavos por pessoa no evento todo**. Mesma pessoa = mesmo `nome_norm` + mesmo `nascimento`. A primeira inscrição dela (linha com `coberto_por IS NULL`) define o valor; as seguintes saem com `valor_centavos = 0` e `coberto_por = id` dessa primeira.
- Isenção: idade no dia 05/12/2026 entre 12 e 16 **e** origem `Assessoria Madruga` ou `IFSC` (comparação sem caixa/acento). Convidado de outra origem paga. Menor de 12 continua recusado.
- Uma inscrição coberta aparece `confirmado` na lista pública exatamente quando a inscrição que a cobre está confirmada (paga ou isenta).
- O total do PIX mostrado ao inscrito é o `totalCentavos` devolvido pelo servidor (já com coberturas).
- Lista pública continua sem `whats`, `nascimento`, `origem`, `valor_centavos` e sem distinguir isento/coberto de pago.
- Aquathlon em equipe: "cada um dos 4 nada 400 m e corre 2 km". Travessias: horário a combinar, depois dos revezamentos.
- Sem limite de vagas; comprovante continua no WhatsApp +55 48 9131-1234.
- Textos/comentários em português. Commits terminam com `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Sem deploy.

---

### Task 1: Isenção só para Assessoria Madruga e IFSC

**Files:**
- Modify: `worker/src/validacaoInscricao.js`
- Test: `worker/test/validacaoInscricao.test.js`

**Interfaces:**
- Produces: `ORIGENS_ISENTAS = ["Assessoria Madruga", "IFSC"]`, `origemIsenta(origem: string): boolean`, `valorCentavos(idade: number, origem: string): number` (assinatura muda: agora recebe a origem). `validarInscricao` continua com o mesmo formato de retorno; `atletas[i].valorCentavos` passa a refletir a origem.

- [ ] **Step 1: Atualizar os testes**

Em `worker/test/validacaoInscricao.test.js`, trocar o `describe("valorCentavos", ...)` inteiro por:

```js
describe("valorCentavos", () => {
  it("isenta de 12 a 16 anos só quem é da assessoria ou do IFSC", () => {
    expect(valorCentavos(12, "Assessoria Madruga")).toBe(0);
    expect(valorCentavos(16, "IFSC")).toBe(0);
    expect(valorCentavos(15, "ifsc")).toBe(0);
    expect(valorCentavos(15, "  assessória  madruga ")).toBe(0);
    expect(valorCentavos(15, "Convidado")).toBe(8000);
    expect(valorCentavos(15, "Equipe Floripa")).toBe(8000);
    expect(valorCentavos(17, "Assessoria Madruga")).toBe(8000);
    expect(valorCentavos(45, "IFSC")).toBe(8000);
  });
});
```

E, dentro de `describe("validarInscricao — individual", ...)`, logo depois do teste "isenta quem tem de 12 a 16 anos no dia do evento", acrescentar:

```js
  it("cobra o convidado de 12 a 16 anos que não é da assessoria nem do IFSC", () => {
    const r = validarInscricao(
      individual({ nascimento: "2011-06-01", origem: "Equipe Floripa" }),
      ANTES
    );
    expect(r.inscricao.atletas[0].valorCentavos).toBe(8000);
    expect(r.inscricao.totalCentavos).toBe(8000);
  });

  it("cobra o convidado de 12 a 16 anos sem grupo informado", () => {
    const r = validarInscricao(individual({ nascimento: "2011-06-01", origem: "" }), ANTES);
    expect(r.inscricao.origem).toBe("Convidado");
    expect(r.inscricao.atletas[0].valorCentavos).toBe(8000);
  });
```

(O teste "isenta quem tem de 12 a 16 anos" já usa origem `Assessoria Madruga`, e a equipe de teste usa `IFSC`: os dois continuam isentando.)

- [ ] **Step 2: Rodar e ver falhar**

Run: `cd worker && npx vitest run test/validacaoInscricao.test.js`
Expected: FAIL — `valorCentavos(15, "Convidado")` devolve 0 (a origem ainda é ignorada) e o convidado de 2011 sai isento.

- [ ] **Step 3: Implementar**

Em `worker/src/validacaoInscricao.js`:

1. Logo abaixo de `export const IDADE_MAXIMA = 100;`, acrescentar:

```js
// Decisão do organizador (22/11/2026): a isenção de 12 a 16 anos vale só para
// a assessoria e para o IFSC. Convidado de outro grupo paga.
export const ORIGENS_ISENTAS = ["Assessoria Madruga", "IFSC"];
```

2. Substituir a função `valorCentavos` por:

```js
export function origemIsenta(origem) {
  const alvo = normalizarNome(typeof origem === "string" ? origem : "");
  return ORIGENS_ISENTAS.some((o) => normalizarNome(o) === alvo);
}

export function valorCentavos(idade, origem) {
  const idadeIsenta = idade >= IDADE_MINIMA && idade <= IDADE_ISENTA_MAX;
  return idadeIsenta && origemIsenta(origem) ? 0 : VALOR_CENTAVOS;
}
```

3. Em `validarAtleta`, mudar a assinatura para `function validarAtleta(bruto, rotulo, origem)` e a linha `valorCentavos: valorCentavos(idade),` para `valorCentavos: valorCentavos(idade, origem),`.

4. Em `validarInscricao`, na chamada dentro do laço, passar a origem (já calculada antes do laço):

```js
    const r = validarAtleta(brutos[i], emEquipe ? `Atleta ${i + 1}` : "Atleta", origem);
```

- [ ] **Step 4: Rodar e ver passar**

Run: `cd worker && npm test`
Expected: PASS em tudo (127 anteriores + 2 novos).

- [ ] **Step 5: Commit**

```bash
git add worker/src/validacaoInscricao.js worker/test/validacaoInscricao.test.js
git commit -m "feat(worker): isencao de 12-16 anos so para assessoria e IFSC

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Valor por pessoa no evento todo (cobertura)

**Files:**
- Modify: `worker/schema.sql` (tabela `inscricoes`)
- Modify: `worker/src/dbInscricoes.js`
- Test: `worker/test/dbInscricoes.test.js`, `worker/test/inscricoes.api.test.js`

**Interfaces:**
- Consumes: `validarInscricao` (Task 1) — continua devolvendo `atletas[i].valorCentavos` como valor-base (sem considerar outras provas).
- Produces:
  - `buscarCoberturas(db, atletas): Promise<({ id, prova } | null)[]>` — para cada atleta, a primeira inscrição dele (`coberto_por IS NULL`) em qualquer prova, ou null.
  - `criarInscricao` retorna `{ prova, equipe, atletas: [{ nome, ordem, valorCentavos, cobertoProva: string | null }], totalCentavos }` — `totalCentavos` já com coberturas.
  - Linha admin ganha `cobertoPor: number | null`, `cobertoProva: string | null`; `isento` passa a ser `valor 0 E coberto_por null`.
  - Lista pública: mesmas chaves de antes; `confirmado` de uma inscrição coberta = confirmado da que a cobre.
  - `POST /inscricoes` (rota inalterada) devolve esse novo formato.

- [ ] **Step 1: Schema**

Em `worker/schema.sql`, na tabela `inscricoes`, logo depois da linha `  valor_centavos  INTEGER NOT NULL,` acrescentar:

```sql
  coberto_por     INTEGER REFERENCES inscricoes(id),
```

E acima do `CREATE TABLE IF NOT EXISTS inscricoes`, junto do comentário existente, acrescentar a linha de comentário (sem `;`):

```sql
-- coberto_por aponta para a primeira inscrição da mesma pessoa: R$ 80 é por pessoa no evento todo
```

- [ ] **Step 2: Escrever os testes que falham**

Em `worker/test/dbInscricoes.test.js`:

1. No teste "grava individual e devolve o resumo para a tela de PIX", trocar o objeto esperado de `atletas` por:

```js
      atletas: [{ nome: "Ana Souza", ordem: null, valorCentavos: 8000, cobertoProva: null }],
```

2. Acrescentar, no fim do arquivo:

```js
describe("valor por pessoa no evento todo", () => {
  it("a segunda prova da mesma pessoa sai sem custo e aponta para a primeira", async () => {
    await criarInscricao(env.DB, inscricao(INDIVIDUAL));
    const segunda = await criarInscricao(
      env.DB,
      inscricao({ ...INDIVIDUAL, prova: "travessia_4k", nome: "ANA souza" })
    );
    expect(segunda.atletas[0]).toEqual({
      nome: "ANA souza",
      ordem: null,
      valorCentavos: 0,
      cobertoProva: "travessia_2k",
    });
    expect(segunda.totalCentavos).toBe(0);

    const [primeira, coberta] = await listarInscricoes(env.DB, { admin: true });
    expect(coberta).toMatchObject({
      prova: "travessia_4k",
      valorCentavos: 0,
      cobertoPor: primeira.id,
      cobertoProva: "travessia_2k",
      isento: false,
    });
    expect(primeira).toMatchObject({ cobertoPor: null, cobertoProva: null, isento: false });
  });

  it("a inscrição coberta acompanha o pagamento da primeira na lista pública", async () => {
    await criarInscricao(env.DB, inscricao(INDIVIDUAL));
    await criarInscricao(env.DB, inscricao({ ...INDIVIDUAL, prova: "travessia_4k" }));
    let lista = await listarInscricoes(env.DB);
    expect(lista.map((i) => i.confirmado)).toEqual([false, false]);

    await marcarInscricaoPaga(env.DB, lista[0].id, true);
    lista = await listarInscricoes(env.DB);
    expect(lista.map((i) => i.confirmado)).toEqual([true, true]);
    // A chave pública continua a mesma: nada de coberto/valor exposto.
    expect(Object.keys(lista[1]).sort()).toEqual(
      ["confirmado", "equipe", "equipeId", "id", "nome", "ordem", "prova"].sort()
    );
  });

  it("na equipe, quem já está inscrito em outra prova não paga de novo", async () => {
    await criarInscricao(env.DB, inscricao(INDIVIDUAL)); // Ana na travessia 2 km
    const equipe = await criarInscricao(env.DB, inscricao(EQUIPE));
    // Ana coberta, Bruno 8000, Carla isenta (15 anos, IFSC), Davi 8000.
    expect(equipe.atletas.map((a) => a.valorCentavos)).toEqual([0, 8000, 0, 8000]);
    expect(equipe.atletas.map((a) => a.cobertoProva)).toEqual([
      "travessia_2k",
      null,
      null,
      null,
    ]);
    expect(equipe.totalCentavos).toBe(16000);
  });

  it("isento continua isento, sem apontar cobertura", async () => {
    const teen = { ...INDIVIDUAL, nome: "Teo Lima", nascimento: "2011-06-01" };
    await criarInscricao(env.DB, inscricao(teen));
    await criarInscricao(env.DB, inscricao({ ...teen, prova: "travessia_3k" }));
    const linhas = await listarInscricoes(env.DB, { admin: true });
    expect(linhas.map((l) => [l.valorCentavos, l.cobertoPor, l.isento])).toEqual([
      [0, null, true],
      [0, null, true],
    ]);
  });
});
```

Em `worker/test/inscricoes.api.test.js`:

1. No teste "cria inscrição individual e devolve o total", trocar o `atletas` esperado por:

```js
      atletas: [{ nome: "Ana Souza", ordem: null, valorCentavos: 8000, cobertoProva: null }],
```

2. Acrescentar dentro de `describe("POST /inscricoes", ...)`:

```js
  it("a mesma pessoa numa segunda prova não paga de novo", async () => {
    await postar(INDIVIDUAL);
    const r = await postar({ ...INDIVIDUAL, prova: "travessia_4k" });
    expect(r.status).toBe(201);
    const corpo = await r.json();
    expect(corpo.totalCentavos).toBe(0);
    expect(corpo.atletas[0].cobertoProva).toBe("travessia_3k");
  });

  it("convidado de 12 a 16 anos fora da assessoria e do IFSC paga", async () => {
    const r = await postar({
      ...INDIVIDUAL,
      nome: "Joana Teen",
      nascimento: "2011-06-01",
      origem: "Convidado",
    });
    expect((await r.json()).totalCentavos).toBe(8000);
  });
```

- [ ] **Step 3: Rodar e ver falhar**

Run: `cd worker && npx vitest run test/dbInscricoes.test.js test/inscricoes.api.test.js`
Expected: FAIL — retornos sem `cobertoProva`, segunda prova cobrando 8000, `cobertoPor` indefinido.

- [ ] **Step 4: Implementar em `worker/src/dbInscricoes.js`**

1. Trocar o comentário do topo e as duas constantes SQL por:

```js
// A consulta pública não seleciona whats, nascimento, origem nem valor — a
// separação acontece aqui, no SQL, como na listagem de pedidos. `confirmado`
// junta pago, isento e coberto para não revelar quem tem de 12 a 16 anos nem
// quem já pagou em outra prova. Uma inscrição coberta (`coberto_por`) herda o
// confirmado da primeira inscrição da pessoa.
const SQL_PUBLICO = `
  SELECT i.id, i.prova, i.equipe_id, i.ordem, i.nome, e.nome AS equipe,
         CASE
           WHEN i.coberto_por IS NOT NULL THEN
             CASE WHEN c.pago = 1 OR c.valor_centavos = 0 THEN 1 ELSE 0 END
           WHEN i.pago = 1 OR i.valor_centavos = 0 THEN 1
           ELSE 0
         END AS confirmado
    FROM inscricoes i
    LEFT JOIN equipes e ON e.id = i.equipe_id
    LEFT JOIN inscricoes c ON c.id = i.coberto_por
   ORDER BY i.id`;

const SQL_ADMIN = `
  SELECT i.id, i.prova, i.equipe_id, i.ordem, i.nome, e.nome AS equipe, i.sexo,
         i.nascimento, i.origem, i.whats, i.valor_centavos, i.pago, i.criado_em,
         i.coberto_por, c.prova AS coberto_prova
    FROM inscricoes i
    LEFT JOIN equipes e ON e.id = i.equipe_id
    LEFT JOIN inscricoes c ON c.id = i.coberto_por`;
```

2. Em `paraAdmin`, trocar a linha `isento: l.valor_centavos === 0,` por:

```js
    cobertoPor: l.coberto_por,
    cobertoProva: l.coberto_prova,
    isento: l.valor_centavos === 0 && l.coberto_por === null,
```

3. Logo depois de `jaInscrito`, acrescentar:

```js
// R$ 80 é por pessoa no evento todo (decisão do organizador, 22/11/2026). A
// primeira inscrição da pessoa — mesmo nome normalizado e nascimento, em
// qualquer prova — é a que paga; as seguintes apontam para ela.
export async function buscarCoberturas(db, atletas) {
  const coberturas = [];
  for (const a of atletas) {
    const linha = await db
      .prepare(
        `SELECT id, prova FROM inscricoes
          WHERE nome_norm = ? AND nascimento = ? AND coberto_por IS NULL
          ORDER BY id LIMIT 1`
      )
      .bind(a.nomeNorm, a.nascimento)
      .first();
    coberturas.push(linha ? { id: linha.id, prova: linha.prova } : null);
  }
  return coberturas;
}
```

4. Substituir `criarInscricao` inteira por:

```js
// Tudo num batch só: o D1 roda o batch como transação, então ou entram a
// equipe e os 4 atletas, ou nada. A busca de coberturas fica fora do batch:
// duas inscrições simultâneas da mesma pessoa podem sair as duas cobradas, e
// a organização acerta no painel.
export async function criarInscricao(db, inscricao, criadoEm = new Date().toISOString()) {
  const { prova, equipe, origem, whats } = inscricao;
  const coberturas = await buscarCoberturas(db, inscricao.atletas);
  const atletas = inscricao.atletas.map((a, i) => {
    const cobertura = coberturas[i];
    // Isento continua isento; quem já tem inscrição não paga de novo.
    if (cobertura && a.valorCentavos > 0) {
      return { ...a, valorCentavos: 0, cobertoPor: cobertura.id, cobertoProva: cobertura.prova };
    }
    return { ...a, cobertoPor: null, cobertoProva: null };
  });

  const comandos = [];
  const chave = equipe ? crypto.randomUUID() : null;

  if (equipe) {
    comandos.push(
      db
        .prepare(
          "INSERT INTO equipes (chave, prova, nome, origem, whats, criado_em) VALUES (?, ?, ?, ?, ?, ?)"
        )
        .bind(chave, prova, equipe.nome, origem, whats, criadoEm)
    );
  }

  const equipeId = chave ? "(SELECT id FROM equipes WHERE chave = ?)" : "NULL";
  for (const a of atletas) {
    comandos.push(
      db
        .prepare(
          `INSERT INTO inscricoes
             (prova, equipe_id, ordem, nome, nome_norm, sexo, nascimento, origem, whats, valor_centavos, coberto_por, pago, criado_em)
           VALUES (?, ${equipeId}, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
        )
        .bind(
          prova,
          ...(chave ? [chave] : []),
          a.ordem,
          a.nome,
          a.nomeNorm,
          a.sexo,
          a.nascimento,
          origem,
          whats,
          a.valorCentavos,
          a.cobertoPor,
          criadoEm
        )
    );
  }

  await db.batch(comandos);

  return {
    prova,
    equipe: equipe ? equipe.nome : null,
    atletas: atletas.map((a) => ({
      nome: a.nome,
      ordem: a.ordem,
      valorCentavos: a.valorCentavos,
      cobertoProva: a.cobertoProva,
    })),
    totalCentavos: atletas.reduce((soma, a) => soma + a.valorCentavos, 0),
  };
}
```

- [ ] **Step 5: Rodar e ver passar**

Run: `cd worker && npm test`
Expected: PASS em tudo.

- [ ] **Step 6: Commit**

```bash
git add worker/schema.sql worker/src/dbInscricoes.js worker/test/dbInscricoes.test.js worker/test/inscricoes.api.test.js
git commit -m "feat(worker): R$ 80 por pessoa no evento todo (inscricao coberta)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Página e documentação com as novas regras

**Files:**
- Modify: `raia.html`
- Modify: `README.md`
- Modify: `docs/superpowers/specs/2026-11-22-inscricoes-raia-design.md`

**Interfaces:**
- Consumes: `POST /inscricoes` devolve `atletas[i].cobertoProva` e `totalCentavos` com coberturas; `GET /admin/inscricoes` devolve `cobertoPor`, `cobertoProva`, `isento` (Task 2).

- [ ] **Step 1: Textos da página** (`raia.html`, trocas exatas)

| Trecho atual | Novo |
|---|---|
| `<p class="intro">R$ 80 por atleta em cada prova. Quem tem de 12 a 16 anos no dia do evento não paga.</p>` | `<p class="intro">R$ 80 por pessoa, valendo para todas as provas que fizer. Atletas de 12 a 16 anos da assessoria ou do IFSC não pagam.</p>` |
| `<p>2 km · 3 km · 4 km. Largada às 8h30, com o percurso marcado pelas boias da raia.</p>` | `<p>2 km · 3 km · 4 km. Largada em horário a combinar, depois dos revezamentos, para quem quiser fazer as duas provas.</p>` |
| `<p>Equipes de quatro atletas, mistas ou não.</p>` | `<p>Equipes de quatro atletas, mistas ou não: cada um nada 400 m e corre 2 km.</p>` |
| `<li><span class="hora">8h30</span><div><strong>Largada das travessias</strong><br><span class="desc">2 km, 3 km e 4 km.</span></div></li>` | `<li><span class="hora">A combinar</span><div><strong>Largada das travessias</strong><br><span class="desc">2 km, 3 km e 4 km, depois dos revezamentos, para quem fizer as duas provas.</span></div></li>` |
| `<p class="intro">R$ 80 por atleta em cada prova, pagos por PIX. Atletas de 12 a 16 anos no dia do evento não pagam. Inscrições até 04/12, às 23h59.</p>` | `<p class="intro">R$ 80 por pessoa, pagos por PIX, valendo para todas as provas: quem já se inscreveu numa prova não paga de novo nas outras. Atletas de 12 a 16 anos da assessoria ou do IFSC não pagam. Inscrições até 04/12, às 23h59.</p>` |
| `<p class="intro">Confirmado = PIX recebido pela organização (ou atleta isento). A conferência é manual e pode levar algumas horas.</p>` | `<p class="intro">Confirmado = PIX recebido pela organização (ou atleta isento). Quem está em mais de uma prova fica confirmado em todas quando o PIX é recebido. A conferência é manual e pode levar algumas horas.</p>` |
| `<select id="origemTipo"><option value="Assessoria Madruga">Da Assessoria Madruga</option><option value="convidado">Convidado</option></select>` | `<select id="origemTipo"><option value="Assessoria Madruga">Da Assessoria Madruga</option><option value="IFSC">Do IFSC</option><option value="convidado">Convidado (outro grupo)</option></select>` |
| `<div class="campo oculto" id="campoGrupo"><label for="grupo">Grupo ou de onde vem (opcional)</label><input id="grupo" maxlength="60" placeholder="Ex.: IFSC"></div>` | `<div class="campo oculto" id="campoGrupo"><label for="grupo">Grupo ou de onde vem (opcional)</label><input id="grupo" maxlength="60" placeholder="Ex.: equipe, clube, cidade"></div>` |

E no CSS, logo depois de `.resumo .total{...}`, acrescentar:

```css
  .resumo .nota{margin:8px 0 0; color:var(--nevoa); font-size:13.5px; line-height:1.5;}
```

- [ ] **Step 2: Regra de valor no JS**

1. Trocar a função `valorDe` por (espelha `valorCentavos`/`origemIsenta` do Worker):

```js
  // Espelha ORIGENS_ISENTAS de worker/src/validacaoInscricao.js.
  const ORIGENS_ISENTAS = ['Assessoria Madruga', 'IFSC'];

  function normalizar(texto){
    return String(texto || '').normalize('NFD').replace(/[̀-ͯ]/g, '')
      .toLowerCase().replace(/\s+/g, ' ').trim();
  }

  function origemIsenta(origem){
    const alvo = normalizar(origem);
    return ORIGENS_ISENTAS.some(function(o){ return normalizar(o) === alvo; });
  }

  function valorDe(idade, origem){
    return idade >= 12 && idade <= 16 && origemIsenta(origem) ? 0 : VALOR;
  }
```

2. No bloco `// ---- formulario ----`, acrescentar logo depois de `function provaAtual(){...}`:

```js
  function origemAtual(){
    return $('origemTipo').value === 'convidado'
      ? ($('grupo').value.trim() || 'Convidado')
      : $('origemTipo').value;
  }
```

3. Em `atualizarResumo`, trocar `const valor = valorDe(idade);` por `const valor = valorDe(idade, origemAtual());`, trocar o texto `Isento (12–16 anos)` por `Isento (12–16 anos, assessoria ou IFSC)`, e trocar a montagem final do resumo por:

```js
    resumo.innerHTML = '<ul>' + itens.join('') + '</ul>' +
      '<div class="total"><span>Total</span><span>' + reais(total) + '</span></div>' +
      '<p class="nota">Já inscrito em outra prova? Não paga de novo: o valor final aparece na confirmação.</p>';
```

4. No `submit`, trocar as três linhas que montam `const origem = $('origemTipo').value === 'convidado' ? ... : 'Assessoria Madruga';` por `const origem = origemAtual();`.

5. Em `mostrarConfirmacao`, trocar a atribuição de `$('confTexto').innerHTML` por:

```js
    const cobertos = (dados.atletas || []).filter(function(a){ return a.cobertoProva; });
    const textoCobertos = cobertos.map(function(a){
      const outra = PROVAS[a.cobertoProva] ? PROVAS[a.cobertoProva].nome : a.cobertoProva;
      return '<strong>' + esc(a.nome) + '</strong> já estava inscrito(a) em ' + esc(outra);
    }).join('; ');
    $('confTexto').innerHTML = (dados.equipe
        ? 'Equipe <strong>' + esc(dados.equipe) + '</strong> inscrita'
        : '<strong>' + esc(dados.atletas[0].nome) + '</strong> inscrito(a)') +
      ' em <strong>' + esc(nomeProva) + '</strong>.' +
      (cobertos.length ? ' ' + textoCobertos + ': sem custo adicional.' : '') +
      (dados.totalCentavos === 0 ? ' Não há nada a pagar: nos vemos no sábado!' : '');
```

6. No painel (`renderAdmin`), trocar a montagem de `pagamento` por:

```js
      let pagamento;
      if(i.cobertoPor){
        const outra = PROVAS[i.cobertoProva] ? PROVAS[i.cobertoProva].nome : i.cobertoProva;
        pagamento = '<span class="selo isento">Coberto · ' + esc(outra) + '</span>';
      } else if(i.isento){
        pagamento = '<span class="selo isento">Isento</span>';
      } else {
        pagamento = '<button type="button" class="botao-sec alterna-pago" data-id="' + esc(i.id) + '" data-pago="' + (i.pago ? '1' : '0') + '">' +
          (i.pago ? '✓ Pago · desfazer' : 'Marcar pago') + '</button>';
      }
```

(Os totais do painel continuam certos: inscrições cobertas têm `valorCentavos` 0 e `isento` false, então não somam nem contam como isentas.)

- [ ] **Step 3: Recriar o banco local e conferir no navegador**

O schema mudou e o D1 local tem as tabelas antigas:

```bash
cd worker
npx wrangler d1 execute madruga_pedidos --local --command "DROP TABLE IF EXISTS inscricoes; DROP TABLE IF EXISTS equipes;"
npx wrangler d1 execute madruga_pedidos --local --file=./schema.sql
```

Servidores locais: `wrangler dev --port 8787` (de `worker/`) e `python3 -m http.server 8000` (raiz). Painel local: `madruga` / `teste-local`.

Conferir (playwright-core + `/usr/bin/chromium-browser`, setup em `scratchpad/pw`), a 375 px e 1280 px:
1. Textos: travessias "horário a combinar"; aquathlon em equipe "cada um nada 400 m e corre 2 km"; programação com "A combinar"; "R$ 80 por pessoa".
2. "Você é" tem as 3 opções. Travessia, nascimento `2011-06-01`, "Do IFSC" → resumo "Isento"; "Convidado" → R$ 80,00; nota "Já inscrito em outra prova?..." aparece.
3. Inscrever Ana (1990-04-12) na Travessia 2 km → confirmação R$ 80,00. Inscrever a mesma Ana na Travessia 4 km → confirmação "Ana … já estava inscrito(a) em Travessia 2 km: sem custo adicional. Não há nada a pagar", sem bloco de PIX.
4. Lista pública: Ana nas duas travessias, ambas "Pendente". No painel: a segunda com selo "Coberto · Travessia 2 km" e sem botão; "a receber" = R$ 80,00. Marcar a primeira como paga → na lista pública as duas ficam "Confirmado".
5. Sem rolagem horizontal em 375 px; sem erros no console (fora 409/401 intencionais).

- [ ] **Step 4: README e spec**

`README.md`, seção "## Inscrições da raia (`/raia`)", trocar o parágrafo de regras por:

```markdown
Regras (em `worker/src/validacaoInscricao.js` e `worker/src/dbInscricoes.js`), definidas com o organizador em 22/11/2026: R$ 80 por pessoa no evento todo — a primeira inscrição da pessoa (mesmo nome e data de nascimento) paga e as demais saem sem custo, apontando para ela em `coberto_por`; de 12 a 16 anos no dia 05/12/2026, isento só para quem é da Assessoria Madruga ou do IFSC (`ORIGENS_ISENTAS`); menor de 12, recusado; revezamento misto sempre mulher, homem, mulher, homem; aquathlon em equipe: cada um dos 4 nada 400 m e corre 2 km; inscrições até 04/12/2026 às 23h59 (`PRAZO_INSCRICAO`).

Se a pessoa digitar nome ou data diferente numa segunda inscrição, ela é tratada como outra pessoa e cobrada de novo: a organização resolve marcando como pago no painel.
```

Em "## Decisões conscientes", acrescentar:

```markdown
- **`ORIGENS_ISENTAS` existe em dois lugares:** no `raia.html` e em `worker/src/validacaoInscricao.js`, como a lista de provas.
```

`docs/superpowers/specs/2026-11-22-inscricoes-raia-design.md`: acrescentar no fim:

```markdown
## Regras do organizador — 22/11/2026

Respostas do organizador, que substituem os requisitos 2 e 3 acima:

- **R$ 80 por pessoa no evento todo**, não por prova. A primeira inscrição da pessoa (nome normalizado + nascimento) paga; as seguintes ficam com valor 0 e `coberto_por` apontando para ela, e herdam o "Confirmado" dela na lista pública.
- **Isenção de 12 a 16 anos só para Assessoria Madruga e IFSC.** Convidado de outro grupo paga. Menor de 12 continua recusado.
- **Mais de uma prova:** permitido, "dentro do que der nos horários"; sem regra de bloqueio.
- **Aquathlon em equipe:** cada um dos 4 nada 400 m e corre 2 km.
- **Travessias:** largada em horário a combinar, depois dos revezamentos.
- Sem resposta (mantido): sem limite de vagas; comprovante no WhatsApp da assessoria.
```

- [ ] **Step 5: Commit**

```bash
git add raia.html README.md docs/superpowers/specs/2026-11-22-inscricoes-raia-design.md
git commit -m "feat(raia): valor por pessoa, isencao assessoria/IFSC e horarios do organizador

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```
