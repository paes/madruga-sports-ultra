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
  it("cria inscrição individual e devolve o total", async () => {
    const r = await postar(INDIVIDUAL);
    expect(r.status).toBe(201);
    expect(await r.json()).toEqual({
      prova: "travessia_3k",
      equipe: null,
      atletas: [{ nome: "Ana Souza", ordem: null, valorCentavos: 8000, cobertoProva: null }],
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
