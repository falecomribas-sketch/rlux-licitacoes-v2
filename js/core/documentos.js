// Documentos de habilitação: modelos padrão, cálculo de validade e situação (válido / vencendo / vencido / sem anexo).
// Coleção "documentos": { id, nome, categoria, modelo, emissor, site, numero, emissao, validade, semValidade, avisoDias, ordem, obs,
//   anexo: { url, nome, tipo, tamanho, path, versao, em, por }, versoes: [anexos anteriores + {validadeAntiga}], criadoEm, _atualizadoEm }
import { hojeIso } from "./utils.js?v=20261209-115026";

export const CATEGORIAS = [
  ["juridica", "Jurídica"], ["fiscal", "Fiscal / trabalhista"], ["tecnica", "Técnica"], ["economica", "Econ.-financeira"], ["pessoas", "Pessoas / sócios"], ["outros", "Outros"],
];
export const catNome = (k) => (CATEGORIAS.find(([c]) => c === k) || [, "Outros"])[1];

// Modelos: preenchem emissor, site e a validade típica (dias) a partir da emissão. validadeDias null = sem validade.
export const MODELOS = [
  { id: "cnd_federal", nome: "Certidão Negativa de Débitos Federais e Dívida Ativa da União (RFB/PGFN)", categoria: "fiscal", emissor: "Receita Federal / PGFN", site: "https://solucoes.receita.fazenda.gov.br/Servicos/certidaointernet/PJ/Emitir", validadeDias: 180, avisoDias: 15 },
  { id: "crf_fgts", nome: "Certificado de Regularidade do FGTS (CRF)", categoria: "fiscal", emissor: "Caixa Econômica Federal", site: "https://consulta-crf.caixa.gov.br/consultacrf/pages/consultaEmpregador.jsf", validadeDias: 30, avisoDias: 7 },
  { id: "cndt", nome: "Certidão Negativa de Débitos Trabalhistas (CNDT)", categoria: "fiscal", emissor: "Tribunal Superior do Trabalho", site: "https://cndt-certidao.tst.jus.br/inicio.faces", validadeDias: 180, avisoDias: 10 },
  { id: "cnd_estadual", nome: "Certidão Negativa de Débitos Estaduais (SEF/SC)", categoria: "fiscal", emissor: "Secretaria de Estado da Fazenda de SC", site: "https://sat.sef.sc.gov.br/tax.NET/Sat.CtaCte.Web/SolicitacaoCnd.aspx", validadeDias: 60, avisoDias: 15 },
  { id: "cnd_municipal", nome: "Certidão Negativa de Débitos Municipais (Itajaí)", categoria: "fiscal", emissor: "Prefeitura de Itajaí", site: "https://itajai.atende.net/", validadeDias: 90, avisoDias: 15 },
  { id: "sicaf", nome: "SICAF — Situação do fornecedor / níveis de credenciamento", categoria: "fiscal", emissor: "Compras.gov.br", site: "https://www3.comprasnet.gov.br/sicaf-web/public/pages/consultas/consultarRestricaoContratarAdministracaoPublica.jsf", validadeDias: 30, avisoDias: 7 },
  { id: "falencia", nome: "Certidão Negativa de Falência, Concordata e Recuperação Judicial", categoria: "economica", emissor: "TJSC — Comarca de Itajaí", site: "https://esaj.tjsc.jus.br/sco/abrirCadastro.do", validadeDias: 60, avisoDias: 15 },
  { id: "balanco", nome: "Balanço patrimonial e demonstrações do último exercício (com índices)", categoria: "economica", emissor: "Contabilidade / JUCESC", site: "", validadeDias: null, avisoDias: 60, obs: "Validade: até 30/04 do ano seguinte (ou 30/06 com ECD). Índices em Parâmetros → Balanço." },
  { id: "contrato_social", nome: "Contrato social consolidado / última alteração", categoria: "juridica", emissor: "JUCESC", site: "https://www.jucesc.sc.gov.br/", validadeDias: null, avisoDias: 0 },
  { id: "cnpj", nome: "Comprovante de inscrição e situação cadastral (Cartão CNPJ)", categoria: "juridica", emissor: "Receita Federal", site: "https://solucoes.receita.fazenda.gov.br/servicos/cnpjreva/cnpjreva_solicitacao.asp", validadeDias: null, avisoDias: 0 },
  { id: "inscricao_estadual", nome: "Comprovante de inscrição estadual (SINTEGRA / CCC)", categoria: "juridica", emissor: "SEF/SC", site: "https://sat.sef.sc.gov.br/tax.NET/Sat.CadastroWeb/ConsultaCadastro.aspx", validadeDias: null, avisoDias: 0 },
  { id: "alvara", nome: "Alvará de localização e funcionamento", categoria: "juridica", emissor: "Prefeitura de Itajaí", site: "https://itajai.atende.net/", validadeDias: 365, avisoDias: 30 },
  { id: "simples", nome: "Comprovante de opção pelo Simples Nacional / Declaração de ME-EPP", categoria: "juridica", emissor: "Receita Federal", site: "https://www8.receita.fazenda.gov.br/SimplesNacional/aplicacoes.aspx?id=21", validadeDias: null, avisoDias: 0 },
  { id: "atestado", nome: "Atestado de capacidade técnica", categoria: "tecnica", emissor: "Órgão / cliente atestante", site: "", validadeDias: null, avisoDias: 0, obs: "Cadastre um por atestante (ex.: Atestado — Prefeitura de X)." },
  { id: "cnj_improbidade", nome: "Certidão Negativa de Improbidade Administrativa e Inelegibilidade (CNJ)", categoria: "juridica", emissor: "Conselho Nacional de Justiça", site: "https://www.cnj.jus.br/improbidade_adm/consultar_requerido.php", validadeDias: 90, avisoDias: 15, obs: "Sem validade impressa; editais costumam aceitar até 90 dias da emissão. Faz parte da consulta consolidada (TCU)." },
  { id: "cgu_correcional", nome: "Certidão Negativa Correcional — CGU (CEIS, CNEP, CEPIM, ePAD)", categoria: "juridica", emissor: "Controladoria-Geral da União", site: "https://certidoes.cgu.gov.br/", validadeDias: 30, avisoDias: 7, obs: "Validade de 30 dias impressa na certidão." },
  { id: "consulta_consolidada", nome: "Consulta Consolidada de Pessoa Jurídica (TCU: CEIS, CNEP, CNJ, inidôneos)", categoria: "juridica", emissor: "Tribunal de Contas da União", site: "https://certidoes-apf.apps.tcu.gov.br/", validadeDias: 30, avisoDias: 7, obs: "Relatório com as 4 bases; sem validade impressa — emitir perto da sessão (pregoeiro consulta no dia)." },
  { id: "procuracao", nome: "Procuração / documento do representante", categoria: "pessoas", emissor: "Cartório", site: "", validadeDias: 365, avisoDias: 30 },
  { id: "doc_socio", nome: "RG e CPF do sócio-administrador", categoria: "pessoas", emissor: "", site: "", validadeDias: null, avisoDias: 0 },
  { id: "outro", nome: "Outro documento", categoria: "outros", emissor: "", site: "", validadeDias: 90, avisoDias: 15 },
];
export const modeloPorId = (id) => MODELOS.find((m) => m.id === id) || null;

