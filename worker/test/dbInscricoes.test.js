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
      atletas: [{ nome: "Ana Souza", ordem: null, valorCentavos: 8000, cobertoProva: null }],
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
