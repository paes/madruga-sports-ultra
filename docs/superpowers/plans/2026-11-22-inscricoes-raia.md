# Inscrições da Raia — Plano de Implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Página `/raia` com inscrições gravadas no D1 para a inauguração da raia (05/12/2026), lista pública e painel admin de pagamentos.

**Architecture:** Estende o Worker `madruga-pedidos` (rotas novas, duas tabelas novas no mesmo D1) e adiciona `raia.html`, arquivo único autocontido servido pelo Cloudflare Pages em `/raia`. O login de admin e o token são os mesmos da loja.

**Tech Stack:** Cloudflare Workers + D1, Vitest com `@cloudflare/vitest-pool-workers`, HTML/CSS/JS puro (sem build), Python 3 + Pillow só para converter a arte.

**Spec:** `docs/superpowers/specs/2026-11-22-inscricoes-raia-design.md`

## Global Constraints

- Data do evento: **sábado, 05/12/2026**; idade sempre calculada nesse dia.
- Prazo: `PRAZO_INSCRICAO = Date.parse("2026-12-04T23:59:59.999-03:00")`; depois disso, 403 "Inscrições encerradas."
- Valor: **8000 centavos (R$ 80) por atleta por prova**; 0 se a idade estiver entre 12 e 16 anos; menor de 12 é recusado; acima de 100 anos é data inválida.
- Revezamento misto: exatamente 4 atletas na ordem de sexo `F, M, F, M`. Aquathlon em equipe: 4 atletas, qualquer sexo.
- Limite: `LIMITE_INSCRICAO = 15` por IP por hora, escopo `inscricao:<hash>`, independente de pedidos e login.
- PIX: `alexvafmadruga@gmail.com`. WhatsApp da assessoria: `+55 48 9131-1234` (`wa.me/554891311234`).
- A lista pública nunca expõe `whats`, `nascimento`, `origem`, `valor_centavos` nem a diferença entre pago e isento (os dois saem como `confirmado: true`).
- CORS só para `https://madruga-sports.pages.dev`, mais `env.ORIGEM_DEV` quando definido (apenas no desenvolvimento local; nunca em produção).
- A lista de provas fica duplicada em `worker/src/validacaoInscricao.js` (`PROVAS`) e em `raia.html` (`PROVAS`); as duas precisam mudar juntas.
- Textos e comentários em português, no tom do código existente. Commits terminam com `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Não fazer deploy sem o usuário autorizar** (Task 8).

## Mapa de arquivos

| Arquivo | Responsabilidade |
|---|---|
| `worker/src/validacaoInscricao.js` (novo) | Provas, regras de idade/valor/prazo, `validarInscricao`. Sem acesso a banco. |
| `worker/src/dbInscricoes.js` (novo) | SQL das inscrições: criar (batch atômico), listar pública/admin, marcar pago, checar duplicata. |
| `worker/src/rateLimit.js` | + `LIMITE_INSCRICAO`, `escopoInscricao`. |
| `worker/src/index.js` | + rotas de inscrição, `lerJson`, CORS com `ORIGEM_DEV`. |
| `worker/schema.sql` | + tabelas `equipes` e `inscricoes`. |
| `worker/test/helpers.js` | `limparBanco` também limpa as tabelas novas. |
| `worker/test/validacaoInscricao.test.js` (novo) | Regras puras. |
| `worker/test/dbInscricoes.test.js` (novo) | Persistência, atomicidade, não vazamento. |
| `worker/test/inscricoes.api.test.js` (novo) | Rotas HTTP ponta a ponta. |
| `raia.html` (novo) | Página do evento: informação, formulário, confirmação/PIX, lista, painel. |
| `assets/arte-raia.jpg` (novo) | Arte oficial convertida da imagem enviada pelo usuário. |
| `index.html` | Banner apontando para `/raia`. |
| `README.md`, `.gitignore` | Documentação e arquivos locais de desenvolvimento. |

---

### Task 1: Regras de inscrição (validação pura)

**Files:**
- Create: `worker/src/validacaoInscricao.js`
- Test: `worker/test/validacaoInscricao.test.js`

**Interfaces:**
- Produces:
  - `PROVAS: Record<string, { nome: string, tipo: "individual" | "equipe", ordemSexo?: ("F"|"M")[] }>`
  - `DATA_EVENTO = { ano: 2026, mes: 12, dia: 5 }`, `PRAZO_INSCRICAO: number`, `VALOR_CENTAVOS = 8000`, `IDADE_MINIMA = 12`, `IDADE_ISENTA_MAX = 16`, `IDADE_MAXIMA = 100`
  - `normalizarNome(nome: string): string`
  - `idadeNoEvento(nascimento: string): number | null`
  - `valorCentavos(idade: number): number`
  - `validarInscricao(corpo: unknown, agora?: number)` →
    `{ ok: false, status: 400 | 403, erro: string }` ou
    `{ ok: true, inscricao: { prova, equipe: { nome } | null, origem, whats, atletas: Atleta[], totalCentavos } }`
    onde `Atleta = { nome, nomeNorm, sexo: "F"|"M", nascimento: "AAAA-MM-DD", ordem: 1..4 | null, valorCentavos }`

- [ ] **Step 1: Escrever os testes que falham**

`worker/test/validacaoInscricao.test.js`:

```js
import { describe, expect, it } from "vitest";
import {
  PRAZO_INSCRICAO,
  idadeNoEvento,
  normalizarNome,
  valorCentavos,
  validarInscricao,
} from "../src/validacaoInscricao.js";

const ANTES = Date.parse("2026-11-30T12:00:00-03:00");

const individual = (extra = {}) => ({
  prova: "travessia_3k",
  nome: "Ana Souza",
  sexo: "F",
  nascimento: "1990-04-12",
  whats: "(48) 99999-1234",
  origem: "Assessoria Madruga",
  experiencia: true,
  ...extra,
});

const equipe = (extra = {}) => ({
  prova: "revezamento_misto",
  equipe: "Tubarões",
  origem: "IFSC",
  whats: "48999991234",
  experiencia: true,
  atletas: [
    { nome: "Ana Souza", sexo: "F", nascimento: "1990-04-12" },
    { nome: "Bruno Lima", sexo: "M", nascimento: "1985-01-30" },
    { nome: "Carla Dias", sexo: "F", nascimento: "2011-06-01" },
    { nome: "Davi Rocha", sexo: "M", nascimento: "1979-12-05" },
  ],
  ...extra,
});

describe("idadeNoEvento", () => {
  it("conta o aniversário que cai no próprio dia do evento", () => {
    expect(idadeNoEvento("2014-12-05")).toBe(12);
    expect(idadeNoEvento("2014-12-06")).toBe(11);
    expect(idadeNoEvento("2009-12-06")).toBe(16);
    expect(idadeNoEvento("2009-12-05")).toBe(17);
  });

  it("recusa datas impossíveis ou fora do formato", () => {
    expect(idadeNoEvento("2010-02-30")).toBeNull();
    expect(idadeNoEvento("12/04/1990")).toBeNull();
    // Date.UTC trata anos < 100 como 19xx; a checagem de ida e volta pega isso.
    expect(idadeNoEvento("0050-01-01")).toBeNull();
    expect(idadeNoEvento(undefined)).toBeNull();
  });
});

describe("valorCentavos", () => {
  it("isenta de 12 a 16 anos e cobra R$ 80 a partir de 17", () => {
    expect(valorCentavos(12)).toBe(0);
    expect(valorCentavos(16)).toBe(0);
    expect(valorCentavos(17)).toBe(8000);
    expect(valorCentavos(45)).toBe(8000);
  });
});

describe("normalizarNome", () => {
  it("ignora caixa, acento e espaço sobrando", () => {
    expect(normalizarNome("  João   da SILVA ")).toBe("joao da silva");
  });
});

describe("validarInscricao — individual", () => {
  it("aceita e devolve só os campos permitidos, com valor do servidor", () => {
    const r = validarInscricao(individual({ valorCentavos: 0, pago: true }), ANTES);
    expect(r.ok).toBe(true);
    expect(r.inscricao).toEqual({
      prova: "travessia_3k",
      equipe: null,
      origem: "Assessoria Madruga",
      whats: "48999991234",
      atletas: [
        {
          nome: "Ana Souza",
          nomeNorm: "ana souza",
          sexo: "F",
          nascimento: "1990-04-12",
          ordem: null,
          valorCentavos: 8000,
        },
      ],
      totalCentavos: 8000,
    });
  });

  it("isenta quem tem de 12 a 16 anos no dia do evento", () => {
    const r = validarInscricao(individual({ nascimento: "2011-06-01" }), ANTES);
    expect(r.inscricao.atletas[0].valorCentavos).toBe(0);
    expect(r.inscricao.totalCentavos).toBe(0);
  });

  it("recusa menor de 12 anos citando o nome", () => {
    const r = validarInscricao(individual({ nascimento: "2015-01-01" }), ANTES);
    expect(r).toMatchObject({ ok: false, status: 400 });
    expect(r.erro).toContain("Ana Souza");
    expect(r.erro).toContain("menos de 12");
  });

  it("usa 'Convidado' quando a origem vem vazia", () => {
    const r = validarInscricao(individual({ origem: "   " }), ANTES);
    expect(r.inscricao.origem).toBe("Convidado");
  });

  it.each([
    ["prova inexistente", { prova: "maratona" }],
    ["prova herdada do prototype", { prova: "__proto__" }],
    ["sem declaração de experiência", { experiencia: undefined }],
    ["experiência como texto", { experiencia: "true" }],
    ["WhatsApp curto", { whats: "123" }],
    ["WhatsApp ausente", { whats: undefined }],
    ["sexo inválido", { sexo: "X" }],
    ["nome curto", { nome: "Al" }],
    ["nome longo", { nome: "A".repeat(81) }],
    ["origem longa", { origem: "O".repeat(61) }],
    ["data impossível", { nascimento: "1990-02-30" }],
    ["data no futuro", { nascimento: "2027-01-01" }],
    ["idade acima de 100", { nascimento: "1920-01-01" }],
  ])("recusa %s com 400", (_, extra) => {
    const r = validarInscricao(individual(extra), ANTES);
    expect(r).toMatchObject({ ok: false, status: 400 });
    expect(typeof r.erro).toBe("string");
  });

  it("recusa corpo que não é objeto", () => {
    expect(validarInscricao(null, ANTES)).toMatchObject({ ok: false, status: 400 });
    expect(validarInscricao([], ANTES)).toMatchObject({ ok: false, status: 400 });
  });
});

describe("validarInscricao — prazo", () => {
  it("aceita até o último milissegundo de 04/12", () => {
    expect(validarInscricao(individual(), PRAZO_INSCRICAO).ok).toBe(true);
  });

  it("recusa com 403 depois do prazo", () => {
    const r = validarInscricao(individual(), PRAZO_INSCRICAO + 1);
    expect(r).toEqual({ ok: false, status: 403, erro: "Inscrições encerradas." });
  });
});

describe("validarInscricao — equipe", () => {
  it("aceita revezamento misto na ordem F, M, F, M e numera as pernas", () => {
    const r = validarInscricao(equipe(), ANTES);
    expect(r.ok).toBe(true);
    expect(r.inscricao.equipe).toEqual({ nome: "Tubarões" });
    expect(r.inscricao.atletas.map((a) => a.ordem)).toEqual([1, 2, 3, 4]);
    expect(r.inscricao.atletas.map((a) => a.valorCentavos)).toEqual([8000, 8000, 0, 8000]);
    expect(r.inscricao.totalCentavos).toBe(24000);
    expect(r.inscricao.origem).toBe("IFSC");
  });

  it("recusa revezamento misto fora da ordem", () => {
    const corpo = equipe();
    [corpo.atletas[0], corpo.atletas[1]] = [corpo.atletas[1], corpo.atletas[0]];
    const r = validarInscricao(corpo, ANTES);
    expect(r).toMatchObject({ ok: false, status: 400 });
    expect(r.erro).toContain("mulher, homem, mulher, homem");
  });

  it("aceita aquathlon em equipe com qualquer combinação de sexo", () => {
    const corpo = equipe({ prova: "aquathlon_equipe" });
    corpo.atletas.forEach((a) => (a.sexo = "M"));
    expect(validarInscricao(corpo, ANTES).ok).toBe(true);
  });

  it("recusa equipe com 3 ou 5 atletas", () => {
    const tres = equipe();
    tres.atletas.pop();
    const cinco = equipe({ prova: "aquathlon_equipe" });
    cinco.atletas.push({ nome: "Eva Melo", sexo: "F", nascimento: "1992-03-03" });
    expect(validarInscricao(tres, ANTES)).toMatchObject({ ok: false, status: 400 });
    expect(validarInscricao(cinco, ANTES)).toMatchObject({ ok: false, status: 400 });
  });

  it("recusa o mesmo atleta duas vezes na equipe", () => {
    const corpo = equipe({ prova: "aquathlon_equipe" });
    corpo.atletas[2] = { ...corpo.atletas[0], nome: "ANA  SOUZA" };
    const r = validarInscricao(corpo, ANTES);
    expect(r).toMatchObject({ ok: false, status: 400 });
    expect(r.erro).toContain("repetido");
  });

  it("recusa nome de equipe curto e identifica o atleta com problema", () => {
    expect(validarInscricao(equipe({ equipe: "A" }), ANTES)).toMatchObject({ ok: false });
    const corpo = equipe();
    corpo.atletas[1].nascimento = "2016-01-01";
    expect(validarInscricao(corpo, ANTES).erro).toContain("Bruno Lima");
  });
});
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `cd worker && npx vitest run test/validacaoInscricao.test.js`
Expected: FAIL — `Failed to load url ../src/validacaoInscricao.js` (o arquivo não existe).

- [ ] **Step 3: Implementar**

`worker/src/validacaoInscricao.js`:

