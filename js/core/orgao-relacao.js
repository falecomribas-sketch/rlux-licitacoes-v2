// Relacionamento com o órgão: classificação (normal / atenção / evitar), motivos, histórico interno e indicadores
// calculados dos dados que já existem (cobranças pagas, propostas, desclassificações).
// Gravado no próprio órgão: o.relacao = { classif, motivos: [] }, o.historico = [...] (mesmo formato de historico.js).
import { store } from "./store.js?v=20270102-123850";
import { esc, fmtD, toTitleCase } from "./utils.js?v=20270102-123850";
import { getLicit, getProp, isVencido, propTotal } from "./domain.js?v=20270102-123850";
import { formModal, lerForm, campo, select, linha } from "./forms.js?v=20270102-123850";
import { toast, closeModal, icon } from "./ui.js?v=20270102-123850";
import { entradasDe, comEntradas, entrada, blocoHistorico, ligarHistorico } from "./historico.js?v=20270102-123850";

export const CLASSIF = [["normal", "Normal"], ["atencao", "Atenção"], ["evitar", "Evitar"]];
export const MOTIVOS = [["atraso", "Paga com atraso"], ["fracionado", "Entrega muito fracionada"], ["penalizou", "Já nos penalizou"], ["marca", "Cria caso na troca de marca"], ["amostra", "Exige amostra / laudo além do edital"], ["comunicacao", "Comunicação difícil"]];
export const LIMITE_ATRASO = 45; // dias — acima disso, "Paga com atraso" acende sozinho
export const FRACIONADO_MIN_EMP = 6; // a partir de quantos empenhos avaliamos fracionamento
export const FRACIONADO_PCT = 15; // ticket médio abaixo de x% do valor médio das propostas vencidas => "Entrega muito fracionada"
const valorEmp = (e) => +(e.valorRecebido || e.valorEmpenho || 0);
const brl = (v) => (v == null ? "—" : v.toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 }));
const motivoNome = (k) => (MOTIVOS.find((m) => m[0] === k) || [])[1] || k;

// Órgão de uma cobrança (empenho → proposta/adesão → órgão; ou avulsa)
function orgaoDaCobranca(c) {
  if (c.avulsa) return c.avOrgaoId || "";
  const e = store.find("empenhos", c.empenhoId); if (!e) return "";
  if (e.adesaoId) { const a = store.find("adesoes", e.adesaoId); return a?.orgaoId || ""; }
  const p = getProp(e.propostaId); return p ? (getLicit(p.licitacaoId).orgaoId || "") : "";
}
// Agregados por órgão calculados numa única passagem e guardados até a próxima alteração de dados
// (as listas chamam relacaoDe() por linha e por ordenação — sem cache, cada linha varria todas as cobranças e propostas).
let agg = null;
function agregados() {
  if (agg) return agg; agg = new Map();
  const de = (id) => { if (!agg.has(id)) agg.set(id, { dias: [], props: [], pen: [], emp: [] }); return agg.get(id); };
  store.get("cobrancas").forEach((c) => { if (c.status !== "Pago" || !c.pagamento || !c.emissao) return; const oid = orgaoDaCobranca(c); if (!oid) return;
    const d = Math.round((new Date(c.pagamento + "T00:00:00") - new Date(c.emissao + "T00:00:00")) / 864e5); if (d >= 0 && d < 1000) de(oid).dias.push(d); });
  const licOrg = new Map(store.get("licitacoes").map((l) => [l.id, l.orgaoId]));
  store.get("propostas").forEach((p) => { if (p.espelhoDeAtaId) return; const oid = licOrg.get(p.licitacaoId); if (!oid) return; const a = de(oid); a.props.push(p); (p.desclassificacoes || []).forEach((d) => a.pen.push({ ...d, prop: p })); });
  // Empenhos: adesão conta para o órgão aderente; os demais, para o órgão da licitação da proposta
  const propLic = new Map(store.get("propostas").map((p) => [p.id, p.licitacaoId]));
  const adesOrg = new Map(store.get("adesoes").map((a) => [a.id, a.orgaoId]));
  store.get("empenhos").forEach((e) => { const oid = e.adesaoId ? adesOrg.get(e.adesaoId) : licOrg.get(propLic.get(e.propostaId)); if (!oid) return; const v = valorEmp(e); if (v > 0) de(oid).emp.push(v); });
  return agg;
}
try { store.on("*", () => { agg = null; }); } catch { /* fora do app (testes) */ }
export const invalidarRelacao = () => { agg = null; };

