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
// Decisão do organizador (22/11/2026): a isenção de 12 a 16 anos vale só para
// a assessoria e para o IFSC. Convidado de outro grupo paga.
export const ORIGENS_ISENTAS = ["Assessoria Madruga", "IFSC"];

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

export function origemIsenta(origem) {
  const alvo = normalizarNome(typeof origem === "string" ? origem : "");
  return ORIGENS_ISENTAS.some((o) => normalizarNome(o) === alvo);
}

export function valorCentavos(idade, origem) {
  const idadeIsenta = idade >= IDADE_MINIMA && idade <= IDADE_ISENTA_MAX;
  return idadeIsenta && origemIsenta(origem) ? 0 : VALOR_CENTAVOS;
}

function validarAtleta(bruto, rotulo, origem) {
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
      valorCentavos: valorCentavos(idade, origem),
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
    const r = validarAtleta(brutos[i], emEquipe ? `Atleta ${i + 1}` : "Atleta", origem);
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