```js
// Espelha a constante PROVAS do raia.html. Se uma prova mudar, os dois mudam
// juntos — senão a página oferece uma prova que a API recusa.
export const PROVAS = {
  travessia_2k: { nome: "Travessia 2 km", tipo: "individual" },
  travessia_3k: { nome: "Travessia 3 km", tipo: "individual" },
  travessia_4k: { nome: "Travessia 4 km", tipo: "individual" },
  aquathlon_solo: { nome: "Aquathlon 400 m + 2 km", tipo: "individual" },
  // Sempre larga uma mulher, depois homem, mulher, homem.
  revezamento_misto: {
    nome: "Revezamento misto 4×400 m",
    tipo: "equipe",
    ordemSexo: ["F", "M", "F", "M"],
  },
  aquathlon_equipe: { nome: "Aquathlon 4×400 m / 2 km", tipo: "equipe" },
};

export const DATA_EVENTO = { ano: 2026, mes: 12, dia: 5 };
// Último instante de 04/12 no horário de Brasília.
export const PRAZO_INSCRICAO = Date.parse("2026-12-04T23:59:59.999-03:00");
export const VALOR_CENTAVOS = 8000;
export const IDADE_MINIMA = 12;
export const IDADE_ISENTA_MAX = 16;
export const IDADE_MAXIMA = 100;

const LIMITES = { nome: 80, equipe: 60, origem: 60 };

const texto = (v) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ") : "");
const falha = (erro, status = 400) => ({ ok: false, status, erro });

export function normalizarNome(nome) {
  return nome
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

// Idade completa no dia do evento, ou null se a data não existir.
export function idadeNoEvento(nascimento) {
  if (typeof nascimento !== "string") return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(nascimento);
  if (!m) return null;
  const ano = Number(m[1]);
  const mes = Number(m[2]);
  const dia = Number(m[3]);
  const data = new Date(Date.UTC(ano, mes - 1, dia));
  // Ida e volta: pega 30/02, mês 13 e anos < 100 (que o Date vira 19xx).
  if (
    data.getUTCFullYear() !== ano ||
    data.getUTCMonth() !== mes - 1 ||
    data.getUTCDate() !== dia
  ) {
    return null;
  }
  let idade = DATA_EVENTO.ano - ano;
  if (mes > DATA_EVENTO.mes || (mes === DATA_EVENTO.mes && dia > DATA_EVENTO.dia)) {
    idade -= 1;
  }
  return idade;
}

export function valorCentavos(idade) {
  return idade >= IDADE_MINIMA && idade <= IDADE_ISENTA_MAX ? 0 : VALOR_CENTAVOS;
}

function validarAtleta(bruto, rotulo) {
  if (!bruto || typeof bruto !== "object") return falha(`${rotulo}: dados inválidos.`);
  const nome = texto(bruto.nome);
  if (nome.length < 3 || nome.length > LIMITES.nome) {
    return falha(`${rotulo}: o nome deve ter de 3 a ${LIMITES.nome} caracteres.`);
  }
  const sexo = bruto.sexo;
  if (sexo !== "F" && sexo !== "M") return falha(`${rotulo}: sexo inválido.`);
  const nascimento = typeof bruto.nascimento === "string" ? bruto.nascimento : "";
  const idade = idadeNoEvento(nascimento);
  if (idade === null || idade < 0 || idade > IDADE_MAXIMA) {
    return falha(`${rotulo}: data de nascimento inválida.`);
  }
  if (idade < IDADE_MINIMA) {
    return falha(`${nome} tem menos de 12 anos no dia do evento e não pode participar.`);
  }
  return {
    ok: true,
    atleta: {
      nome,
      nomeNorm: normalizarNome(nome),
      sexo,
      nascimento,
      valorCentavos: valorCentavos(idade),
    },
  };
}

export function validarInscricao(corpo, agora = Date.now()) {
  if (!corpo || typeof corpo !== "object" || Array.isArray(corpo)) {
    return falha("Corpo inválido.");
  }
  if (agora > PRAZO_INSCRICAO) return falha("Inscrições encerradas.", 403);

  const prova = texto(corpo.prova);
  if (!Object.hasOwn(PROVAS, prova)) return falha("Prova inválida.");
  const def = PROVAS[prova];
  const emEquipe = def.tipo === "equipe";

  if (corpo.experiencia !== true) {
    return falha("Confirme a declaração de experiência em águas abertas.");
  }
  const whats = typeof corpo.whats === "string" ? corpo.whats.replace(/\D/g, "") : "";
  if (whats.length < 10 || whats.length > 11) {
    return falha("WhatsApp inválido: use DDD + número.");
  }
  const origem = texto(corpo.origem) || "Convidado";
  if (origem.length > LIMITES.origem) return falha("Origem muito longa.");

  let equipe = null;
  let brutos;
  if (emEquipe) {
    const nomeEquipe = texto(corpo.equipe);
    if (nomeEquipe.length < 2 || nomeEquipe.length > LIMITES.equipe) {
      return falha(`O nome da equipe deve ter de 2 a ${LIMITES.equipe} caracteres.`);
    }
    if (!Array.isArray(corpo.atletas) || corpo.atletas.length !== 4) {
      return falha("A equipe precisa ter exatamente 4 atletas.");
    }
    equipe = { nome: nomeEquipe };
    brutos = corpo.atletas;
  } else {
    brutos = [{ nome: corpo.nome, sexo: corpo.sexo, nascimento: corpo.nascimento }];
  }

  const atletas = [];
  for (let i = 0; i < brutos.length; i++) {
    const r = validarAtleta(brutos[i], emEquipe ? `Atleta ${i + 1}` : "Atleta");
    if (!r.ok) return r;
    atletas.push({ ...r.atleta, ordem: emEquipe ? i + 1 : null });
  }

  if (def.ordemSexo && atletas.some((a, i) => a.sexo !== def.ordemSexo[i])) {
    return falha("No revezamento misto a ordem é mulher, homem, mulher, homem.");
  }
  const chaves = new Set(atletas.map((a) => `${a.nomeNorm}|${a.nascimento}`));
  if (chaves.size !== atletas.length) return falha("Atleta repetido na equipe.");

  // O valor é sempre do servidor: qualquer campo de preço no corpo é ignorado.
  const totalCentavos = atletas.reduce((soma, a) => soma + a.valorCentavos, 0);
  return { ok: true, inscricao: { prova, equipe, origem, whats, atletas, totalCentavos } };
}
```

- [ ] **Step 4: Rodar e ver passar**

Run: `cd worker && npx vitest run test/validacaoInscricao.test.js`
Expected: PASS em todos os testes do arquivo.

- [ ] **Step 5: Commit**

```bash
git add worker/src/validacaoInscricao.js worker/test/validacaoInscricao.test.js
git commit -m "feat(worker): regras de validacao das inscricoes da raia

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Banco das inscrições

**Files:**
- Modify: `worker/schema.sql` (acrescentar no fim)
- Modify: `worker/test/helpers.js` (`limparBanco`)
- Create: `worker/src/dbInscricoes.js`
- Test: `worker/test/dbInscricoes.test.js`

**Interfaces:**
- Consumes: `validarInscricao`, `idadeNoEvento` (Task 1).
- Produces:
  - `jaInscrito(db, prova: string, atletas: Atleta[]): Promise<string | null>` — nome do primeiro atleta já inscrito nessa prova, ou null.
  - `criarInscricao(db, inscricao, criadoEm?: string): Promise<{ prova, equipe: string | null, atletas: { nome, ordem, valorCentavos }[], totalCentavos }>` — lança erro do D1 se algo falhar (nada fica gravado).
  - `listarInscricoes(db, { admin?: boolean })`:
    - pública: `{ id, prova, equipeId, equipe, ordem, nome, confirmado }[]`
    - admin: `{ id, prova, equipeId, equipe, ordem, nome, sexo, nascimento, idade, origem, whats, valorCentavos, pago, isento, ts }[]`
  - `marcarInscricaoPaga(db, id: number, pago: boolean): Promise<LinhaAdmin | null>`

- [ ] **Step 1: Acrescentar as tabelas ao `worker/schema.sql`**

Acrescentar ao fim do arquivo, sem mexer no que existe. Sem `;` dentro de comentários (o helper de teste separa os comandos por `;`):

```sql

-- Inscrições da inauguração da raia (05/12/2026).
-- `chave` é um UUID gerado pelo Worker para ligar os atletas à equipe dentro
-- do mesmo batch, sem depender de last_insert_rowid.
CREATE TABLE IF NOT EXISTS equipes (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  chave      TEXT    NOT NULL UNIQUE,
  prova      TEXT    NOT NULL,
  nome       TEXT    NOT NULL,
  origem     TEXT    NOT NULL,
  whats      TEXT    NOT NULL,
  criado_em  TEXT    NOT NULL
);

-- Uma linha por atleta. Em prova individual, equipe_id e ordem ficam NULL.
CREATE TABLE IF NOT EXISTS inscricoes (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  prova           TEXT    NOT NULL,
  equipe_id       INTEGER REFERENCES equipes(id),
  ordem           INTEGER,
  nome            TEXT    NOT NULL,
  nome_norm       TEXT    NOT NULL,
  sexo            TEXT    NOT NULL CHECK (sexo IN ('F', 'M')),
  nascimento      TEXT    NOT NULL,
  origem          TEXT    NOT NULL,
  whats           TEXT    NOT NULL,
  valor_centavos  INTEGER NOT NULL,
  pago            INTEGER NOT NULL DEFAULT 0,
  criado_em       TEXT    NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_inscricoes_unica ON inscricoes (prova, nome_norm, nascimento);
```

- [ ] **Step 2: Atualizar `limparBanco` em `worker/test/helpers.js`**

Substituir a função por (inscrições antes de equipes por causa da foreign key, que o D1 aplica):

```js
export async function limparBanco(db) {
  await db.prepare("DELETE FROM inscricoes").run();
  await db.prepare("DELETE FROM equipes").run();
  await db.prepare("DELETE FROM pedidos").run();
  await db.prepare("DELETE FROM rate_limit").run();
}
```

Run: `cd worker && npm test`
Expected: os 73 testes antigos + os da Task 1 continuam passando (o schema novo carrega sem erro).

- [ ] **Step 3: Escrever os testes que falham**

`worker/test/dbInscricoes.test.js`:

```js
import { env } from "cloudflare:test";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  criarInscricao,
  jaInscrito,
  listarInscricoes,
  marcarInscricaoPaga,
} from "../src/dbInscricoes.js";
import { validarInscricao } from "../src/validacaoInscricao.js";
import { aplicarSchema, limparBanco } from "./helpers.js";

const ANTES = Date.parse("2026-11-30T12:00:00-03:00");

function inscricao(corpo) {
  const r = validarInscricao(corpo, ANTES);
  if (!r.ok) throw new Error(`fixture inválida: ${r.erro}`);
  return r.inscricao;
}

const INDIVIDUAL = {
  prova: "travessia_2k",
  nome: "Ana Souza",
  sexo: "F",
  nascimento: "1990-04-12",
  whats: "48999991234",
  origem: "Assessoria Madruga",
  experiencia: true,
};

const EQUIPE = {
  prova: "revezamento_misto",
  equipe: "Tubarões",
  origem: "IFSC",
  whats: "48988887777",
  experiencia: true,
  atletas: [
    { nome: "Ana Souza", sexo: "F", nascimento: "1990-04-12" },
    { nome: "Bruno Lima", sexo: "M", nascimento: "1985-01-30" },
    { nome: "Carla Dias", sexo: "F", nascimento: "2011-06-01" },
    { nome: "Davi Rocha", sexo: "M", nascimento: "1979-12-05" },
  ],
};