// Prazo médio entre a emissão da NF e o pagamento, nas cobranças pagas do órgão
export function prazoMedioPagamento(orgaoId) {
  const dias = agregados().get(orgaoId)?.dias || [];
  return { n: dias.length, dias: dias.length ? Math.round(dias.reduce((s, d) => s + d, 0) / dias.length) : null, max: dias.length ? Math.max(...dias) : null };
}
// Ticket médio por empenho e total empenhado com o órgão
export function empenhosDoOrgao(orgaoId) {
  const v = agregados().get(orgaoId)?.emp || []; const total = v.reduce((s, x) => s + x, 0);
  return { n: v.length, total, medio: v.length ? total / v.length : null, min: v.length ? Math.min(...v) : null, max: v.length ? Math.max(...v) : null };
}
// Fracionamento: muitos empenhos pequenos em relação ao valor médio das propostas vencidas
function fracionamentoDe(orgaoId) {
  const a = agregados().get(orgaoId); if (!a) return null; const emp = empenhosDoOrgao(orgaoId);
  const venc = a.props.filter(isVencido); const registrado = venc.reduce((s, p) => s + propTotal(p), 0);
  if (emp.n < FRACIONADO_MIN_EMP || !venc.length || registrado <= 0) return null;
  const mediaVenc = registrado / venc.length; const pct = emp.medio / mediaVenc * 100;
  return pct < FRACIONADO_PCT ? { n: emp.n, medio: emp.medio, pct } : null;
}
export function indicadores(orgaoId) {
  const a = agregados().get(orgaoId) || { props: [], pen: [], emp: [] }; const props = a.props;
  const venc = props.filter(isVencido); const vencidas = venc.length; const registrado = venc.reduce((s, p) => s + propTotal(p), 0); const emp = empenhosDoOrgao(orgaoId);
  const ult = props.map((p) => ({ p, l: getLicit(p.licitacaoId) })).sort((x, y) => String(y.l.data || "").localeCompare(String(x.l.data || "")))[0] || null;
  return { prazo: prazoMedioPagamento(orgaoId), propostas: { n: props.length, vencidas, pct: props.length ? Math.round(vencidas / props.length * 100) : null, registrado, porVitoria: vencidas ? emp.total / vencidas : null, pctEmpenhado: registrado > 0 ? Math.round(emp.total / registrado * 100) : null }, empenhos: emp, penalidades: a.pen, ultimo: ult ? { numero: ult.l.numero || "", tipo: ult.l.tipo || "", data: ult.l.data || "", status: ult.p.status || "" } : null };
}
// Situação consolidada: classificação gravada + motivos marcados + motivos automáticos
export function relacaoDe(o) {
  if (!o || !o.id) return { classif: "normal", motivos: [], auto: {}, nivel: "normal", ultima: null, textos: [] };
  const r = o.relacao || {}; const motivos = new Set(r.motivos || []); const auto = {};
  const pz = prazoMedioPagamento(o.id); if (pz.dias != null && pz.dias > LIMITE_ATRASO) { motivos.add("atraso"); auto.atraso = pz; }
  const pen = agregados().get(o.id)?.pen || []; if (pen.length) { motivos.add("penalizou"); auto.penalizou = pen.length; }
  const fr = fracionamentoDe(o.id); if (fr) { motivos.add("fracionado"); auto.fracionado = fr; }
  const classif = r.classif || "normal";
  const nivel = classif === "evitar" ? "evitar" : classif === "atencao" || motivos.size ? "atencao" : "normal";
  const textos = [...motivos].map((k) => k === "atraso" && auto.atraso ? `Paga com atraso (média de ${auto.atraso.dias} dias em ${auto.atraso.n} NF${auto.atraso.n > 1 ? "s" : ""})` : k === "penalizou" && auto.penalizou ? `Já nos penalizou (${auto.penalizou} desclassificação/penalidade registrada${auto.penalizou > 1 ? "s" : ""})` : k === "fracionado" && auto.fracionado ? `Entrega muito fracionada (ticket médio ${brl(auto.fracionado.medio)} em ${auto.fracionado.n} empenhos)` : motivoNome(k));
  return { classif, motivos: [...motivos], auto, nivel, ultima: entradasDe(o)[0] || null, textos };
}
export const NIVEL_TAG = { normal: "tag-gray", atencao: "tag-amber", evitar: "tag-red" };
export const nivelNome = (n) => (n === "evitar" ? "Evitar" : n === "atencao" ? "Atenção" : "Normal");
// Marcador discreto para listas (triângulo âmbar / vermelho) — vazio para órgão normal
export function marcadorOrgao(o) {
  const r = relacaoDe(o); if (r.nivel === "normal") return "";
  return `<span class="org-mark ${r.nivel}" title="${esc(nivelNome(r.nivel))}: ${esc(r.textos.join(" · ") || "sem motivo informado")}" aria-label="${esc(nivelNome(r.nivel))}"></span>`;
}
// Faixa de alerta (análise de edital, proposta). Vazia para órgão normal.
export function faixaOrgao(o, { acao = "", semBotao = false } = {}) {
  const r = relacaoDe(o); if (r.nivel === "normal") return "";
  const nome = toTitleCase(o.nome || ""); const local = [o.municipio, o.estado].filter(Boolean).join("/");
  const quando = r.ultima ? new Date(r.ultima.data).toLocaleDateString("pt-BR") : "";
  return `<div class="org-faixa ${r.nivel}" role="status">${icon(r.nivel === "evitar" ? "x" : "alert", "ic")}<div style="flex:1;min-width:0">
      <div class="org-faixa-t">${r.nivel === "evitar" ? "Órgão marcado como evitar" : "Órgão em atenção"} · ${esc(nome)}${local ? ` (${esc(local)})` : ""}</div>
      <div class="org-faixa-m">${r.textos.length ? r.textos.map(esc).join(" · ") : "Classificado manualmente, sem motivo marcado"}</div>
      ${r.ultima ? `<div class="org-faixa-n">Última anotação, ${quando}${r.ultima.por && r.ultima.por !== "sistema" ? ` (${esc(String(r.ultima.por).split("@")[0])})` : ""}: <em>“${esc(r.ultima.texto.slice(0, 180))}${r.ultima.texto.length > 180 ? "…" : ""}”</em></div>` : ""}</div>
    ${acao}${semBotao ? "" : `<button type="button" class="btn btn-ghost btn-sm" data-org-anotar="${esc(o.id)}">Ver / anotar</button>`}</div>`;
}
// Texto curto para contexto da IA / resumo
export function resumoRelacao(o) { const r = relacaoDe(o); if (r.nivel === "normal") return ""; return `${nivelNome(r.nivel)}: ${r.textos.join("; ")}${r.ultima ? `. Última anotação: ${r.ultima.texto}` : ""}`; }