// validade = emissão + dias (ISO); null quando o modelo não tem validade
export function calcularValidade(emissaoIso, dias) {
  if (!emissaoIso || !dias) return "";
  const d = new Date(emissaoIso + "T12:00:00"); d.setDate(d.getDate() + dias); return d.toISOString().slice(0, 10);
}

export const diasAte = (iso, hoje = hojeIso()) => (iso ? Math.round((new Date(iso + "T12:00:00") - new Date(hoje + "T12:00:00")) / 864e5) : null);

// Situação: { cod: "sem_anexo"|"vencido"|"vencendo"|"valido"|"sem_validade", txt, cls, cor, dias, ord }
export function situacao(d, hoje = hojeIso()) {
  if (!d?.anexo?.url) return { cod: "sem_anexo", txt: "Sem anexo", cls: "tag-red", cor: "var(--red)", dias: null, ord: 0 };
  if (d.semValidade || !d.validade) return { cod: "sem_validade", txt: "Sem validade", cls: "tag-gray", cor: "var(--muted)", dias: null, ord: 4 };
  const dias = diasAte(d.validade, hoje); const aviso = d.avisoDias == null ? 15 : +d.avisoDias;
  if (dias < 0) return { cod: "vencido", txt: `Vencido há ${-dias} dia${dias === -1 ? "" : "s"}`, cls: "tag-red", cor: "var(--red)", dias, ord: 1 };
  if (dias === 0) return { cod: "vencendo", txt: "Vence hoje", cls: "tag-orange", cor: "var(--orange)", dias, ord: 2 };
  if (dias <= aviso) return { cod: "vencendo", txt: `Vence em ${dias} dia${dias === 1 ? "" : "s"}`, cls: "tag-orange", cor: "var(--orange)", dias, ord: 2 };
  return { cod: "valido", txt: `Válido · ${dias} dias`, cls: "tag-green", cor: "var(--green)", dias, ord: 3 };
}