const contar = async (tabela) =>
  (await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${tabela}`).first()).n;

beforeAll(() => aplicarSchema(env.DB));
beforeEach(() => limparBanco(env.DB));

describe("criarInscricao", () => {
  it("grava individual e devolve o resumo para a tela de PIX", async () => {
    const criada = await criarInscricao(env.DB, inscricao(INDIVIDUAL));
    expect(criada).toEqual({
      prova: "travessia_2k",
      equipe: null,
      atletas: [{ nome: "Ana Souza", ordem: null, valorCentavos: 8000 }],
      totalCentavos: 8000,
    });
    expect(await contar("inscricoes")).toBe(1);
    expect(await contar("equipes")).toBe(0);
  });

  it("grava a equipe e liga os 4 atletas a ela, na ordem", async () => {
    await criarInscricao(env.DB, inscricao(EQUIPE));
    const { results } = await env.DB
      .prepare("SELECT equipe_id, ordem, whats, origem FROM inscricoes ORDER BY ordem")
      .all();
    const equipeRow = await env.DB.prepare("SELECT id FROM equipes").first();
    expect(results).toHaveLength(4);
    expect(results.map((r) => r.ordem)).toEqual([1, 2, 3, 4]);
    expect(new Set(results.map((r) => r.equipe_id))).toEqual(new Set([equipeRow.id]));
    // Atletas herdam WhatsApp do responsável e origem da equipe.
    expect(results.every((r) => r.whats === "48988887777" && r.origem === "IFSC")).toBe(true);
  });

  it("é atômica: se um atleta falha, nem a equipe nem os outros ficam", async () => {
    const quebrada = inscricao(EQUIPE);
    quebrada.atletas[2] = { ...quebrada.atletas[2], sexo: "X" }; // viola o CHECK
    await expect(criarInscricao(env.DB, quebrada)).rejects.toThrow();
    expect(await contar("inscricoes")).toBe(0);
    expect(await contar("equipes")).toBe(0);
  });

  it("o índice único barra o mesmo atleta duas vezes na mesma prova", async () => {
    await criarInscricao(env.DB, inscricao(INDIVIDUAL));
    await expect(criarInscricao(env.DB, inscricao(INDIVIDUAL))).rejects.toThrow(/UNIQUE/);
  });

  it("permite o mesmo atleta em provas diferentes", async () => {
    await criarInscricao(env.DB, inscricao(INDIVIDUAL));
    await criarInscricao(env.DB, inscricao({ ...INDIVIDUAL, prova: "travessia_4k" }));
    expect(await contar("inscricoes")).toBe(2);
  });
});

describe("jaInscrito", () => {
  it("acha o atleta ignorando caixa e acento, só na mesma prova", async () => {
    await criarInscricao(env.DB, inscricao(INDIVIDUAL));
    const mesmo = inscricao({ ...INDIVIDUAL, nome: "ANA  souza" });
    expect(await jaInscrito(env.DB, "travessia_2k", mesmo.atletas)).toBe("ANA souza");
    expect(await jaInscrito(env.DB, "travessia_3k", mesmo.atletas)).toBeNull();
  });
});

describe("listarInscricoes", () => {
  it("a lista pública traz só os campos públicos", async () => {
    await criarInscricao(env.DB, inscricao(EQUIPE));
    const lista = await listarInscricoes(env.DB);
    expect(lista).toHaveLength(4);
    for (const item of lista) {
      expect(Object.keys(item).sort()).toEqual(
        ["confirmado", "equipe", "equipeId", "id", "nome", "ordem", "prova"].sort()
      );
    }
    const texto = JSON.stringify(lista);
    expect(texto).not.toContain("48988887777");
    expect(texto).not.toContain("1990-04-12");
    expect(texto).not.toContain("IFSC");
    expect(lista[0].equipe).toBe("Tubarões");
  });

  it("isento sai confirmado igual a quem pagou; pagante começa pendente", async () => {
    await criarInscricao(env.DB, inscricao(EQUIPE));
    const lista = await listarInscricoes(env.DB);
    const porNome = Object.fromEntries(lista.map((i) => [i.nome, i.confirmado]));
    expect(porNome).toEqual({
      "Ana Souza": false,
      "Bruno Lima": false,
      "Carla Dias": true,
      "Davi Rocha": false,
    });
  });

  it("a lista admin traz idade, contato, valor e isenção", async () => {
    await criarInscricao(env.DB, inscricao(EQUIPE));
    const carla = (await listarInscricoes(env.DB, { admin: true })).find(
      (i) => i.nome === "Carla Dias"
    );
    expect(carla).toMatchObject({
      prova: "revezamento_misto",
      equipe: "Tubarões",
      ordem: 3,
      sexo: "F",
      nascimento: "2011-06-01",
      idade: 15,
      origem: "IFSC",
      whats: "48988887777",
      valorCentavos: 0,
      pago: false,
      isento: true,
    });
  });
});

describe("marcarInscricaoPaga", () => {
  it("alterna o pago e reflete na lista pública", async () => {
    await criarInscricao(env.DB, inscricao(INDIVIDUAL));
    const [{ id }] = await listarInscricoes(env.DB);
    const atual = await marcarInscricaoPaga(env.DB, id, true);
    expect(atual).toMatchObject({ id, pago: true, whats: "48999991234" });
    expect((await listarInscricoes(env.DB))[0].confirmado).toBe(true);
    expect((await marcarInscricaoPaga(env.DB, id, false)).pago).toBe(false);
  });

  it("devolve null para id inexistente", async () => {
    expect(await marcarInscricaoPaga(env.DB, 99999, true)).toBeNull();
  });
});
```

- [ ] **Step 4: Rodar e ver falhar**

Run: `cd worker && npx vitest run test/dbInscricoes.test.js`
Expected: FAIL — `Failed to load url ../src/dbInscricoes.js`.

- [ ] **Step 5: Implementar**

`worker/src/dbInscricoes.js`:

```js
import { idadeNoEvento } from "./validacaoInscricao.js";

// A consulta pública não seleciona whats, nascimento, origem nem valor — a
// separação acontece aqui, no SQL, como na listagem de pedidos. `confirmado`
// junta pago e isento para não revelar quem tem de 12 a 16 anos.
const SQL_PUBLICO = `
  SELECT i.id, i.prova, i.equipe_id, i.ordem, i.nome, e.nome AS equipe,
         CASE WHEN i.pago = 1 OR i.valor_centavos = 0 THEN 1 ELSE 0 END AS confirmado
    FROM inscricoes i
    LEFT JOIN equipes e ON e.id = i.equipe_id
   ORDER BY i.id`;

const SQL_ADMIN = `
  SELECT i.id, i.prova, i.equipe_id, i.ordem, i.nome, e.nome AS equipe, i.sexo,
         i.nascimento, i.origem, i.whats, i.valor_centavos, i.pago, i.criado_em
    FROM inscricoes i
    LEFT JOIN equipes e ON e.id = i.equipe_id`;

function paraPublico(l) {
  return {
    id: l.id,
    prova: l.prova,
    equipeId: l.equipe_id,
    equipe: l.equipe,
    ordem: l.ordem,
    nome: l.nome,
    confirmado: l.confirmado === 1,
  };
}

function paraAdmin(l) {
  return {
    id: l.id,
    prova: l.prova,
    equipeId: l.equipe_id,
    equipe: l.equipe,
    ordem: l.ordem,
    nome: l.nome,
    sexo: l.sexo,
    nascimento: l.nascimento,
    idade: idadeNoEvento(l.nascimento),
    origem: l.origem,
    whats: l.whats,
    valorCentavos: l.valor_centavos,
    pago: l.pago === 1,
    isento: l.valor_centavos === 0,
    ts: l.criado_em,
  };
}

export async function jaInscrito(db, prova, atletas) {
  for (const a of atletas) {
    const linha = await db
      .prepare(
        "SELECT 1 AS x FROM inscricoes WHERE prova = ? AND nome_norm = ? AND nascimento = ? LIMIT 1"
      )
      .bind(prova, a.nomeNorm, a.nascimento)
      .first();
    if (linha) return a.nome;
  }
  return null;
}

// Tudo num batch só: o D1 roda o batch como transação, então ou entram a
// equipe e os 4 atletas, ou nada.
export async function criarInscricao(db, inscricao, criadoEm = new Date().toISOString()) {
  const { prova, equipe, origem, whats, atletas, totalCentavos } = inscricao;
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
             (prova, equipe_id, ordem, nome, nome_norm, sexo, nascimento, origem, whats, valor_centavos, pago, criado_em)
           VALUES (?, ${equipeId}, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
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
          criadoEm
        )
    );
  }

  await db.batch(comandos);

  return {
    prova,
    equipe: equipe ? equipe.nome : null,
    atletas: atletas.map((a) => ({ nome: a.nome, ordem: a.ordem, valorCentavos: a.valorCentavos })),
    totalCentavos,
  };
}

export async function listarInscricoes(db, { admin = false } = {}) {
  const sql = admin ? `${SQL_ADMIN} ORDER BY i.id` : SQL_PUBLICO;
  const { results } = await db.prepare(sql).all();
  return results.map(admin ? paraAdmin : paraPublico);
}

export async function marcarInscricaoPaga(db, id, pago) {
  const { meta } = await db
    .prepare("UPDATE inscricoes SET pago = ? WHERE id = ?")
    .bind(pago ? 1 : 0, id)
    .run();
  if (meta.changes === 0) return null;
  const linha = await db.prepare(`${SQL_ADMIN} WHERE i.id = ?`).bind(id).first();
  // UPDATE e SELECT não são atômicos: se a linha sumir no meio, não encontrado.
  return linha ? paraAdmin(linha) : null;
}
```

- [ ] **Step 6: Rodar e ver passar**

Run: `cd worker && npm test`
Expected: PASS em tudo (antigos + Task 1 + Task 2).

- [ ] **Step 7: Commit**

```bash
git add worker/schema.sql worker/test/helpers.js worker/src/dbInscricoes.js worker/test/dbInscricoes.test.js
git commit -m "feat(worker): tabelas e consultas das inscricoes da raia

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Rotas HTTP, limite por IP e CORS de desenvolvimento

**Files:**
- Modify: `worker/src/rateLimit.js`
- Modify: `worker/src/index.js` (reescrita completa abaixo)
- Modify: `.gitignore`
- Test: `worker/test/inscricoes.api.test.js`

**Interfaces:**
- Consumes: `validarInscricao` (Task 1); `jaInscrito`, `criarInscricao`, `listarInscricoes`, `marcarInscricaoPaga` (Task 2).
- Produces (HTTP):
  - `POST /inscricoes` → 201 com o retorno de `criarInscricao`; 400/403/409/429 com `{ erro }`.
  - `GET /inscricoes` → 200 com a lista pública.
  - `GET /admin/inscricoes` (Bearer) → 200 com a lista admin; 401 sem token.
  - `PATCH /admin/inscricoes/:id` (Bearer, `{ pago: boolean }`) → 200 com a linha admin; 400/401/404.
  - `rateLimit.js`: `LIMITE_INSCRICAO = 15`, `escopoInscricao(ipHash) => "inscricao:" + ipHash`.
  - `env.ORIGEM_DEV` (opcional): segunda origem liberada no CORS.

- [ ] **Step 1: Escrever os testes que falham**

`worker/test/inscricoes.api.test.js`:

```js
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index.js";
import { sha256Hex } from "../src/auth.js";
import { aplicarSchema, limparBanco } from "./helpers.js";

const ORIGEM = "https://madruga-sports.pages.dev";
const SENHA = "senha-de-teste-123";
// Fixa o relógio antes do prazo: sem isso, a suíte inteira ficaria vermelha
// a partir de 05/12/2026.
const ANTES = new Date("2026-11-30T12:00:00-03:00");

async function chamar(caminho, opcoes = {}) {
  const request = new Request(`https://exemplo.com${caminho}`, {
    ...opcoes,
    headers: { Origin: ORIGEM, ...(opcoes.headers || {}) },
  });
  const ctx = createExecutionContext();
  const resposta = await worker.fetch(request, env, ctx);
  await waitOnExecutionContext(ctx);
  return resposta;
}

const postar = (corpo, ip = "198.51.100.10") =>
  chamar("/inscricoes", {
    method: "POST",
    headers: { "Content-Type": "application/json", "CF-Connecting-IP": ip },
    body: typeof corpo === "string" ? corpo : JSON.stringify(corpo),
  });

async function logar() {
  const r = await chamar("/admin/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ usuario: "madruga", senha: SENHA }),
  });
  return (await r.json()).token;
}

const INDIVIDUAL = {
  prova: "travessia_3k",
  nome: "Ana Souza",
  sexo: "F",
  nascimento: "1990-04-12",
  whats: "(48) 99999-1234",
  origem: "Assessoria Madruga",
  experiencia: true,
};

const EQUIPE = {
  prova: "revezamento_misto",
  equipe: "Tubarões do IFSC",
  origem: "IFSC",
  whats: "48988887777",
  experiencia: true,
  atletas: [
    { nome: "Ana Souza", sexo: "F", nascimento: "1990-04-12" },
    { nome: "Bruno Lima", sexo: "M", nascimento: "1985-01-30" },
    { nome: "Carla Dias", sexo: "F", nascimento: "2011-06-01" },
    { nome: "Davi Rocha", sexo: "M", nascimento: "1979-12-05" },
  ],
};

beforeAll(async () => {
  await aplicarSchema(env.DB);
  env.ADMIN_USER = "madruga";
  env.ADMIN_PASS_HASH = await sha256Hex(SENHA);
  env.TOKEN_SECRET = "segredo-hmac-de-teste";
  env.IP_SALT = "salt-de-teste";
});

beforeEach(async () => {
  await limparBanco(env.DB);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(ANTES);
});

afterEach(() => {
  vi.useRealTimers();
  delete env.ORIGEM_DEV;
});

describe("POST /inscricoes", () => {
  it("cria inscrição individual e devolve o total", async () => {
    const r = await postar(INDIVIDUAL);
    expect(r.status).toBe(201);
    expect(await r.json()).toEqual({
      prova: "travessia_3k",
      equipe: null,
      atletas: [{ nome: "Ana Souza", ordem: null, valorCentavos: 8000 }],
      totalCentavos: 8000,
    });
  });

  it("cria equipe com isento e cobra só os outros três", async () => {
    const r = await postar(EQUIPE);
    expect(r.status).toBe(201);
    const corpo = await r.json();
    expect(corpo.equipe).toBe("Tubarões do IFSC");
    expect(corpo.totalCentavos).toBe(24000);
  });

  it("devolve 400 com a mensagem da validação", async () => {
    const r = await postar({ ...INDIVIDUAL, nascimento: "2016-01-01" });
    expect(r.status).toBe(400);
    expect((await r.json()).erro).toContain("menos de 12");
  });

  it("devolve 400 para JSON inválido e para null", async () => {
    expect((await postar("{quebrado")).status).toBe(400);
    expect((await postar("null")).status).toBe(400);
  });

  it("devolve 403 depois do prazo", async () => {
    vi.setSystemTime(new Date("2026-12-05T00:00:00-03:00"));
    const r = await postar(INDIVIDUAL);
    expect(r.status).toBe(403);
    expect((await r.json()).erro).toBe("Inscrições encerradas.");
  });

  it("devolve 409 para atleta já inscrito na mesma prova", async () => {
    await postar(INDIVIDUAL);
    const r = await postar({ ...INDIVIDUAL, nome: "ana  SOUZA" });
    expect(r.status).toBe(409);
    expect((await r.json()).erro).toContain("já está inscrito");
  });
});

describe("GET /inscricoes", () => {
  it("não vaza telefone, nascimento, origem nem valor", async () => {
    await postar(EQUIPE);
    const r = await chamar("/inscricoes");
    expect(r.status).toBe(200);
    expect(r.headers.get("Cache-Control")).toBe("no-store");
    const texto = await r.text();
    expect(texto).not.toContain("48988887777");
    expect(texto).not.toContain("1990-04-12");
    // O nome da equipe contém "IFSC", então checamos a chave, não o valor.
    expect(texto).not.toContain('"origem"');
    expect(texto).not.toContain('"whats"');
    expect(texto).not.toContain("valor");
    expect(texto).not.toContain("pago");
    expect(JSON.parse(texto)).toHaveLength(4);
  });
});