// Campos do bloco "Relacionamento" (usado no formulário do órgão). Lê com lerRelacaoForm(form).
export function blocoRelacao(o) {
  const r = o?.relacao || {}; const marc = new Set(r.motivos || []); const ind = o?.id ? indicadores(o.id) : null; const rel = o?.id ? relacaoDe(o) : null;
  const stat = (k, v, sub, bad) => `<div class="org-stat"><div class="k">${k}</div><div class="v ${bad ? "bad" : ""}">${v}</div><div class="muted" style="font-size:11px">${sub}</div></div>`;
  return `<div class="form-section"><span>Relacionamento</span><span class="muted" style="font-weight:400;text-transform:none;letter-spacing:0;font-size:12px">como este órgão se comporta conosco — alerta na análise de editais</span></div>
    ${linha(campo("Classificação", select("rel_classif", CLASSIF, r.classif || "normal")),
      `<div class="field" style="grid-column:span 2"><span>Motivos</span><div class="org-chips">${MOTIVOS.map(([k, n]) => `<label class="chip org-chip ${marc.has(k) ? "active" : ""}"><input type="checkbox" name="rel_m_${k}" ${marc.has(k) ? "checked" : ""} hidden>${esc(n)}${rel?.auto?.[k] ? ` <span class="muted" title="Detectado automaticamente">· auto</span>` : ""}</label>`).join("")}</div></div>`)}
    ${ind ? `<div class="org-stats">
      ${stat("Prazo médio de pagamento", ind.prazo.dias != null ? `${ind.prazo.dias} dias` : "—", ind.prazo.n ? `${ind.prazo.n} NF(s) paga(s) · emissão → pagamento · maior: ${ind.prazo.max} dias` : "sem NF paga registrada", ind.prazo.dias != null && ind.prazo.dias > LIMITE_ATRASO)}
      ${stat("Ticket médio por empenho", ind.empenhos.medio != null ? brl(ind.empenhos.medio) : "—", ind.empenhos.n ? `${ind.empenhos.n} empenho(s) · total ${brl(ind.empenhos.total)}<br>menor ${brl(ind.empenhos.min)} · maior ${brl(ind.empenhos.max)}` : "nenhum empenho registrado", !!rel?.auto?.fracionado)}
      ${stat("Propostas / atas", ind.propostas.n ? `${ind.propostas.vencidas} de ${ind.propostas.n}` : "0", ind.propostas.n ? `${ind.propostas.pct}% vencidas${ind.propostas.porVitoria != null ? ` · ${brl(ind.propostas.porVitoria)} empenhados por vitória` : ""}${ind.propostas.pctEmpenhado != null ? `<br>${ind.propostas.pctEmpenhado}% do registrado já empenhado` : ""}` : "nenhuma ainda", false)}
      ${stat("Desclassificações / penalidades", ind.penalidades.length, ind.penalidades.length ? ind.penalidades.slice(0, 2).map((d) => `${fmtD(d.data)}${d.motivo ? ` · ${esc(d.motivo.slice(0, 40))}` : ""}`).join("; ") : "nenhuma registrada", ind.penalidades.length > 0)}
      ${stat("Último certame", ind.ultimo ? esc(ind.ultimo.numero || "—") : "—", ind.ultimo ? `${ind.ultimo.data ? fmtD(ind.ultimo.data) : ""} · ${esc(ind.ultimo.status)}` : "", false)}
    </div>` : ""}
    ${blocoHistorico(o || {}, { rotulo: "Histórico interno", nome: "rel_nota" })}`;
}
export function ligarRelacao(form, o, salvarHistorico) {
  form.querySelectorAll(".org-chip input").forEach((i) => i.addEventListener("change", () => i.closest(".org-chip").classList.toggle("active", i.checked)));
  if (o?.id && salvarHistorico) ligarHistorico(form, o, salvarHistorico);
}
// Devolve { relacao, historico } a gravar no órgão a partir do form
export function lerRelacaoForm(form, o) {
  const v = lerForm(form); const motivos = MOTIVOS.map(([k]) => k).filter((k) => !!v[`rel_m_${k}`]);
  const nota = (v.rel_nota || "").trim();
  return { relacao: { classif: v.rel_classif || "normal", motivos }, historico: comEntradas(o || {}, nota ? [entrada(nota)] : []) };
}