// Resumo para KPIs / Dashboard
export function resumoDocs(docs, hoje = hojeIso()) {
  const s = docs.map((d) => ({ d, s: situacao(d, hoje) }));
  const vencidos = s.filter((x) => x.s.cod === "vencido"), vencendo = s.filter((x) => x.s.cod === "vencendo"), semAnexo = s.filter((x) => x.s.cod === "sem_anexo");
  const validos = s.filter((x) => x.s.cod === "valido" || x.s.cod === "sem_validade");
  const proximo = [...vencendo, ...validos.filter((x) => x.s.dias != null)].sort((a, b) => (a.s.dias ?? 1e9) - (b.s.dias ?? 1e9))[0] || null;
  return { total: docs.length, validos: validos.length, vencidos, vencendo, semAnexo, proximo, completo: docs.length > 0 && !vencidos.length && !semAnexo.length,
    aRenovar: [...vencidos, ...vencendo, ...semAnexo].sort((a, b) => a.s.ord - b.s.ord || (a.s.dias ?? 0) - (b.s.dias ?? 0)) };
}

// Documentos que não estarão válidos numa data (sessão do pregão): vencidos antes dela ou sem anexo
export function docsParaData(docs, dataIso) {
  if (!dataIso) return { problemas: [], ok: 0 };
  const problemas = []; let ok = 0;
  docs.forEach((d) => {
    if (!d.anexo?.url) return problemas.push({ d, motivo: "sem anexo" });
    if (d.semValidade || !d.validade) return ok++;
    if (d.validade < dataIso) problemas.push({ d, motivo: d.validade < hojeIso() ? "vencido" : `vence em ${d.validade.split("-").reverse().join("/")}, antes da sessão` }); else ok++;
  });
  return { problemas, ok };
}