describe("admin das inscrições", () => {
  it("GET /admin/inscricoes exige token", async () => {
    expect((await chamar("/admin/inscricoes")).status).toBe(401);
  });

  it("GET /admin/inscricoes traz contato e idade com token", async () => {
    await postar(INDIVIDUAL);
    const token = await logar();
    const r = await chamar("/admin/inscricoes", {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(r.status).toBe(200);
    const [item] = await r.json();
    expect(item).toMatchObject({ nome: "Ana Souza", whats: "48999991234", idade: 36 });
  });

  it("PATCH marca pago e a lista pública passa a mostrar confirmado", async () => {
    await postar(INDIVIDUAL);
    const token = await logar();
    const [{ id }] = await (await chamar("/inscricoes")).json();
    const r = await chamar(`/admin/inscricoes/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ pago: true }),
    });
    expect(r.status).toBe(200);
    expect((await r.json()).pago).toBe(true);
    const [publico] = await (await chamar("/inscricoes")).json();
    expect(publico.confirmado).toBe(true);
  });

  it("PATCH recusa sem token, com corpo ruim e id inexistente", async () => {
    const token = await logar();
    const semToken = await chamar("/admin/inscricoes/1", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pago: true }),
    });
    expect(semToken.status).toBe(401);

    const auth = { "Content-Type": "application/json", Authorization: `Bearer ${token}` };
    const ruim = await chamar("/admin/inscricoes/1", {
      method: "PATCH",
      headers: auth,
      body: JSON.stringify({ pago: "sim" }),
    });
    expect(ruim.status).toBe(400);

    const inexistente = await chamar("/admin/inscricoes/99999", {
      method: "PATCH",
      headers: auth,
      body: JSON.stringify({ pago: true }),
    });
    expect(inexistente.status).toBe(404);
  });
});

describe("limite de inscrições por IP", () => {
  it("aceita 15 por hora, barra a 16ª e não afeta os pedidos da loja", async () => {
    const ip = "203.0.113.50";
    for (let i = 0; i < 15; i++) {
      const r = await postar({ ...INDIVIDUAL, nome: `Atleta Numero ${i}` }, ip);
      expect(r.status).toBe(201);
    }
    const bloqueada = await postar({ ...INDIVIDUAL, nome: "Atleta Numero 99" }, ip);
    expect(bloqueada.status).toBe(429);

    const pedido = await chamar("/pedidos", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": ip },
      body: JSON.stringify({
        nome: "Alex Madruga",
        modelo: "Regata",
        tamanho: "G",
        nomeCostas: "MADRUGA",
        whats: "48991311234",
      }),
    });
    expect(pedido.status).toBe(201);
  });
});

describe("CORS de desenvolvimento", () => {
  it("libera ORIGEM_DEV só quando ela está configurada", async () => {
    const local = { headers: { Origin: "http://localhost:8000" } };
    expect((await chamar("/inscricoes", local)).headers.get("Access-Control-Allow-Origin")).toBeNull();

    env.ORIGEM_DEV = "http://localhost:8000";
    expect((await chamar("/inscricoes", local)).headers.get("Access-Control-Allow-Origin")).toBe(
      "http://localhost:8000"
    );
  });
});
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `cd worker && npx vitest run test/inscricoes.api.test.js`
Expected: FAIL — as rotas devolvem 404 "Rota não encontrada." (ex.: `expected 404 to be 201`).

- [ ] **Step 3: Acrescentar o limite ao `worker/src/rateLimit.js`**

Logo abaixo de `export const escopoLogin = ...`:

```js
// Inscrições têm limite próprio, maior que o de pedidos: um responsável pode
// inscrever várias equipes da mesma rede (IFSC, assessoria) em sequência.
export const LIMITE_INSCRICAO = 15;
export const escopoInscricao = (ipHash) => `inscricao:${ipHash}`;
```

- [ ] **Step 4: Reescrever `worker/src/index.js`**

Substituir o arquivo inteiro por (as rotas de pedido e login ficam idênticas; mudam o CORS e as rotas novas):

```js
import { listarPedidos, criarPedido, marcarPago } from "./db.js";
import { validarPedido } from "./validacao.js";
import { validarInscricao } from "./validacaoInscricao.js";
import {
  criarInscricao,
  jaInscrito,
  listarInscricoes,
  marcarInscricaoPaga,
} from "./dbInscricoes.js";
import { VALIDADE_MS, gerarToken, verificarLogin, verificarToken } from "./auth.js";
import {
  LIMITE_INSCRICAO,
  LIMITE_LOGIN,
  dentroDoLimite,
  escopoInscricao,
  escopoLogin,
  hashIp,
  limparAntigos,
  registrarEnvio,
} from "./rateLimit.js";

const ORIGEM_PERMITIDA = "https://madruga-sports.pages.dev";

// ORIGEM_DEV só existe no .dev.vars do desenvolvimento local (wrangler dev).
// Em produção ela não é definida, e só o Pages fica liberado.
function origemLiberada(request, env) {
  const origem = request.headers.get("Origin");
  if (origem === ORIGEM_PERMITIDA) return origem;
  if (env.ORIGEM_DEV && origem === env.ORIGEM_DEV) return origem;
  return null;
}

function cors(origem) {
  const cabecalhos = {
    "Access-Control-Allow-Methods": "GET, POST, PATCH, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "86400",
  };
  if (origem) {
    cabecalhos["Access-Control-Allow-Origin"] = origem;
  }
  return cabecalhos;
}

export function json(dados, status, origem) {
  return new Response(JSON.stringify(dados), {
    status,
    headers: {
      "Content-Type": "application/json",
      // Nada aqui deve ir para cache de disco: as listagens de admin carregam
      // telefones, e as públicas mudam a cada envio novo.
      "Cache-Control": "no-store",
      ...cors(origem),
    },
  });
}

export function erro(mensagem, status, origem) {
  return json({ erro: mensagem }, status, origem);
}

const ipDaRequisicao = (request) =>
  request.headers.get("CF-Connecting-IP") || "desconhecido";

// `JSON.parse("null")` não lança: sem a checagem de objeto, um corpo `null`
// viraria TypeError e 500 numa rota aberta.
async function lerJson(request) {
  try {
    const corpo = await request.json();
    return corpo && typeof corpo === "object" && !Array.isArray(corpo) ? corpo : null;
  } catch {
    return null;
  }
}

async function postPedido(request, env, origem) {
  let corpo;
  try {
    corpo = await request.json();
  } catch {
    return erro("Corpo inválido.", 400, origem);
  }

  const validacao = validarPedido(corpo);
  if (!validacao.ok) return erro(validacao.erro, 400, origem);

  const ipHash = await hashIp(ipDaRequisicao(request), env.IP_SALT);

  await limparAntigos(env.DB);
  if (!(await dentroDoLimite(env.DB, ipHash))) {
    return erro(
      "Muitos pedidos desse aparelho em pouco tempo. Tente novamente daqui a pouco.",
      429,
      origem
    );
  }

  const pedido = await criarPedido(env.DB, validacao.pedido);
  await registrarEnvio(env.DB, ipHash);
  return json(pedido, 201, origem);
}

async function postLogin(request, env, origem) {
  let corpo;
  try {
    corpo = await request.json();
  } catch {
    return erro("Corpo inválido.", 400, origem);
  }
  // `JSON.parse("null")` não lança, então o try acima não pega esse caso:
  // sem esta guarda, um corpo `null` viraria TypeError e 500 numa rota aberta.
  if (!corpo || typeof corpo !== "object") {
    return erro("Corpo inválido.", 400, origem);
  }
  // Limita tentativas erradas: a senha é hash SHA-256 sem sal por decisão
  // registrada no README, cuja compensação cobre só ataque offline. Sem freio
  // aqui, adivinhação online continuaria de graça — ainda mais com o usuário
  // sendo público.
  const chave = escopoLogin(await hashIp(ipDaRequisicao(request), env.IP_SALT));
  await limparAntigos(env.DB);
  if (!(await dentroDoLimite(env.DB, chave, Date.now(), LIMITE_LOGIN))) {
    return erro("Muitas tentativas. Tente novamente daqui a pouco.", 429, origem);
  }

  if (!(await verificarLogin(env, corpo.usuario, corpo.senha))) {
    // Só a falha consome cota: quem acerta a senha nunca se autobloqueia.
    await registrarEnvio(env.DB, chave);
    return erro("Usuário ou senha incorretos.", 401, origem);
  }
  const token = await gerarToken(env.TOKEN_SECRET);
  return json({ token, expiraEm: Date.now() + VALIDADE_MS }, 200, origem);
}

async function autenticado(request, env) {
  const cabecalho = request.headers.get("Authorization") || "";
  const token = cabecalho.startsWith("Bearer ") ? cabecalho.slice(7) : "";
  return verificarToken(env.TOKEN_SECRET, token);
}

async function getAdminPedidos(request, env, origem) {
  if (!(await autenticado(request, env))) return erro("Não autorizado.", 401, origem);
  return json(await listarPedidos(env.DB, { incluirWhats: true }), 200, origem);
}

async function patchPedido(request, env, origem, id) {
  if (!(await autenticado(request, env))) return erro("Não autorizado.", 401, origem);

  let corpo;
  try {
    corpo = await request.json();
  } catch {
    return erro("Corpo inválido.", 400, origem);
  }
  if (!corpo || typeof corpo !== "object") {
    return erro("Corpo inválido.", 400, origem);
  }
  if (typeof corpo.pago !== "boolean") {
    return erro("Campo 'pago' deve ser true ou false.", 400, origem);
  }

  const pedido = await marcarPago(env.DB, id, corpo.pago);
  if (!pedido) return erro("Pedido não encontrado.", 404, origem);
  return json(pedido, 200, origem);
}

async function postInscricao(request, env, origem) {
  const corpo = await lerJson(request);
  if (!corpo) return erro("Corpo inválido.", 400, origem);

  const validacao = validarInscricao(corpo);
  if (!validacao.ok) return erro(validacao.erro, validacao.status, origem);
  const { inscricao } = validacao;

  const chave = escopoInscricao(await hashIp(ipDaRequisicao(request), env.IP_SALT));
  await limparAntigos(env.DB);
  if (!(await dentroDoLimite(env.DB, chave, Date.now(), LIMITE_INSCRICAO))) {
    return erro(
      "Muitas inscrições desse aparelho em pouco tempo. Tente novamente daqui a pouco.",
      429,
      origem
    );
  }

  const repetido = await jaInscrito(env.DB, inscricao.prova, inscricao.atletas);
  if (repetido) {
    return erro(`Esse atleta já está inscrito nessa prova: ${repetido}.`, 409, origem);
  }

  let criada;
  try {
    criada = await criarInscricao(env.DB, inscricao);
  } catch (e) {
    // Corrida entre duas inscrições iguais: o índice único segura a segunda.
    if (String(e?.message).includes("UNIQUE")) {
      return erro("Esse atleta já está inscrito nessa prova.", 409, origem);
    }
    throw e;
  }
  await registrarEnvio(env.DB, chave);
  return json(criada, 201, origem);
}

async function getAdminInscricoes(request, env, origem) {
  if (!(await autenticado(request, env))) return erro("Não autorizado.", 401, origem);
  return json(await listarInscricoes(env.DB, { admin: true }), 200, origem);
}

async function patchInscricao(request, env, origem, id) {
  if (!(await autenticado(request, env))) return erro("Não autorizado.", 401, origem);
  const corpo = await lerJson(request);
  if (!corpo) return erro("Corpo inválido.", 400, origem);
  if (typeof corpo.pago !== "boolean") {
    return erro("Campo 'pago' deve ser true ou false.", 400, origem);
  }
  const atual = await marcarInscricaoPaga(env.DB, id, corpo.pago);
  if (!atual) return erro("Inscrição não encontrada.", 404, origem);
  return json(atual, 200, origem);
}

export default {
  async fetch(request, env) {
    const origem = origemLiberada(request, env);
    const rota = new URL(request.url).pathname.replace(/\/$/, "");

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors(origem) });
    }

    try {
      if (rota === "/pedidos" && request.method === "GET") {
        return json(await listarPedidos(env.DB), 200, origem);
      }
      if (rota === "/pedidos" && request.method === "POST") {
        return await postPedido(request, env, origem);
      }
      if (rota === "/inscricoes" && request.method === "GET") {
        return json(await listarInscricoes(env.DB), 200, origem);
      }
      if (rota === "/inscricoes" && request.method === "POST") {
        return await postInscricao(request, env, origem);
      }
      if (rota === "/admin/login" && request.method === "POST") {
        return await postLogin(request, env, origem);
      }
      if (rota === "/admin/pedidos" && request.method === "GET") {
        return await getAdminPedidos(request, env, origem);
      }
      if (rota === "/admin/inscricoes" && request.method === "GET") {
        return await getAdminInscricoes(request, env, origem);
      }
      const adminPedido = rota.match(/^\/admin\/pedidos\/(\d+)$/);
      if (adminPedido && request.method === "PATCH") {
        return await patchPedido(request, env, origem, Number(adminPedido[1]));
      }
      const adminInscricao = rota.match(/^\/admin\/inscricoes\/(\d+)$/);
      if (adminInscricao && request.method === "PATCH") {
        return await patchInscricao(request, env, origem, Number(adminInscricao[1]));
      }
      return erro("Rota não encontrada.", 404, origem);
    } catch (e) {
      console.error(e);
      return erro("Erro interno.", 500, origem);
    }
  },
};
```

- [ ] **Step 5: Rodar a suíte inteira**

Run: `cd worker && npm test`
Expected: PASS em tudo — os 73 testes antigos (inclusive "não libera CORS para outra origem" e o preflight) e os novos das Tasks 1–3.

- [ ] **Step 6: Ignorar arquivos de desenvolvimento local**

Acrescentar ao `.gitignore` da raiz:

```
worker/.dev.vars
worker/.wrangler/
```

- [ ] **Step 7: Commit**

```bash
git add worker/src/rateLimit.js worker/src/index.js worker/test/inscricoes.api.test.js .gitignore
git commit -m "feat(worker): rotas de inscricao da raia com limite proprio por IP

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: Página `/raia` — estrutura, visual e informação do evento

**Files:**
- Create: `assets/arte-raia.jpg`
- Create: `raia.html`

**Interfaces:**
- Produces (usado pelas Tasks 5 e 6, dentro da mesma IIFE): `API_URL`, `PROVAS`, `PRAZO`, `VALOR`, `$(id)`, `esc(valor)`, `reais(centavos)`, `idadeNoEvento(nascimento)`, `valorDe(idade)`, e os marcadores `// ---- formulario ----` e `// ---- lista e painel ----` onde as próximas tasks inserem código. Todos os IDs de elemento que as Tasks 5 e 6 usam já existem no HTML desta task.

- [ ] **Step 1: Converter a arte enviada pelo usuário**

```bash
python3 -I -c "
from PIL import Image
im = Image.open('/tmp/claude-1000/-home-tars-Desktop-madruga-sports-ultra/2adf68ff-ee23-4fd0-ab74-4fd8871ae2e0/images/1.png').convert('RGB')
im.save('assets/arte-raia.jpg', 'JPEG', quality=85, optimize=True, progressive=True)
print(im.size)
"
ls -la assets/arte-raia.jpg
```

Expected: `(1122, 1402)` e um arquivo com algo entre 150 e 450 KB. Se o PNG não existir mais (o scratchpad pode ter sido limpo), peça ao usuário para mandar a arte de novo e salve-a em `assets/arte-raia.jpg`.

- [ ] **Step 2: Criar `raia.html`**

```html
<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Inauguração da Raia — Madruga Sports Ultra</title>
<meta name="description" content="Inauguração da primeira raia de treinamento em águas abertas de Garopaba. Sábado, 05/12, Deck Central. Travessias de 2, 3 e 4 km, revezamento misto e aquathlon.">
<meta property="og:title" content="Inauguração da Primeira Raia · Garopaba · 05/12">
<meta property="og:description" content="Travessias de 2, 3 e 4 km, revezamento misto 4×400 m e aquathlon. Inscrições abertas.">
<meta property="og:image" content="https://madruga-sports.pages.dev/assets/arte-raia.jpg">
<meta property="og:type" content="website">
<link rel="icon" type="image/png" sizes="32x32" href="/assets/favicon-32.png">
<link rel="apple-touch-icon" href="/assets/apple-touch-icon.png">
<meta name="theme-color" content="#01314b">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Barlow+Condensed:ital,wght@0,700;1,700;1,800&family=Inter:wght@400;500;600;700;800&display=swap" rel="stylesheet">
<style>
  /* Paleta oficial do evento: amostrada da arte de divulgação
     (assets/arte-raia.jpg). Faixa da data = --laranja, "EM GAROPABA" =
     --laranja-claro, fundo do cartaz = --oceano, céu = --ceu. */
  :root{
    --abismo:#012236;
    --oceano:#01314b;
    --mar:#0a4a74;
    --ceu:#0b689f;
    --linha:#1a5a86;
    --laranja:#f96203;
    --laranja-claro:#fb9a14;
    --brilho:#ffd27a;
    --espuma:#eef5fb;
    --nevoa:#9fb7cc;
    --ok:#34d399;
    --erro:#f87171;
    --raio:14px;
  }
  *{box-sizing:border-box;}
  html{scroll-behavior:smooth;}
  body{margin:0; background:var(--abismo); color:var(--espuma); font-family:'Inter',sans-serif; -webkit-font-smoothing:antialiased; overflow-x:hidden;}
  button, input, select{font:inherit;}
  .wrap{max-width:1080px; margin:0 auto; padding:0 16px;}
  .titulo{font-family:'Barlow Condensed',sans-serif; font-style:italic; font-weight:800; text-transform:uppercase; letter-spacing:.01em; line-height:.95;}
  .oculto{display:none !important;}

  /* ---------- topo ---------- */
  .topo{position:sticky; top:0; z-index:40; display:flex; align-items:center; justify-content:space-between; gap:12px; padding:10px 16px; background:rgba(1,34,54,.88); backdrop-filter:blur(10px); -webkit-backdrop-filter:blur(10px); border-bottom:1px solid var(--linha);}
  .marca{display:flex; align-items:center; gap:10px; color:inherit; text-decoration:none; min-width:0;}
  .marca img{width:36px; height:36px; border-radius:50%; flex:none;}
  .marca span{font-family:'Barlow Condensed',sans-serif; font-style:italic; font-weight:700; text-transform:uppercase; letter-spacing:.06em; font-size:15px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;}
  .marca b{color:var(--laranja);}

  /* ---------- botões ---------- */
  .botao{display:inline-flex; align-items:center; justify-content:center; gap:8px; padding:14px 26px; border:none; border-radius:999px; background:var(--laranja); color:#fff; font-weight:700; text-transform:uppercase; letter-spacing:.04em; cursor:pointer; text-decoration:none; transition:background .2s, transform .15s;}
  .botao:hover{background:var(--laranja-claro);}
  .botao:active{transform:scale(.97);}
  .botao:disabled{opacity:.5; cursor:not-allowed; transform:none;}
  .botao:focus-visible, .botao-sec:focus-visible{outline:2px solid var(--brilho); outline-offset:3px;}
  .botao-mini{padding:9px 16px; font-size:13px; flex:none;}
  .botao-sec{display:inline-flex; align-items:center; gap:6px; padding:9px 16px; border-radius:999px; border:1px solid var(--laranja); background:transparent; color:var(--laranja-claro); font-weight:700; font-size:14px; cursor:pointer;}
  .botao-sec:disabled{opacity:.5; cursor:wait;}

  /* ---------- hero ---------- */
  .hero{padding:48px 0 64px; background:
      radial-gradient(1100px 520px at 85% -10%, rgba(251,154,20,.20), transparent 60%),
      radial-gradient(900px 520px at -10% 110%, rgba(11,104,159,.55), transparent 70%),
      linear-gradient(180deg, var(--oceano), var(--abismo));}
  .hero-grid{display:grid; grid-template-columns:1.15fr .85fr; gap:40px; align-items:center;}
  .kicker{display:flex; align-items:center; gap:12px; margin:0; font-family:'Barlow Condensed',sans-serif; font-style:italic; font-weight:700; text-transform:uppercase; letter-spacing:.14em; font-size:clamp(16px,2.4vw,22px);}
  .kicker::before, .kicker::after{content:""; height:2px; width:36px; background:var(--laranja);}
  .hero h1{font-size:clamp(58px,10vw,124px); margin:.08em 0 .04em; text-shadow:0 6px 30px rgba(0,0,0,.45);}
  .hero .sub{margin:0; font-size:clamp(22px,3.4vw,34px);}
  .hero .sub em{color:var(--laranja-claro); font-style:inherit;}
  .faixa{display:inline-block; margin-top:22px; padding:10px 30px; background:linear-gradient(90deg,var(--laranja),var(--laranja-claro)); clip-path:polygon(4% 0,100% 0,96% 100%,0 100%); font-family:'Barlow Condensed',sans-serif; font-style:italic; font-weight:800; text-transform:uppercase; letter-spacing:.03em; font-size:clamp(20px,3.6vw,34px); color:#fff;}
  .hero .local{margin:16px 0 0; color:var(--nevoa); line-height:1.6; max-width:520px;}
  .hero .botao{margin-top:26px;}
  .hero-arte img{display:block; width:100%; max-width:440px; margin-left:auto; border-radius:16px; box-shadow:0 30px 80px rgba(0,0,0,.55); transform:rotate(1.5deg);}
  @media (max-width:860px){
    .hero-grid{grid-template-columns:1fr;}
    .hero-arte img{margin:8px auto 0; max-width:400px; transform:none;}
  }
  .brilho-linha{height:2px; max-width:900px; margin:0 auto; background:radial-gradient(closest-side, var(--brilho), var(--laranja) 45%, transparent);}

  /* ---------- blocos ---------- */
  .bloco{padding:72px 0;}
  .bloco h2{font-size:clamp(36px,6vw,56px); margin:0 0 10px;}
  .bloco h2 em{color:var(--laranja-claro); font-style:inherit;}
  .intro{color:var(--nevoa); max-width:640px; margin:0 0 32px; line-height:1.6;}

  .provas{display:grid; grid-template-columns:repeat(auto-fit,minmax(240px,1fr)); gap:16px;}
  .prova{position:relative; overflow:hidden; padding:22px 22px 22px 26px; border:1px solid var(--linha); border-radius:var(--raio); background:linear-gradient(160deg,var(--mar),var(--oceano));}
  .prova::before{content:""; position:absolute; left:0; top:0; bottom:0; width:4px; background:var(--laranja);}
  .prova .tag{font-size:11px; font-weight:700; letter-spacing:.12em; text-transform:uppercase; color:var(--brilho);}
  .prova h3{font-size:30px; margin:6px 0 8px;}
  .prova p{margin:0; color:var(--nevoa); line-height:1.5; font-size:14.5px;}

  .agenda{list-style:none; padding:0; margin:0; max-width:720px;}
  .agenda li{display:grid; grid-template-columns:130px 1fr; gap:16px; align-items:baseline; padding:16px 0; border-bottom:1px solid var(--linha); line-height:1.5;}
  .agenda .hora{font-family:'Barlow Condensed',sans-serif; font-style:italic; font-weight:800; font-size:28px; color:var(--laranja-claro);}
  .agenda span.desc{color:var(--nevoa);}
  @media (max-width:480px){ .agenda li{grid-template-columns:1fr; gap:2px;} }

  .estrutura{display:grid; grid-template-columns:repeat(auto-fit,minmax(220px,1fr)); gap:14px; list-style:none; padding:0; margin:0;}
  .estrutura li{padding:18px; border:1px solid var(--linha); border-radius:var(--raio); background:rgba(10,74,116,.35); line-height:1.5; font-size:14.5px; color:var(--nevoa);}
  .estrutura strong{display:block; margin-bottom:4px; color:var(--espuma); font-size:15.5px;}
  .aviso{margin-top:24px; padding:18px 20px; border-left:4px solid var(--laranja); border-radius:0 var(--raio) var(--raio) 0; background:rgba(249,98,3,.08); line-height:1.6;}
  .apoio{margin-top:24px; color:var(--nevoa); font-size:14px; line-height:1.7;}

  /* ---------- formulário ---------- */
  .form-card{max-width:760px; padding:clamp(18px,4vw,36px); border:1px solid var(--linha); border-radius:20px; background:var(--oceano);}
  .legenda, .campo label{font-size:12.5px; font-weight:700; letter-spacing:.06em; text-transform:uppercase; color:var(--nevoa);}
  .campo{display:flex; flex-direction:column; gap:6px; margin-bottom:16px;}
  .campo input, .campo select{width:100%; padding:13px 14px; border:1px solid var(--linha); border-radius:10px; background:var(--abismo); color:var(--espuma); font-size:16px;}
  .campo input:focus, .campo select:focus{outline:2px solid var(--laranja); outline-offset:1px; border-color:transparent;}
  .campo select:disabled{opacity:.75;}
  .linha2{display:grid; grid-template-columns:1fr 1fr; gap:12px;}
  @media (max-width:560px){ .linha2{grid-template-columns:1fr;} }
  .escolha-prova{display:grid; grid-template-columns:repeat(auto-fit,minmax(200px,1fr)); gap:10px; margin:8px 0 22px;}
  .opcao-prova{position:relative;}
  .opcao-prova input{position:absolute; opacity:0; pointer-events:none;}
  .opcao-prova span{display:block; height:100%; padding:14px; border:1px solid var(--linha); border-radius:12px; background:var(--abismo); font-weight:600; line-height:1.3; cursor:pointer; transition:border-color .15s, background .15s;}
  .opcao-prova small{display:block; margin-top:3px; color:var(--nevoa); font-weight:500;}
  .opcao-prova input:checked + span{border-color:var(--laranja); background:rgba(249,98,3,.12); box-shadow:inset 0 0 0 1px var(--laranja);}
  .opcao-prova input:focus-visible + span{outline:2px solid var(--brilho); outline-offset:2px;}
  .atleta{margin-bottom:12px; padding:16px; border:1px solid var(--linha); border-radius:12px; background:rgba(1,34,54,.5);}
  .atleta h4{margin:0 0 12px; font-family:'Barlow Condensed',sans-serif; font-style:italic; font-weight:700; text-transform:uppercase; letter-spacing:.02em; font-size:20px;}
  .atleta h4 em{color:var(--laranja-claro); font-style:inherit;}
  .declaro{display:flex; gap:12px; align-items:flex-start; margin:18px 0; line-height:1.5; cursor:pointer;}
  .declaro input{width:20px; height:20px; margin-top:2px; flex:none; accent-color:var(--laranja);}
  .resumo{margin:8px 0 18px; padding-top:16px; border-top:1px dashed var(--linha);}
  .resumo ul{list-style:none; padding:0; margin:0 0 8px;}
  .resumo li{display:flex; justify-content:space-between; gap:12px; padding:6px 0; font-size:15px;}
  .resumo li span:last-child{text-align:right;}
  .resumo .isento{color:var(--ok);}
  .resumo .barrado{color:var(--erro);}
  .resumo .total{display:flex; justify-content:space-between; padding-top:8px; font-weight:800; font-size:20px;}
  .msg{min-height:22px; margin-top:12px; font-size:14.5px; line-height:1.5;}
  .msg.erro{color:var(--erro);}
  .pix{display:flex; flex-wrap:wrap; align-items:center; gap:10px; margin:12px 0; padding:14px; border:1px solid var(--linha); border-radius:12px; background:var(--abismo);}
  .pix code{flex:1 1 200px; font-family:ui-monospace,SFMono-Regular,Menlo,monospace; font-size:15px; word-break:break-all;}
  #confirmacao{outline:none;}
  #confirmacao p{line-height:1.6;}
  #confirmacao a{color:var(--laranja-claro);}

  /* ---------- inscritos ---------- */
  .cab-lista{display:flex; justify-content:space-between; align-items:baseline; gap:12px; flex-wrap:wrap;}
  .grupo-prova{margin-bottom:30px;}
  .grupo-prova h3{display:flex; justify-content:space-between; align-items:baseline; gap:12px; margin:0 0 6px; padding-bottom:6px; border-bottom:2px solid var(--laranja); font-size:26px;}
  .grupo-prova h3 small{font-family:'Inter',sans-serif; font-style:normal; font-weight:600; font-size:13px; text-transform:none; color:var(--nevoa); white-space:nowrap;}
  .inscritos{list-style:none; padding:0; margin:0;}
  .inscritos li{display:flex; justify-content:space-between; align-items:center; gap:12px; padding:10px 0; border-bottom:1px solid var(--linha); font-size:15px;}
  .equipe-bloco{padding:12px 0 4px;}
  .equipe-bloco > strong{display:block; color:var(--brilho);}
  .equipe-bloco .inscritos li{padding:7px 0 7px 12px;}
  .selo{flex:none; padding:3px 10px; border-radius:999px; font-size:11.5px; font-weight:700; letter-spacing:.06em; text-transform:uppercase;}
  .selo.ok{background:rgba(52,211,153,.14); color:var(--ok);}
  .selo.pend{background:rgba(255,210,122,.14); color:var(--brilho);}
  .selo.isento{background:rgba(159,183,204,.16); color:var(--nevoa);}
  .vazio{color:var(--nevoa); padding:12px 0;}

  /* ---------- rodapé ---------- */
  footer{padding:40px 16px 56px; border-top:1px solid var(--linha); text-align:center; color:var(--nevoa); font-size:14px; line-height:1.8;}
  footer a{color:var(--laranja-claro);}
  .link-admin{padding:0; border:none; background:none; color:var(--nevoa); text-decoration:underline; font-size:13px; cursor:pointer;}

  /* ---------- painel admin ---------- */
  .admin{display:none; position:fixed; inset:0; z-index:100; overflow-y:auto; padding:24px 16px 60px; background:var(--abismo);}
  .admin.aberto{display:block;}
  .admin-login{max-width:380px; margin:8vh auto 0;}
  .admin-login h2{font-size:40px; margin:16px 0;}
  .admin-topo{display:flex; justify-content:space-between; align-items:center; gap:12px; flex-wrap:wrap; margin-bottom:16px;}
  .admin-topo h2{font-size:34px; margin:0;}
  .totais{display:flex; flex-wrap:wrap; gap:10px; margin-bottom:16px;}
  .totais div{padding:10px 14px; border:1px solid var(--linha); border-radius:10px; background:var(--oceano); font-size:13px; color:var(--nevoa);}
  .totais b{display:block; font-size:20px; color:var(--espuma);}
  .tabela-wrap{overflow-x:auto; border:1px solid var(--linha); border-radius:12px;}
  .tabela-wrap table{width:100%; min-width:900px; border-collapse:collapse; font-size:14px;}
  .tabela-wrap th, .tabela-wrap td{padding:10px 12px; text-align:left; border-bottom:1px solid var(--linha); white-space:nowrap;}
  .tabela-wrap th{position:sticky; top:0; background:var(--oceano); font-size:11.5px; letter-spacing:.06em; text-transform:uppercase; color:var(--nevoa);}
  .tabela-wrap td a{color:var(--laranja-claro);}

  @media (prefers-reduced-motion: reduce){
    html{scroll-behavior:auto;}
    .botao, .opcao-prova span{transition:none;}
  }
</style>
</head>
<body>

<header class="topo">
  <a class="marca" href="/"><img src="/assets/logo.jpg" alt=""><span>Madruga <b>Sports Ultra</b></span></a>
  <button type="button" class="botao botao-mini" data-alvo="inscricao">Inscreva-se</button>
</header>

<section class="hero">
  <div class="wrap hero-grid">
    <div>
      <p class="kicker">Inauguração da</p>
      <h1 class="titulo">Primeira Raia</h1>
      <p class="sub titulo">de treinamento em águas abertas <em>em Garopaba</em></p>
      <div class="faixa">Sábado • 05 de dezembro</div>
      <p class="local">Deck Central · Garopaba/SC · a partir das 7h. Com a Corporação de Bombeiros de Garopaba e atletas convidados.</p>
      <button type="button" class="botao" data-alvo="inscricao">Quero me inscrever →</button>
    </div>
    <div class="hero-arte">
      <img src="/assets/arte-raia.jpg" width="1122" height="1402" alt="Arte oficial: Inauguração da primeira raia de treinamento em águas abertas em Garopaba, sábado, 05 de dezembro. Revezamento misto 4×400 m, aquathlon 400 m de natação + 2 km de corrida e travessias de 2, 3 e 4 km.">
    </div>
  </div>
</section>
<div class="brilho-linha"></div>

<section class="bloco" id="provas">
  <div class="wrap">
    <h2 class="titulo">As <em>provas</em></h2>
    <p class="intro">R$ 80 por atleta em cada prova. Quem tem de 12 a 16 anos no dia do evento não paga.</p>
    <div class="provas">
      <article class="prova">
        <span class="tag">Individual</span>
        <h3 class="titulo">Travessias</h3>
        <p>2 km · 3 km · 4 km. Largada às 8h30, com o percurso marcado pelas boias da raia.</p>
      </article>
      <article class="prova">
        <span class="tag">Equipe de 4</span>
        <h3 class="titulo">Revezamento misto 4×400 m</h3>
        <p>Dois homens e duas mulheres. Sempre larga uma mulher, depois homem, mulher, homem.</p>
      </article>
      <article class="prova">
        <span class="tag">Individual</span>
        <h3 class="titulo">Aquathlon</h3>
        <p>400 m de natação + 2 km de corrida.</p>
      </article>
      <article class="prova">
        <span class="tag">Equipe de 4</span>
        <h3 class="titulo">Aquathlon 4×400 m / 2 km</h3>
        <p>Equipes de quatro atletas, mistas ou não.</p>
      </article>
    </div>
  </div>
</section>

<section class="bloco" id="programacao">
  <div class="wrap">
    <h2 class="titulo">A <em>programação</em></h2>
    <ol class="agenda">
      <li><span class="hora">7h00</span><div><strong>Concentração</strong><br><span class="desc">Chegada dos atletas e equipes ao Deck Central.</span></div></li>
      <li><span class="hora">7h30–8h30</span><div><strong>Aquathlon e revezamentos</strong><br><span class="desc">Aquathlon individual, aquathlon em equipe e revezamento misto 4×400 m.</span></div></li>
      <li><span class="hora">8h30</span><div><strong>Largada das travessias</strong><br><span class="desc">2 km, 3 km e 4 km.</span></div></li>
      <li><span class="hora">Depois</span><div><strong>Café pós-evento</strong><br><span class="desc">Hidratação e café para todos os participantes.</span></div></li>
    </ol>
  </div>
</section>

<section class="bloco" id="estrutura">
  <div class="wrap">
    <h2 class="titulo">Estrutura e <em>segurança</em></h2>
    <ul class="estrutura">
      <li><strong>Raia e boias de navegação</strong>A raia oficial montada para a inauguração, mais boias emprestadas pelo Circuito Ocean. Uma arena colorida na água.</li>
      <li><strong>Suporte de segurança</strong>Apoio da Corporação de Bombeiros de Garopaba, que, se a agenda permitir, fará uma apresentação de salvamento.</li>
      <li><strong>Hidratação e café</strong>Hidratação durante o evento e café pós-evento.</li>
      <li><strong>Área reservada</strong>Duas tendas e um espaço reservado para receber atletas e equipes com conforto e segurança.</li>
    </ul>
    <p class="aviso"><strong>Evento para os atletas da nossa assessoria e convidados.</strong> Para a segurança de todos, as provas são para quem já tem experiência em natação em águas abertas. Grupos de fora, como professores e estudantes do IFSC, são bem-vindos para montar equipe: é só se inscrever, e a organização acomoda.</p>
    <p class="apoio">Apoio: Secretaria de Esporte, Cultura e Lazer de Garopaba · Federação de Triathlon de Santa Catarina · Corpo de Bombeiros Militar de SC · Fesporte · Maçãs Cooperserra · Circuito Ocean.<br>Realização: Madruga Sports Ultra e Comunidade Sisrun Openwater.</p>
  </div>
</section>

<section class="bloco" id="inscricao">
  <div class="wrap">
    <h2 class="titulo">Faça sua <em>inscrição</em></h2>
    <p class="intro">R$ 80 por atleta em cada prova, pagos por PIX. Atletas de 12 a 16 anos no dia do evento não pagam. Inscrições até 04/12, às 23h59.</p>
    <div class="form-card">
      <div id="encerradas" class="oculto">
        <h3 class="titulo" style="font-size:34px; margin:0 0 8px;">Inscrições encerradas</h3>
        <p style="margin:0; color:var(--nevoa);">Nos vemos no Deck Central, sábado, às 7h!</p>
      </div>

      <form id="formInscricao" novalidate>
        <span class="legenda" id="legendaProva">Prova</span>
        <div class="escolha-prova" id="escolhaProva" role="radiogroup" aria-labelledby="legendaProva"></div>

        <div id="blocoIndividual" class="oculto">
          <div class="campo"><label for="indNome">Nome completo</label><input id="indNome" autocomplete="name" maxlength="80"></div>
          <div class="linha2">
            <div class="campo"><label for="indSexo">Sexo</label>
              <select id="indSexo"><option value="">Selecione</option><option value="F">Feminino</option><option value="M">Masculino</option></select>
            </div>
            <div class="campo"><label for="indNasc">Data de nascimento</label><input id="indNasc" type="date" min="1926-12-06" max="2014-12-05"></div>
          </div>
        </div>

        <div id="blocoEquipe" class="oculto">
          <div class="campo"><label for="eqNome">Nome da equipe</label><input id="eqNome" maxlength="60"></div>
          <div id="atletasEquipe"></div>
        </div>

        <div id="blocoComum" class="oculto">
          <div class="linha2">
            <div class="campo"><label for="whats" id="whatsLabel">WhatsApp</label><input id="whats" type="tel" inputmode="tel" autocomplete="tel" placeholder="(48) 9 9999-9999" maxlength="20"></div>
            <div class="campo"><label for="origemTipo">Você é</label>
              <select id="origemTipo"><option value="Assessoria Madruga">Da Assessoria Madruga</option><option value="convidado">Convidado</option></select>
            </div>
          </div>
          <div class="campo oculto" id="campoGrupo"><label for="grupo">Grupo ou de onde vem (opcional)</label><input id="grupo" maxlength="60" placeholder="Ex.: IFSC"></div>
          <label class="declaro"><input type="checkbox" id="experiencia"><span>Declaro ter experiência em natação em águas abertas<span id="declaroEquipe" class="oculto">, assim como todos os atletas da equipe</span>.</span></label>
          <div class="resumo" id="resumo" aria-live="polite"></div>
          <button type="submit" class="botao" id="btnEnviar">Confirmar inscrição</button>
          <div class="msg" id="msgForm" role="status" aria-live="polite"></div>
        </div>
      </form>

      <div id="confirmacao" class="oculto" tabindex="-1">
        <h3 class="titulo" style="font-size:38px; margin:0 0 8px;">Inscrição <em style="color:var(--laranja-claro); font-style:inherit;">recebida!</em></h3>
        <p id="confTexto"></p>
        <div id="confPagamento">
          <p>Faça o PIX de <strong id="confTotal"></strong> para a chave:</p>
          <div class="pix"><code id="chavePix">alexvafmadruga@gmail.com</code><button type="button" class="botao-sec" id="copiarPix">Copiar</button></div>
          <p>Depois, mande o comprovante no WhatsApp da assessoria: <a href="https://wa.me/554891311234" target="_blank" rel="noopener">+55 48 9131-1234</a>. A organização confirma o pagamento na lista de inscritos.</p>
        </div>
        <button type="button" class="botao-sec" id="novaInscricao">Fazer outra inscrição</button>
      </div>
    </div>
  </div>
</section>

<section class="bloco" id="inscritos">
  <div class="wrap">
    <div class="cab-lista">
      <h2 class="titulo">Inscritos</h2>
      <span class="selo pend" id="totalInscritos"></span>
    </div>
    <p class="intro">Confirmado = PIX recebido pela organização (ou atleta isento). A conferência é manual e pode levar algumas horas.</p>
    <div id="listaInscritos"><p class="vazio">Carregando…</p></div>
  </div>
</section>

<footer>
  <div>Realização: Madruga Sports Ultra · Comunidade Sisrun Openwater</div>
  <div>Dúvidas: <a href="https://wa.me/554891311234" target="_blank" rel="noopener">WhatsApp da assessoria, +55 48 9131-1234</a></div>
  <div><a href="/">Coleção 2026 da assessoria</a> · <button type="button" class="link-admin" id="abrirAdmin">Área restrita</button></div>
</footer>

<div class="admin" id="admin" role="dialog" aria-modal="true" aria-label="Área restrita">
  <div id="adminLogin" class="admin-login">
    <button type="button" class="link-admin" id="fecharAdmin">← Voltar para a página</button>
    <h2 class="titulo">Área restrita</h2>
    <form id="formLogin">
      <div class="campo"><label for="admUser">Usuário</label><input id="admUser" autocomplete="username" required></div>
      <div class="campo"><label for="admPass">Senha</label><input id="admPass" type="password" autocomplete="current-password" required></div>
      <button type="submit" class="botao" id="btnLogin">Entrar</button>
      <div class="msg erro" id="msgLogin" role="alert"></div>
    </form>
  </div>
  <div id="adminPainel" class="oculto">
    <div class="admin-topo">
      <h2 class="titulo">Painel · Inscrições</h2>
      <div style="display:flex; gap:8px;">
        <button type="button" class="botao-sec" id="voltarPagina">Ver página</button>
        <button type="button" class="botao-sec" id="sair">Sair</button>
      </div>
    </div>
    <div class="totais" id="totais"></div>
    <div class="campo" style="max-width:320px;"><label for="filtroProva">Prova</label><select id="filtroProva"><option value="">Todas</option></select></div>
    <div class="tabela-wrap">
      <table>
        <thead><tr><th>Prova</th><th>Equipe</th><th>#</th><th>Nome</th><th>Sexo</th><th>Idade</th><th>Origem</th><th>WhatsApp</th><th>Valor</th><th>Pagamento</th></tr></thead>
        <tbody id="tabelaAdmin"></tbody>
      </table>
    </div>
  </div>
</div>

<script>
(function(){
  'use strict';

  // Rodando localmente (python -m http.server + wrangler dev), fala com o
  // Worker local; no Pages, com o de produção.
  const LOCAL = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
  const API_URL = LOCAL ? 'http://localhost:8787' : 'https://madruga-pedidos.understencil.workers.dev';

  // Espelha PROVAS de worker/src/validacaoInscricao.js. Os dois PRECISAM mudar
  // juntos: se só aqui souber de uma prova, o formulário oferece e a API recusa.
  const PROVAS = {
    travessia_2k: { nome: 'Travessia 2 km', detalhe: 'Individual', tipo: 'individual' },
    travessia_3k: { nome: 'Travessia 3 km', detalhe: 'Individual', tipo: 'individual' },
    travessia_4k: { nome: 'Travessia 4 km', detalhe: 'Individual', tipo: 'individual' },
    aquathlon_solo: { nome: 'Aquathlon 400 m + 2 km', detalhe: 'Individual', tipo: 'individual' },
    revezamento_misto: { nome: 'Revezamento misto 4×400 m', detalhe: 'Equipe: mulher, homem, mulher, homem', tipo: 'equipe', ordemSexo: ['F','M','F','M'] },
    aquathlon_equipe: { nome: 'Aquathlon 4×400 m / 2 km', detalhe: 'Equipe de 4, mista ou não', tipo: 'equipe' }
  };
  const DATA_EVENTO = { ano: 2026, mes: 12, dia: 5 };
  const PRAZO = Date.parse('2026-12-04T23:59:59.999-03:00');
  const VALOR = 8000;

  const $ = function(id){ return document.getElementById(id); };

  // Escapa também aspas: o resultado vai tanto para texto quanto para value="".
  function esc(valor){
    return String(valor == null ? '' : valor)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function reais(centavos){
    return (centavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }

  // Mesma conta do servidor (idadeNoEvento em validacaoInscricao.js).
  function idadeNoEvento(nascimento){
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(nascimento || '');
    if(!m) return null;
    const ano = Number(m[1]), mes = Number(m[2]), dia = Number(m[3]);
    const d = new Date(Date.UTC(ano, mes - 1, dia));
    if(d.getUTCFullYear() !== ano || d.getUTCMonth() !== mes - 1 || d.getUTCDate() !== dia) return null;
    let idade = DATA_EVENTO.ano - ano;
    if(mes > DATA_EVENTO.mes || (mes === DATA_EVENTO.mes && dia > DATA_EVENTO.dia)) idade -= 1;
    return idade;
  }

  function valorDe(idade){
    return idade >= 12 && idade <= 16 ? 0 : VALOR;
  }

  // Navegação interna por botão, como na página da loja.
  const reduzMovimento = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  document.querySelectorAll('[data-alvo]').forEach(function(botao){
    botao.addEventListener('click', function(){
      const alvo = $(botao.dataset.alvo);
      if(alvo) alvo.scrollIntoView({ behavior: reduzMovimento ? 'auto' : 'smooth', block: 'start' });
    });
  });

  // ---- formulario ----

  // ---- lista e painel ----

})();
</script>
</body>
</html>
```

> Nota: o `min` do campo de data (`1926-12-06`) corresponde a 100 anos no dia do evento, e o `max` (`2014-12-05`) a 12 anos. Isso só ajuda o seletor do celular; quem decide é o JS e o servidor.

- [ ] **Step 3: Subir o ambiente local**

```bash
cd worker
SENHA_HASH=$(printf 'teste-local' | sha256sum | cut -d' ' -f1)
cat > .dev.vars <<EOF
ADMIN_USER=madruga
ADMIN_PASS_HASH=$SENHA_HASH
TOKEN_SECRET=segredo-local
IP_SALT=sal-local
ORIGEM_DEV=http://localhost:8000
EOF
npx wrangler d1 execute madruga_pedidos --local --file=./schema.sql
```

Depois, em dois processos em segundo plano: `cd worker && npx wrangler dev --port 8787` e, na raiz do repositório, `python3 -m http.server 8000`.

Expected: `wrangler dev` imprime `Ready on http://localhost:8787`, e `curl -s http://localhost:8787/inscricoes` devolve `[]`.

- [ ] **Step 4: Conferir no navegador**

Abrir `http://localhost:8000/raia.html` (Playwright MCP ou navegador) em 1280 px e em 375 px de largura.
Expected:
- topo com logo e botão "Inscreva-se"; hero com título, faixa laranja inclinada e a arte (ao lado no desktop, embaixo no celular);
- seções Provas, Programação e Estrutura legíveis, sem rolagem horizontal da página em 375 px (`document.documentElement.scrollWidth === 375`);
- o botão "Inscreva-se" rola até "Faça sua inscrição";
- o formulário ainda mostra só o título "Prova" (os cartões entram na Task 5);
- nenhum erro no console.

- [ ] **Step 5: Commit**

```bash
git add raia.html assets/arte-raia.jpg
git commit -m "feat: pagina /raia com a divulgacao da inauguracao da raia

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Formulário de inscrição, resumo de valores e tela de PIX

**Files:**
- Modify: `raia.html` (substituir a linha `  // ---- formulario ----` pelo código abaixo)

**Interfaces:**
- Consumes: `API_URL`, `PROVAS`, `PRAZO`, `$`, `esc`, `reais`, `idadeNoEvento`, `valorDe` (Task 4); `POST /inscricoes` (Task 3).
- Produces: chama `carregarInscritos()` depois de uma inscrição aceita. Essa função é declarada na Task 6; como é declaração de função dentro da mesma IIFE, ela é içada (hoisting). Até a Task 6 existir, a chamada fica protegida por `typeof`.

- [ ] **Step 1: Inserir o código do formulário**

Substituir `  // ---- formulario ----` por:

```js
  // ---- formulario ----
  const form = $('formInscricao');
  const escolhaProva = $('escolhaProva');
  const atletasEquipe = $('atletasEquipe');
  const msgForm = $('msgForm');
  const btnEnviar = $('btnEnviar');
  let enviando = false;

  if(Date.now() > PRAZO){
    form.classList.add('oculto');
    $('encerradas').classList.remove('oculto');
  }

  escolhaProva.innerHTML = Object.keys(PROVAS).map(function(codigo){
    const p = PROVAS[codigo];
    return '<label class="opcao-prova"><input type="radio" name="prova" value="' + esc(codigo) + '">' +
      '<span>' + esc(p.nome) + '<small>' + esc(p.detalhe) + '</small></span></label>';
  }).join('');

  function provaAtual(){
    const marcado = form.querySelector('input[name="prova"]:checked');
    return marcado ? marcado.value : '';
  }

  function lerAtletasEquipe(){
    return Array.prototype.map.call(atletasEquipe.querySelectorAll('.atleta'), function(div){
      return {
        nome: div.querySelector('.at-nome').value.trim(),
        sexo: div.querySelector('.at-sexo').value,
        nascimento: div.querySelector('.at-nasc').value
      };
    });
  }

  function lerAtletas(){
    const prova = provaAtual();
    if(!prova) return [];
    if(PROVAS[prova].tipo === 'equipe') return lerAtletasEquipe();
    return [{ nome: $('indNome').value.trim(), sexo: $('indSexo').value, nascimento: $('indNasc').value }];
  }

  // Remonta os 4 blocos preservando o que já foi digitado, para quem troca
  // entre revezamento e aquathlon em equipe não perder tudo.
  function montarAtletasEquipe(prova){
    const ordem = PROVAS[prova].ordemSexo;
    const anteriores = lerAtletasEquipe();
    let html = '';
    for(let i = 0; i < 4; i++){
      const fixo = ordem ? ordem[i] : '';
      const rotulo = ordem
        ? (i + 1) + 'ª perna · <em>' + (fixo === 'F' ? 'Mulher' : 'Homem') + '</em>'
        : 'Atleta <em>' + (i + 1) + '</em>';
      const a = anteriores[i] || {};
      html += '<div class="atleta">' +
        '<h4>' + rotulo + '</h4>' +
        '<div class="campo"><label for="atNome' + i + '">Nome completo</label>' +
          '<input id="atNome' + i + '" class="at-nome" maxlength="80" value="' + esc(a.nome) + '"></div>' +
        '<div class="linha2">' +
          '<div class="campo"><label for="atSexo' + i + '">Sexo</label>' +
            '<select id="atSexo' + i + '" class="at-sexo"' + (fixo ? ' disabled' : '') + '>' +
              '<option value="">Selecione</option><option value="F">Feminino</option><option value="M">Masculino</option>' +
            '</select></div>' +
          '<div class="campo"><label for="atNasc' + i + '">Data de nascimento</label>' +
            '<input id="atNasc' + i + '" class="at-nasc" type="date" min="1926-12-06" max="2014-12-05" value="' + esc(a.nascimento) + '"></div>' +
        '</div>' +
      '</div>';
    }
    atletasEquipe.innerHTML = html;
    atletasEquipe.querySelectorAll('.at-sexo').forEach(function(sel, i){
      sel.value = ordem ? ordem[i] : ((anteriores[i] && anteriores[i].sexo) || '');
    });
  }

  function aoTrocarProva(){
    const prova = provaAtual();
    const emEquipe = !!prova && PROVAS[prova].tipo === 'equipe';
    $('blocoIndividual').classList.toggle('oculto', !prova || emEquipe);
    $('blocoEquipe').classList.toggle('oculto', !emEquipe);
    $('blocoComum').classList.toggle('oculto', !prova);
    $('declaroEquipe').classList.toggle('oculto', !emEquipe);
    $('whatsLabel').textContent = emEquipe ? 'WhatsApp do responsável' : 'WhatsApp';
    if(emEquipe) montarAtletasEquipe(prova);
    atualizarResumo();
  }

  function atualizarResumo(){
    const atletas = lerAtletas();
    const resumo = $('resumo');
    let barrado = false;
    if(!atletas.length){
      resumo.innerHTML = '';
      btnEnviar.disabled = false;
      return;
    }
    let total = 0;
    const itens = atletas.map(function(a, i){
      const nome = a.nome || (atletas.length > 1 ? 'Atleta ' + (i + 1) : 'Atleta');
      const idade = a.nascimento ? idadeNoEvento(a.nascimento) : null;
      if(idade === null || idade < 0 || idade > 100){
        return '<li><span>' + esc(nome) + '</span><span>—</span></li>';
      }
      if(idade < 12){
        barrado = true;
        return '<li class="barrado"><span>' + esc(nome) + '</span><span>Menor de 12 anos: não pode participar</span></li>';
      }
      const valor = valorDe(idade);
      total += valor;
      return valor === 0
        ? '<li class="isento"><span>' + esc(nome) + '</span><span>Isento (12–16 anos)</span></li>'
        : '<li><span>' + esc(nome) + '</span><span>' + reais(valor) + '</span></li>';
    });
    resumo.innerHTML = '<ul>' + itens.join('') + '</ul>' +
      '<div class="total"><span>Total</span><span>' + reais(total) + '</span></div>';
    btnEnviar.disabled = barrado || enviando;
  }

  function mostrarMsg(texto, ehErro){
    msgForm.textContent = texto;
    msgForm.classList.toggle('erro', !!ehErro);
  }

  function validarCliente(prova, atletas, corpo){
    if(!prova) return 'Escolha a prova.';
    if(PROVAS[prova].tipo === 'equipe' && corpo.equipe.length < 2) return 'Informe o nome da equipe.';
    for(let i = 0; i < atletas.length; i++){
      const a = atletas[i];
      const quem = atletas.length > 1 ? 'Atleta ' + (i + 1) : 'Atleta';
      if(a.nome.length < 3) return quem + ': informe o nome completo.';
      if(!a.sexo) return quem + ': informe o sexo.';
      const idade = a.nascimento ? idadeNoEvento(a.nascimento) : null;
      if(idade === null || idade < 0 || idade > 100) return quem + ': data de nascimento inválida.';
      if(idade < 12) return a.nome + ' tem menos de 12 anos no dia do evento e não pode participar.';
    }
    const digitos = corpo.whats.replace(/\D/g, '');
    if(digitos.length < 10 || digitos.length > 11) return 'WhatsApp inválido: use DDD + número.';
    if(!corpo.experiencia) return 'Confirme a declaração de experiência em águas abertas.';
    return '';
  }

  function mostrarConfirmacao(dados){
    const nomeProva = PROVAS[dados.prova] ? PROVAS[dados.prova].nome : dados.prova;
    $('confTexto').innerHTML = (dados.equipe
        ? 'Equipe <strong>' + esc(dados.equipe) + '</strong> inscrita'
        : '<strong>' + esc(dados.atletas[0].nome) + '</strong> inscrito(a)') +
      ' em <strong>' + esc(nomeProva) + '</strong>.' +
      (dados.totalCentavos === 0 ? ' Não há nada a pagar: nos vemos no sábado!' : '');
    $('confPagamento').classList.toggle('oculto', dados.totalCentavos === 0);
    $('confTotal').textContent = reais(dados.totalCentavos);
    form.classList.add('oculto');
    $('confirmacao').classList.remove('oculto');
    $('confirmacao').focus();
  }

  escolhaProva.addEventListener('change', aoTrocarProva);
  $('origemTipo').addEventListener('change', function(){
    $('campoGrupo').classList.toggle('oculto', this.value !== 'convidado');
  });
  form.addEventListener('input', atualizarResumo);
  form.addEventListener('change', atualizarResumo);

  form.addEventListener('submit', async function(evento){
    evento.preventDefault();
    if(enviando) return;
    const prova = provaAtual();
    const atletas = lerAtletas();
    const origem = $('origemTipo').value === 'convidado'
      ? ($('grupo').value.trim() || 'Convidado')
      : 'Assessoria Madruga';
    const corpo = { prova: prova, whats: $('whats').value.trim(), origem: origem, experiencia: $('experiencia').checked };
    if(prova && PROVAS[prova].tipo === 'equipe'){
      corpo.equipe = $('eqNome').value.trim();
      corpo.atletas = atletas;
    } else if(prova){
      corpo.nome = atletas[0].nome;
      corpo.sexo = atletas[0].sexo;
      corpo.nascimento = atletas[0].nascimento;
    }

    const problema = validarCliente(prova, atletas, corpo);
    if(problema){ mostrarMsg(problema, true); return; }

    enviando = true;
    btnEnviar.disabled = true;
    btnEnviar.textContent = 'Enviando…';
    mostrarMsg('', false);
    try{
      const resposta = await fetch(API_URL + '/inscricoes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(corpo)
      });
      const dados = await resposta.json().catch(function(){ return {}; });
      if(!resposta.ok){
        mostrarMsg(resposta.status >= 500
          ? 'Não foi possível enviar agora. Tente de novo.'
          : (dados.erro || 'Não foi possível enviar.'), true);
        return;
      }
      mostrarConfirmacao(dados);
      if(typeof carregarInscritos === 'function') carregarInscritos();
    }catch(e){
      // Rede caiu: o formulário mantém tudo o que foi digitado.
      mostrarMsg('Não foi possível enviar agora. Tente de novo.', true);
    }finally{
      enviando = false;
      btnEnviar.textContent = 'Confirmar inscrição';
      atualizarResumo();
    }
  });

  $('copiarPix').addEventListener('click', function(){
    const botao = this;
    navigator.clipboard.writeText($('chavePix').textContent.trim()).then(function(){
      botao.textContent = 'Copiado!';
      setTimeout(function(){ botao.textContent = 'Copiar'; }, 1800);
    }).catch(function(){
      botao.textContent = 'Selecione e copie';
    });
  });

  $('novaInscricao').addEventListener('click', function(){
    form.reset();
    $('campoGrupo').classList.add('oculto');
    aoTrocarProva();
    mostrarMsg('', false);
    $('confirmacao').classList.add('oculto');
    form.classList.remove('oculto');
    escolhaProva.scrollIntoView({ behavior: reduzMovimento ? 'auto' : 'smooth', block: 'center' });
  });
```

- [ ] **Step 2: Conferir o fluxo no navegador** (ambiente local da Task 4, Step 3)

Em `http://localhost:8000/raia.html`, a 375 px e a 1280 px:
1. Escolher "Travessia 3 km" → aparecem nome, sexo, nascimento, WhatsApp, origem, declaração e resumo.
2. Preencher nascimento `2016-01-01` → resumo em vermelho "Menor de 12 anos" e botão desabilitado.
3. Trocar para `2011-06-01` → "Isento (12–16 anos)", total R$ 0,00.
4. Enviar sem marcar a declaração → mensagem "Confirme a declaração…".
5. Enviar com nascimento `1990-04-12` → tela "Inscrição recebida!" com R$ 80,00, chave PIX e link de WhatsApp. "Copiar" vira "Copiado!".
6. "Fazer outra inscrição" → "Revezamento misto" → 4 blocos "1ª perna · Mulher", "2ª perna · Homem"… com o sexo travado. Digitar nomes, trocar para "Aquathlon 4×400 m / 2 km" → os nomes continuam e o sexo destrava.
7. Enviar o revezamento com 1 isento → total R$ 240,00 e "Equipe … inscrita".
8. Reenviar a mesma pessoa na mesma travessia → mensagem 409 "Esse atleta já está inscrito nessa prova: …".
9. Parar o `wrangler dev` e enviar → "Não foi possível enviar agora. Tente de novo.", com os campos preservados. Subir o `wrangler dev` de novo.

Expected: tudo como descrito, sem erros no console e sem rolagem horizontal em 375 px.

- [ ] **Step 3: Commit**

```bash
git add raia.html
git commit -m "feat(raia): formulario de inscricao com resumo de valores e PIX

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: Lista pública de inscritos e painel admin

**Files:**
- Modify: `raia.html` (substituir a linha `  // ---- lista e painel ----` pelo código abaixo)

**Interfaces:**
- Consumes: `API_URL`, `PROVAS`, `$`, `esc`, `reais` (Task 4); `GET /inscricoes`, `POST /admin/login`, `GET /admin/inscricoes`, `PATCH /admin/inscricoes/:id` (Task 3).
- Produces: `function carregarInscritos()` (chamada pela Task 5 depois de cada inscrição aceita).

- [ ] **Step 1: Inserir o código**

Substituir `  // ---- lista e painel ----` por:

```js
  // ---- lista e painel ----
  function selo(confirmado){
    return confirmado
      ? '<span class="selo ok">Confirmado</span>'
      : '<span class="selo pend">Pendente</span>';
  }

  function plural(n, singular, pluralTxt){
    return n + ' ' + (n === 1 ? singular : pluralTxt);
  }

  function renderInscritos(lista){
    const alvo = $('listaInscritos');
    $('totalInscritos').textContent = plural(lista.length, 'atleta', 'atletas');
    if(!lista.length){
      alvo.innerHTML = '<p class="vazio">Ninguém inscrito ainda. Garanta sua vaga!</p>';
      return;
    }
    alvo.innerHTML = Object.keys(PROVAS).map(function(codigo){
      const daProva = lista.filter(function(i){ return i.prova === codigo; });
      if(!daProva.length) return '';
      let corpo, contagem;
      if(PROVAS[codigo].tipo === 'equipe'){
        const equipes = {};
        const ordem = [];
        daProva.forEach(function(i){
          if(!equipes[i.equipeId]){ equipes[i.equipeId] = { nome: i.equipe, atletas: [] }; ordem.push(i.equipeId); }
          equipes[i.equipeId].atletas.push(i);
        });
        corpo = ordem.map(function(id){
          const eq = equipes[id];
          eq.atletas.sort(function(a, b){ return a.ordem - b.ordem; });
          return '<div class="equipe-bloco"><strong>' + esc(eq.nome) + '</strong><ul class="inscritos">' +
            eq.atletas.map(function(a){
              return '<li><span>' + esc(a.ordem) + '. ' + esc(a.nome) + '</span>' + selo(a.confirmado) + '</li>';
            }).join('') + '</ul></div>';
        }).join('');
        contagem = plural(ordem.length, 'equipe', 'equipes');
      } else {
        corpo = '<ul class="inscritos">' + daProva.map(function(a){
          return '<li><span>' + esc(a.nome) + '</span>' + selo(a.confirmado) + '</li>';
        }).join('') + '</ul>';
        contagem = plural(daProva.length, 'atleta', 'atletas');
      }
      return '<div class="grupo-prova"><h3 class="titulo">' + esc(PROVAS[codigo].nome) +
        '<small>' + contagem + '</small></h3>' + corpo + '</div>';
    }).join('');
  }

  let listaCarregada = false;
  async function carregarInscritos(){
    try{
      const resposta = await fetch(API_URL + '/inscricoes');
      if(!resposta.ok) throw new Error('Resposta ' + resposta.status);
      renderInscritos(await resposta.json());
      listaCarregada = true;
    }catch(e){
      console.error('Erro ao carregar inscritos', e);
      // Não dizer "ninguém inscrito" durante uma queda: seria mentira e
      // convida inscrição duplicada.
      if(!listaCarregada){
        $('listaInscritos').innerHTML = '<p class="vazio">Lista indisponível no momento. Sua inscrição pode ser enviada normalmente.</p>';
      }
    }
  }
  carregarInscritos();

  // Mesma chave da loja: quem logou numa página continua logado na outra,
  // na mesma aba. sessionStorage pode lançar com armazenamento bloqueado.
  const CHAVE_TOKEN = 'madruga_admin_token';
  function lerToken(){ try{ return sessionStorage.getItem(CHAVE_TOKEN); }catch(e){ return null; } }
  function gravarToken(v){ try{ sessionStorage.setItem(CHAVE_TOKEN, v); }catch(e){ /* segue sem persistir */ } }
  function limparToken(){ try{ sessionStorage.removeItem(CHAVE_TOKEN); }catch(e){ /* nada a fazer */ } }

  let token = lerToken();
  let cacheAdmin = [];
  const admin = $('admin');

  function mostrarLogin(){
    $('adminLogin').classList.remove('oculto');
    $('adminPainel').classList.add('oculto');
    setTimeout(function(){ $('admUser').focus(); }, 0);
  }
  function mostrarPainel(){
    $('adminLogin').classList.add('oculto');
    $('adminPainel').classList.remove('oculto');
  }
  function abrirAdmin(){
    admin.classList.add('aberto');
    document.body.style.overflow = 'hidden';
    if(token){ mostrarPainel(); carregarAdmin(); } else { mostrarLogin(); }
  }
  function fecharAdmin(){
    admin.classList.remove('aberto');
    document.body.style.overflow = '';
  }
  // Ao sair, apaga da memória e da tela os telefones carregados: o cenário
  // é celular emprestado.
  function deslogar(){
    token = null;
    limparToken();
    cacheAdmin = [];
    $('tabelaAdmin').innerHTML = '';
    $('totais').innerHTML = '';
    mostrarLogin();
  }

  $('abrirAdmin').addEventListener('click', abrirAdmin);
  $('fecharAdmin').addEventListener('click', fecharAdmin);
  $('voltarPagina').addEventListener('click', fecharAdmin);
  $('sair').addEventListener('click', deslogar);
  document.addEventListener('keydown', function(e){
    if(e.key === 'Escape' && admin.classList.contains('aberto')) fecharAdmin();
  });

  $('formLogin').addEventListener('submit', async function(e){
    e.preventDefault();
    const botao = $('btnLogin');
    botao.disabled = true;
    $('msgLogin').textContent = '';
    try{
      const resposta = await fetch(API_URL + '/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ usuario: $('admUser').value.trim(), senha: $('admPass').value })
      });
      const dados = await resposta.json().catch(function(){ return {}; });
      if(!resposta.ok){ $('msgLogin').textContent = dados.erro || 'Não foi possível entrar.'; return; }
      token = dados.token;
      gravarToken(token);
      $('admPass').value = '';
      mostrarPainel();
      carregarAdmin();
    }catch(err){
      $('msgLogin').textContent = 'Sem conexão com o servidor. Tente de novo.';
    }finally{
      botao.disabled = false;
    }
  });

  Object.keys(PROVAS).forEach(function(codigo){
    const opcao = document.createElement('option');
    opcao.value = codigo;
    opcao.textContent = PROVAS[codigo].nome;
    $('filtroProva').appendChild(opcao);
  });
  $('filtroProva').addEventListener('change', renderAdmin);

  async function carregarAdmin(){
    try{
      const resposta = await fetch(API_URL + '/admin/inscricoes', {
        headers: { 'Authorization': 'Bearer ' + token }
      });
      if(resposta.status === 401){ deslogar(); return; }
      if(!resposta.ok) throw new Error('Resposta ' + resposta.status);
      cacheAdmin = await resposta.json();
      renderAdmin();
    }catch(e){
      console.error('Erro ao carregar o painel', e);
      $('tabelaAdmin').innerHTML = '<tr><td colspan="10">Não foi possível carregar. Tente de novo.</td></tr>';
    }
  }

  function linkWhats(numero){
    const digitos = String(numero || '').replace(/\D/g, '');
    return digitos.length >= 10 ? 'https://wa.me/55' + digitos : '';
  }

  function renderAdmin(){
    const filtro = $('filtroProva').value;
    const linhas = filtro ? cacheAdmin.filter(function(i){ return i.prova === filtro; }) : cacheAdmin;
    let recebido = 0, aReceber = 0, isentos = 0;
    linhas.forEach(function(i){
      if(i.isento){ isentos++; return; }
      if(i.pago) recebido += i.valorCentavos; else aReceber += i.valorCentavos;
    });
    $('totais').innerHTML =
      '<div><b>' + linhas.length + '</b>atletas</div>' +
      '<div><b>' + reais(recebido) + '</b>recebido</div>' +
      '<div><b>' + reais(aReceber) + '</b>a receber</div>' +
      '<div><b>' + isentos + '</b>isentos</div>';
    if(!linhas.length){
      $('tabelaAdmin').innerHTML = '<tr><td colspan="10">Nenhuma inscrição.</td></tr>';
      return;
    }
    $('tabelaAdmin').innerHTML = linhas.map(function(i){
      const wa = linkWhats(i.whats);
      const pagamento = i.isento
        ? '<span class="selo isento">Isento</span>'
        : '<button type="button" class="botao-sec alterna-pago" data-id="' + esc(i.id) + '" data-pago="' + (i.pago ? '1' : '0') + '">' +
            (i.pago ? '✓ Pago · desfazer' : 'Marcar pago') + '</button>';
      return '<tr>' +
        '<td>' + esc(PROVAS[i.prova] ? PROVAS[i.prova].nome : i.prova) + '</td>' +
        '<td>' + esc(i.equipe || '—') + '</td>' +
        '<td>' + esc(i.ordem || '') + '</td>' +
        '<td>' + esc(i.nome) + '</td>' +
        '<td>' + esc(i.sexo) + '</td>' +
        '<td>' + esc(i.idade) + '</td>' +
        '<td>' + esc(i.origem) + '</td>' +
        '<td>' + (wa ? '<a href="' + wa + '" target="_blank" rel="noopener">' + esc(i.whats) + '</a>' : esc(i.whats)) + '</td>' +
        '<td>' + reais(i.valorCentavos) + '</td>' +
        '<td>' + pagamento + '</td>' +
      '</tr>';
    }).join('');
  }

  $('tabelaAdmin').addEventListener('click', async function(e){
    const botao = e.target.closest('.alterna-pago');
    if(!botao) return;
    botao.disabled = true;
    try{
      const resposta = await fetch(API_URL + '/admin/inscricoes/' + botao.dataset.id, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token },
        body: JSON.stringify({ pago: botao.dataset.pago !== '1' })
      });
      if(resposta.status === 401){ deslogar(); return; }
      if(!resposta.ok) throw new Error('Resposta ' + resposta.status);
      const atual = await resposta.json();
      cacheAdmin = cacheAdmin.map(function(i){ return i.id === atual.id ? atual : i; });
      renderAdmin();
      carregarInscritos();
    }catch(err){
      console.error('Erro ao atualizar pagamento', err);
      botao.disabled = false;
      alert('Não foi possível atualizar. Tente de novo.');
    }
  });
```

- [ ] **Step 2: Conferir no navegador** (ambiente local da Task 4, Step 3; usar as inscrições da Task 5)

1. A seção "Inscritos" agrupa por prova: travessia com os nomes; revezamento com o nome da equipe e os atletas numerados 1–4. Pagantes aparecem "Pendente" e o isento "Confirmado". O selo do topo mostra o total de atletas.
2. "Área restrita" → login `madruga` / `teste-local` → painel com totais (a receber = R$ 80 × pagantes), tabela com idade, origem, WhatsApp (link `wa.me/55…`) e "Isento" sem botão.
3. "Marcar pago" num pagante → vira "✓ Pago · desfazer", "recebido" sobe R$ 80 e, ao fechar o painel, a lista pública mostra "Confirmado".
4. Filtro "Revezamento misto 4×400 m" mostra só os 4 da equipe.
5. Recarregar a página (F5) e abrir "Área restrita" → entra direto no painel (token em sessionStorage). "Sair" → volta ao login e a tabela some.
6. Senha errada → "Usuário ou senha incorretos."
7. Esc fecha o painel.
8. Com o `wrangler dev` parado e a página recarregada, "Lista indisponível no momento…".
9. Em 375 px, a tabela do painel rola dentro da própria caixa, sem rolar a página de lado.

Expected: tudo como descrito, sem erros no console.

- [ ] **Step 3: Commit**

```bash
git add raia.html
git commit -m "feat(raia): lista publica de inscritos e painel de pagamentos

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: Banner na loja e documentação

**Files:**
- Modify: `index.html` (CSS antes do único `</style>`; HTML antes do único `<section class="hero">`)
- Modify: `README.md`

**Interfaces:**
- Consumes: a rota `/raia` (Task 4).

- [ ] **Step 1: Inserir o CSS do banner no `index.html`**

`index.html` tem mais de 400 KB de imagens em base64: usar a ferramenta Edit com âncora exata, nunca ler o arquivo inteiro. Confirmar antes que as âncoras são únicas:

Run: `grep -c '</style>' index.html; grep -c '<section class="hero">' index.html`
Expected: `1` e `1`.

Substituir `</style>` por:

```css
  /* ---------- banner do evento da raia ---------- */
  .banner-raia{display:flex; align-items:center; justify-content:center; flex-wrap:wrap; gap:6px 10px; padding:10px 16px; background:linear-gradient(90deg,#01314b,#0b689f); border-bottom:2px solid var(--ember); color:var(--paper); font-size:14px; line-height:1.4; text-align:center; text-decoration:none;}
  .banner-raia:hover strong{text-decoration:underline;}
  .banner-raia-tag{padding:2px 8px; border-radius:999px; background:var(--ember); color:#fff; font-size:11px; font-weight:800; letter-spacing:.08em; text-transform:uppercase;}
  .banner-raia strong{color:var(--gold);}
</style>
```

- [ ] **Step 2: Inserir o HTML do banner**

Substituir `<section class="hero">` por:

```html
<a class="banner-raia" href="/raia"><span class="banner-raia-tag">Novo evento</span><span>Inauguração da raia de águas abertas · Sábado, 05/12 · Deck Central</span><strong>Inscreva-se →</strong></a>

<section class="hero">
```

- [ ] **Step 3: Conferir**

Com o `python3 -m http.server 8000` da Task 4, abrir `http://localhost:8000/` em 375 px e em 1280 px.
Expected: faixa azul com borda laranja logo abaixo do topo, em no máximo duas linhas no celular, sem rolagem horizontal. O clique leva a `/raia` (localmente o `http.server` não resolve `/raia` sem extensão; o 404 local é esperado, e no Pages a rota existe).

- [ ] **Step 4: Atualizar o `README.md`**

1. Na lista "## O que tem aqui", logo após o item do `index.html`, acrescentar:

```markdown
- `raia.html` — página do evento de inauguração da raia (05/12/2026), servida em `/raia`: divulgação, inscrição, lista de inscritos e painel de pagamentos. Usa o mesmo Worker e o mesmo login de admin da loja.
```

2. No bloco "### Publicar uma alteração na página", trocar o comando de montagem do `dist` por:

```bash
rm -rf dist && mkdir -p dist && cp index.html raia.html dist/ && cp -r assets dist/
cd worker && npx wrangler pages deploy ../dist --project-name=madruga-sports --branch=main
```

3. Acrescentar antes de "## Decisões conscientes (não são descuido)":

````markdown
## Inscrições da raia (`/raia`)

Rotas no mesmo Worker:

| Rota | Acesso | O quê |
|---|---|---|
| `POST /inscricoes` | público | Inscrição individual ou de equipe (4 atletas). Limite de 15 por IP por hora. |
| `GET /inscricoes` | público | Nome, prova, equipe e `confirmado`. Sem telefone, nascimento, origem ou valor. |
| `GET /admin/inscricoes` | token | Tudo, com idade no dia do evento. |
| `PATCH /admin/inscricoes/:id` | token | `{ "pago": true/false }`. |

Regras (em `worker/src/validacaoInscricao.js`): R$ 80 por atleta por prova; de 12 a 16 anos no dia 05/12/2026, isento; menor de 12, recusado; revezamento misto sempre mulher, homem, mulher, homem; inscrições até 04/12/2026 às 23h59 (`PRAZO_INSCRICAO`).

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
````

4. Em "## Decisões conscientes", acrescentar:

```markdown
- **A lista de provas existe em dois lugares:** `PROVAS` no `raia.html` e em `worker/src/validacaoInscricao.js`. Mesma razão da grade de tamanhos: a página não tem etapa de build.
- **Os testes de inscrição fixam o relógio em 30/11/2026** (`vi.setSystemTime`). Sem isso, a suíte quebraria depois do prazo, em 05/12.
```

5. Trocar "são 65" por "são mais de 100" na seção "### Publicar uma alteração na API" (o número exato muda a cada teste novo).

- [ ] **Step 5: Rodar a suíte e commitar**

Run: `cd worker && npm test`
Expected: PASS em tudo.

```bash
git add index.html README.md
git commit -m "feat: banner da raia na loja e documentacao das inscricoes

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 8: Publicar (só com autorização do usuário)

**Files:** nenhum.

Publicar mexe no banco de produção e no site no ar. **Parar e pedir confirmação ao usuário antes do Step 1.** Os comandos precisam de `wrangler login` válido na máquina.

- [ ] **Step 1: Criar as tabelas no D1 de produção**

```bash
cd worker && npx wrangler d1 execute madruga_pedidos --remote --file=./schema.sql
```

Expected: execução sem erro. O `schema.sql` usa só `IF NOT EXISTS`, então `pedidos` e `rate_limit` não são tocados. Conferir com:
`npx wrangler d1 execute madruga_pedidos --remote --command "SELECT COUNT(*) FROM pedidos"`. O total de pedidos deve ser o mesmo de antes.

- [ ] **Step 2: Publicar o Worker**

```bash
cd worker && npm test && npx wrangler deploy
```

Expected: testes verdes, depois `Deployed madruga-pedidos`. Conferir que `curl -s https://madruga-pedidos.understencil.workers.dev/inscricoes` devolve `[]` e que `/pedidos` continua respondendo a lista.

- [ ] **Step 3: Publicar o site**

```bash
rm -rf dist && mkdir -p dist && cp index.html raia.html dist/ && cp -r assets dist/
cd worker && npx wrangler pages deploy ../dist --project-name=madruga-sports --branch=main
```

- [ ] **Step 4: Teste de fumaça em produção**

Em https://madruga-sports.pages.dev/raia (celular e desktop): a página carrega, a arte aparece, a lista mostra "Ninguém inscrito ainda", o login do painel funciona com a senha real (sem criar inscrição de teste no banco de produção, a menos que o usuário peça e depois apague). Na loja, o banner leva a `/raia`.

- [ ] **Step 5: Avisar o usuário** com o link `https://madruga-sports.pages.dev/raia`.
