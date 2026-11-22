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