// ---------- Cruzamento: exigências do edital (IA) × documentos cadastrados ----------
const TIPO_CAT = { juridica: "juridica", fiscal: "fiscal", tecnica: "tecnica", economica: "economica", providencia: "outros" };
const norm = (t) => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const PALAVRAS_FRACAS = new Set(["certidao", "negativa", "prova", "regularidade", "documento", "documentos", "comprovante", "copia", "copias", "para", "com", "dos", "das", "de", "do", "da", "e", "ou", "em", "ao", "a", "o", "que", "nao", "ultimo", "ultima", "atual", "vigente", "valida", "emitida", "emitido"]);
const tokens = (t) => norm(t).split(/[^a-z0-9]+/).filter((w) => w.length >= 4 && !PALAVRAS_FRACAS.has(w));
function afinidade(exig, doc) {
  const a = new Set(tokens(exig.nome + " " + exig.descricao)), b = tokens(doc.nome + " " + (doc.emissor || "")); let n = 0; b.forEach((w) => { if (a.has(w)) n++; });
  return n;
}
// Devolve [{ x, docs:[...], status: "ok"|"atencao"|"falta"|"providencia", motivo }]
export function cruzarHabilitacao(exigencias, docs, dataSessao, hoje = hojeIso()) {
  const ref = dataSessao && dataSessao >= hoje ? dataSessao : hoje;
  return (exigencias || []).map((x) => {
    if (x.natureza === "providencia") return { x, docs: [], status: "providencia", motivo: x.condicao || "" };
    // certificados de produto e catálogos ficam no cadastro de Produtos, não neste módulo
    if (x.modelo === "certificado_produto" || x.modelo === "catalogo") return { x, docs: [], status: "produto", motivo: "confira na ficha dos produtos cotados" };
    let cand = x.modelo && x.modelo !== "outro" ? docs.filter((d) => d.modelo === x.modelo) : [];
    if (!cand.length) { const pont = docs.map((d) => ({ d, n: afinidade(x, d) })).filter((p) => p.n >= 2).sort((a, b) => b.n - a.n); cand = pont.slice(0, 3).map((p) => p.d); }
    if (!cand.length) return { x, docs: [], status: "falta", motivo: "nenhum documento cadastrado corresponde" };
    const motivos = []; let nivel = "ok";
    cand.forEach((d) => {
      const s = situacao(d, hoje);
      if (s.cod === "sem_anexo") { nivel = "atencao"; motivos.push(`${curto(d.nome)}: sem anexo`); return; }
      if (!d.semValidade && d.validade && d.validade < ref) { nivel = "atencao"; motivos.push(`${curto(d.nome)}: ${d.validade < hoje ? "vencido" : `vence ${fmtBr(d.validade)}, antes da sessão`}`); }
      if (x.prazoEmissaoDias && d.emissao) { const idade = Math.round((new Date(ref + "T12:00:00") - new Date(d.emissao + "T12:00:00")) / 864e5); if (idade > x.prazoEmissaoDias) { nivel = "atencao"; motivos.push(`${curto(d.nome)}: emitido há ${idade} dias; o edital aceita até ${x.prazoEmissaoDias}`); } }
    });
    if (nivel === "ok" && x.condicao) { nivel = "conferir"; motivos.push(`conferir condição: ${x.condicao}`); }
    return { x, docs: cand, status: nivel, motivo: motivos.join(" · ") };
  });
}
const curto = (n) => String(n || "").split(" (")[0].slice(0, 40);
const fmtBr = (iso) => String(iso || "").slice(0, 10).split("-").reverse().join("/");
export function resumoHabilitacao(linhas) {
  const c = { ok: 0, conferir: 0, atencao: 0, falta: 0, providencia: 0, produto: 0 }; linhas.forEach((l) => c[l.status]++);
  const docsN = linhas.filter((l) => l.status !== "providencia" && l.status !== "produto").length; const atendidas = c.ok + c.conferir;
  const faltas = linhas.filter((l) => l.status === "falta").map((l) => l.x.nome); const atencoes = linhas.filter((l) => l.status === "atencao").map((l) => l.motivo);
  return { ...c, docsN, atendidas, texto: docsN ? `Habilitação: ${atendidas} de ${docsN} exigências atendidas${faltas.length ? ` — falta ${faltas.slice(0, 2).map((n) => n.toLowerCase()).join(", ")}${faltas.length > 2 ? ` (+${faltas.length - 2})` : ""}` : ""}${atencoes.length ? ` · ${atencoes[0]}${atencoes.length > 1 ? ` (+${atencoes.length - 1})` : ""}` : ""}` : "" , grave: faltas.length > 0 || atencoes.length > 0 };
}
export const categoriaDoTipo = (t) => TIPO_CAT[t] || "outros";