// Caixinha "Anotar no órgão": classificação + motivos + anotação. pre = { texto, motivos: [] }
export function anotarNoOrgao(orgaoId, pre = {}) {
  const o = store.find("orgaos", orgaoId); if (!o) return toast("Órgão não encontrado.", "erro");
  const r = o.relacao || {}; const marc = new Set([...(r.motivos || []), ...(pre.motivos || [])]); const rel = relacaoDe(o);
  formModal({
    titulo: `Anotar no órgão — ${toTitleCase(o.nome || "")}`, largura: "md", salvarTexto: "Salvar no órgão",
    corpo: `
      ${rel.nivel !== "normal" ? `<div class="org-faixa ${rel.nivel}" style="margin-bottom:8px">${icon(rel.nivel === "evitar" ? "x" : "alert", "ic")}<div><div class="org-faixa-t">${nivelNome(rel.nivel)}</div><div class="org-faixa-m">${rel.textos.map(esc).join(" · ") || "sem motivo marcado"}</div></div></div>` : ""}
      ${linha(campo("Classificação", select("rel_classif", CLASSIF, r.classif || (pre.classif || "normal"))))}
      <div class="field"><span>Motivos</span><div class="org-chips">${MOTIVOS.map(([k, n]) => `<label class="chip org-chip ${marc.has(k) ? "active" : ""}"><input type="checkbox" name="rel_m_${k}" ${marc.has(k) ? "checked" : ""} hidden>${esc(n)}</label>`).join("")}</div></div>
      ${blocoHistorico(o, { rotulo: "Histórico interno", nome: "rel_nota" })}`,
    onAberto(form) { ligarRelacao(form, o, async (novo) => { await store.setItem("orgaos", { ...store.find("orgaos", o.id), historico: novo }); }); if (pre.texto) { const ta = form.querySelector("[name=rel_nota]"); ta.value = pre.texto; ta.focus(); } },
    async onSalvar(form) {
      const atual = store.find("orgaos", o.id) || o; const { relacao, historico } = lerRelacaoForm(form, atual);
      await store.setItem("orgaos", { ...atual, relacao, historico }); closeModal(); toast("Anotação registrada no órgão.");
    },
  });
}
// Entrada automática (tipo "sistema") + motivos, sem mexer na classificação. Usado por desclassificação, cobrança etc.
export async function registrarNoOrgao(orgaoId, texto, motivos = []) {
  const o = store.find("orgaos", orgaoId); if (!o || !texto) return;
  const r = o.relacao || {}; const ms = new Set([...(r.motivos || []), ...motivos]);
  await store.setItem("orgaos", { ...o, relacao: { classif: r.classif || "normal", motivos: [...ms] }, historico: comEntradas(o, [entrada(texto, "sistema")]) });
}
// Delegação de clique para os botões data-org-anotar dentro de um container
export function ligarAnotarOrgao(el) {
  el.addEventListener("click", (e) => { const b = e.target.closest("[data-org-anotar]"); if (!b) return; e.preventDefault(); anotarNoOrgao(b.dataset.orgAnotar); });
}
