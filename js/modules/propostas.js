// Propostas. Campos: id, num, licitacaoId, status, criadoEm, itens[], espelhoDeAtaId?, geracao?
// item: { num, produtoId, nome, codigo, marca, qtd, custo, preco, total }
import { store, newId } from "../core/store.js?v=20270102-132034";
import { dataTable, acoes, btnEditar, btnExcluir, onAction } from "../core/table.js?v=20270102-132034";
import { formModal, lerForm, campo, select, linha, exportarExcel } from "../core/forms.js?v=20270102-132034";
import { toast, confirmar, closeModal, openModal, icon, tag } from "../core/ui.js?v=20270102-132034";
import { registrarNoOrgao, faixaOrgao } from "../core/orgao-relacao.js?v=20270102-132034";
import { proximaVersao, registrarEmissao, emissoesDe, versaoAtual, mudancasDesde, comMotivoProximaVersao } from "../core/versoes.js?v=20270102-132034";
import { esc, h, raw, fmt, fmtD, fmtNum, toTitleCase, diasAte, hojeIso } from "../core/utils.js?v=20270102-132034";
import { podeEditar } from "../core/auth.js?v=20270102-132034";
import { getLicit, getOrgao, getPortal, getCat, propTotal, propEmpenhado, propMargem, isEspelho, ataDaProposta, STATUS_CLASS, STATUS_VENCIDO, statusExibido, propostaRenovada } from "../core/domain.js?v=20270102-132034";
import { ssel } from "../core/ssel.js?v=20270102-132034";
import { opcoesOrgaos } from "./licitacoes.js?v=20270102-132034";
import { gerarPdfProposta } from "../pdf/proposta.js?v=20270102-132034";
import { iniciarPreco, piso, getCfg, lucroLiquido, lucroLiquidoPedido, freteEstimado, encargoUF, notaEncargo, encargoPct } from "../core/preco.js?v=20270102-132034";
import { lerResultadosEffecti, resumoItem, classificarPerda, CLASSE_ROTULO, lanceDesempate } from "../core/resultados.js?v=20270102-132034";
import { abrirAnaliseDaProposta, analiseDaProposta } from "./edital.js?v=20270102-132034";
import { gerarPdfDeclaracoes } from "../pdf/declaracoes.js?v=20270102-132034";
import { dataLocal } from "../core/utils.js?v=20270102-132034";
import { comEntradas, entrada } from "../core/historico.js?v=20270102-132034";

export const STATUS = ["Em Andamento", "Ag. Solic. Docs", "Enviei Docs", "Faturado Parcial", "Faturado Total", "Vencida", "Perdida"];
let unsub = null;
const lerPrefEsp = () => { try { return localStorage.getItem("rlux.propostas.verRenovacoes") !== "0"; } catch { return true; } }; // padrão: renovações visíveis
let stFiltro = "", verEspelhos = lerPrefEsp();

export const opcoesLicitacoes = (orgaoId) => store.get("licitacoes").filter((l) => l.orgaoId === orgaoId)
  .sort((a, b) => (b.data || "").localeCompare(a.data || ""))
  .map((l) => ({ id: l.id, label: `${l.numero} — ${l.tipo || "?"}`, sub: `${fmtD(l.data)} · Portal ${getPortal(l.portalId).sigla || "—"}` }));

export default {
  id: "propostas", titulo: "Propostas", grupo: "Licitações", icone: "file",

  render(el) {
    stFiltro = ""; verEspelhos = lerPrefEsp();
    el.innerHTML = `
      <div class="grid grid-4" id="kpis" style="margin-bottom:16px"></div>
      <div class="page-head"><h2>Propostas</h2>
        <div class="actions">
          <button class="btn btn-ghost" data-act="excel">${icon("download")} Excel</button>
          ${podeEditar() ? `<button class="btn btn-primary" data-act="novo">${icon("plus")} Nova proposta</button>` : ""}
        </div></div>
      <div class="card">
        <div class="chip-filters">
          <span class="muted">Status:</span>
          <button class="chip ${!stFiltro ? "active" : ""}" data-act="st" data-id="">Todos</button>
          ${[...STATUS.slice(0, 6), "Renovada", STATUS[6]].map((s) => `<button class="chip ${stFiltro === s ? "active" : ""}" data-act="st" data-id="${s}">${s}</button>`).join("")}
          <label class="switch" style="margin-left:auto"><input type="checkbox" id="chk-esp" ${verEspelhos ? "checked" : ""}> Mostrar renovações de ATA</label>
        </div>
        <div class="card-body flush" id="tbl"></div></div>`;

    const hoje = new Date();
    const linhas = () => store.get("propostas").filter((p) => (verEspelhos || stFiltro === "Renovada" || !isEspelho(p)) && (!stFiltro || statusExibido(p) === stFiltro));

    const kpis = () => {
      const data = linhas();
      const venc = data.filter((p) => STATUS_VENCIDO.includes(p.status)).reduce((s, p) => s + propTotal(p), 0);
      const emp = data.reduce((s, p) => s + propEmpenhado(p.id), 0);
      const v30 = data.filter((p) => { const a = ataDaProposta(p.id); const d = a?.vencimento ? diasAte(a.vencimento) : null; return d !== null && d >= 0 && d <= 30; }).length;
      el.querySelector("#kpis").innerHTML = `
        <div class="kpi"><div class="kpi-label">Propostas</div><div class="kpi-value">${data.length}</div></div>
        <div class="kpi"><div class="kpi-label">Valor vencido</div><div class="kpi-value" style="color:var(--green)">${fmt(venc)}</div></div>
        <div class="kpi"><div class="kpi-label">Total empenhado</div><div class="kpi-value">${fmt(emp)}</div></div>
        <div class="kpi"><div class="kpi-label">ATAs vencendo em 30 dias</div><div class="kpi-value" style="color:${v30 ? "var(--amber-txt)" : "inherit"}">${v30}</div></div>`;
    };

    const tabela = dataTable({
      el: el.querySelector("#tbl"), rows: linhas,
      search: (p, q) => { const l = getLicit(p.licitacaoId), o = getOrgao(l.orgaoId); return [String(p.num), l.numero, l.tipo, o.nome, o.uasg, o.cnpj, p.status, fmtD(l.data), ...(o.contatos || []).map((c) => c.email)].some((x) => (x || "").toLowerCase().includes(q)); },
      placeholder: "Buscar nº, pregão, órgão, UASG, status…",
      sort: { key: "data", dir: "desc" }, empty: "Nenhuma proposta",
      columns: [
        { key: "data", label: "Data lic.", width: "95px", sort: (p) => getLicit(p.licitacaoId).data || "", render: (p) => fmtD(getLicit(p.licitacaoId).data) },
        { key: "numero", label: "Pregão / Nº", sort: (p) => getLicit(p.licitacaoId).numero || "", render: (p) => { const l = getLicit(p.licitacaoId);
          return `<strong>${esc(l.numero || "?")}</strong>${isEspelho(p) ? ` ${tag(`${p.geracao || 2}ª vig.`, "tag-purple")}` : ""}${p.origemIA ? ` ${tag("IA", "tag-teal")}` : ""}${versaoAtual(p)?.v > 1 ? ` <span class="tag tag-gray" title="Emitida ${versaoAtual(p).v} vezes com conteúdo diferente · última em ${new Date(versaoAtual(p).data).toLocaleDateString("pt-BR")}">v${versaoAtual(p).v}</span>` : ""}<div class="muted" style="font-size:11px">${esc(l.tipo || "")} · #${p.num || "?"}</div>`; } },
        { key: "uasg", label: "UASG", width: "85px", sort: (p) => getOrgao(getLicit(p.licitacaoId).orgaoId).uasg || "", render: (p) => { const u = String(getOrgao(getLicit(p.licitacaoId).orgaoId).uasg || "").trim(); if (!u) return "—"; const curto = u.split(/\s+/)[0]; return `<span class="tag tag-purple" title="${esc(u)}">${esc(curto)}</span>`; } },
        { key: "orgao", label: "Órgão", sort: (p) => getOrgao(getLicit(p.licitacaoId).orgaoId).nome || "", render: (p) => esc(toTitleCase(getOrgao(getLicit(p.licitacaoId).orgaoId).nome || "—")) },
        { key: "itens", label: "Itens", num: true, sort: (p) => (p.itens || []).length, render: (p) => String((p.itens || []).length) },
        { key: "total", label: "Total / empenho", num: true, sort: (p) => propTotal(p), render: (p) => { const t = propTotal(p), e = propEmpenhado(p.id), pct = t ? Math.round(e / t * 100) : 0;
          return `<strong>${fmt(t)}</strong><div class="prog"><div class="prog-fill ${pct >= 100 ? "full" : ""}" style="width:${Math.min(pct, 100)}%"></div></div><span class="muted" style="font-size:11px">${pct}% empenhado</span>`; } },
        { key: "emp", label: "Empenhado", num: true, sort: (p) => propEmpenhado(p.id), render: (p) => `<span style="color:var(--green)">${fmt(propEmpenhado(p.id))}</span>` },
        { key: "margem", label: "Margem", num: true, sort: (p) => propMargem(p) ?? -Infinity, render: (p) => { const m = propMargem(p); if (m === null) return '<span class="muted">—</span>';
          return `<strong style="color:${m >= 15 ? "var(--green)" : m >= 0 ? "var(--amber-txt)" : "var(--red)"}">${m.toFixed(1)}%</strong>`; } },
        { key: "margemAtual", label: "Margem atual", num: true, sort: (p) => margemAtual(p)?.pct ?? -Infinity, render: (p) => { const a = margemAtual(p); if (!a) return '<span class="muted">—</span>';
          // cor pela margem do conjunto (como a coluna Margem); item isolado abaixo do piso vira nota, não pinta o total
          const cor = a.abaixoLucroMin ? (a.pct < 0 ? "var(--red)" : "var(--amber-txt)") : "var(--green)"; const tit = a.abaixoLucroMin ? "Com o custo atual, o lucro líquido do conjunto ficou abaixo do lucro mínimo" : "Margem recalculada com o custo atual do cadastro";
          return `<strong style="color:${cor}" title="${tit}">${a.pct.toFixed(1)}%</strong><div class="muted" style="font-size:11px">${a.varCusto === null ? "custos conferem" : `custo ${a.varCusto > 0 ? "+" : ""}${a.varCusto.toFixed(1)}%`}</div>${a.itensAbaixo ? `<div style="font-size:11px;color:var(--red)" title="Com o custo atual, ${a.itensAbaixo} item(ns) têm preço abaixo do piso (além da folga de desempate)">${a.itensAbaixo} item(ns) abaixo do piso</div>` : ""}`; } },
        { key: "venc", label: "Venc. ATA", sort: (p) => ataDaProposta(p.id)?.vencimento || "", render: (p) => { const a = ataDaProposta(p.id); if (!a?.vencimento) return '<span class="muted">—</span>'; if (!isEspelho(p) && propostaRenovada(p)) return tag(`${fmtD(a.vencimento)} · renovada`, "tag-gray"); const d = diasAte(a.vencimento);
          return tag(`${fmtD(a.vencimento)} (${d}d)`, d < 0 ? "tag-red" : d <= 30 ? "tag-orange" : d <= 60 ? "tag-amber" : "tag-green"); } },
        { key: "status", label: "Status", sort: (p) => statusExibido(p), render: (p) => { const st = statusExibido(p); const ren = !isEspelho(p) ? propostaRenovada(p) : null; const orig = isEspelho(p) ? store.get("propostas").find((x) => x.id === store.find("atas", p.espelhoDeAtaId)?.propostaId) : null;
          return tag(st, STATUS_CLASS[st] || "tag-gray") + ((p.convocacoes || []).length ? ` <span class="tag tag-teal" title="${esc((p.convocacoes || []).map((c) => `Convocação em ${fmtD(c.data)} · itens ${(c.itens || []).join(", ")}${c.desclassificada ? ` · DESCLASSIFICADOS em ${fmtD(c.desclassificada.data)}` : ""}${c.por ? ` · por ${c.por.split("@")[0]}` : ""}${c.obs ? ` · ${c.obs}` : ""}`).join("\n"))}">convocação</span>` : "") + (st === "Renovada" ? `<div class="muted" style="font-size:11px">ATA ${p.geracao || 2}ª vigência${orig ? ` · origem #${esc(String(orig.num))}` : ""}</div>` : ren ? `<div class="muted" style="font-size:11px">renovada → ${(store.get("propostas").find((x) => x.espelhoDeAtaId === ataDaProposta(p.id)?.id)?.geracao) || 2}ª vig.</div>` : ""); } },
        { key: "acoes", label: "", sort: false, width: "120px", render: (p) => acoes(
          `<button class="icon-btn sm" data-act="pdf" data-id="${esc(p.id)}" title="Gerar PDF">${icon("print")}</button>`,
          ...(podeEditar() && !isEspelho(p) && ["Em Andamento", "Ag. Solic. Docs"].includes(p.status || "Em Andamento") ? [`<button class="icon-btn sm" data-act="resultado" data-id="${esc(p.id)}" title="Lançar resultado da disputa" style="color:var(--amber-txt)">${icon("trending")}</button>`] : []),
          ...(podeEditar() && !isEspelho(p) && (p.resultadoDisputa?.perdidos || []).length && ["Perdida", "Vencida", "Enviei Docs"].includes(p.status) ? [`<button class="icon-btn sm" data-act="convocar" data-id="${esc(p.id)}" title="Convocação do remanescente: fomos chamados para itens perdidos" style="color:var(--teal)">${icon("refresh")}</button>`] : []),
          ...(podeEditar() && !isEspelho(p) && p.resultadoDisputa && (((p.itens || []).length && STATUS_VENCIDO.includes(p.status)) || (p.desclassificacoes || []).length) ? [`<button class="icon-btn sm" data-act="desclassificar" data-id="${esc(p.id)}" title="Desclassificação após a disputa: vencemos itens mas fomos desclassificados na habilitação/formalização">${icon("alert")}</button>`] : []),
          ...(podeEditar() ? [btnEditar(p.id), btnExcluir(p.id, ataDaProposta(p.id) ? "Tem ATA vinculada" : "")] : [])) },
      ],
    });

    el.querySelector("#chk-esp").addEventListener("change", (e) => { verEspelhos = e.target.checked; try { localStorage.setItem("rlux.propostas.verRenovacoes", verEspelhos ? "1" : "0"); } catch {} kpis(); tabela.refresh(); });
    onAction(el, {
      st: (id) => { stFiltro = id; el.querySelectorAll(".chip").forEach((c) => c.classList.toggle("active", c.dataset.id === id)); kpis(); tabela.refresh(); },
      novo: () => abrirForm(),
      editar: (id) => abrirForm(store.find("propostas", id)),
      pdf: (id) => opcoesPdf(store.find("propostas", id)),
      resultado: (id) => lancarResultado(store.find("propostas", id)),
      convocar: (id) => convocarRemanescente(store.find("propostas", id)),
      desclassificar: (id) => desclassificarItens(store.find("propostas", id)),
      excluir: async (id) => {
        if (!await confirmar("Excluir esta proposta?", { ok: "Excluir", perigo: true })) return;
        await store.remove("propostas", id); toast("Proposta excluída.");
      },
      excel: () => exportarExcel(store.get("propostas").filter((p) => !isEspelho(p)).map((p) => { const l = getLicit(p.licitacaoId), o = getOrgao(l.orgaoId), a = ataDaProposta(p.id);
        return { "Nº": p.num || "", "Data licitação": fmtD(l.data), "Pregão/Nº": l.numero || "", Tipo: l.tipo || "", UASG: o.uasg || "", Órgão: o.nome || "", Itens: (p.itens || []).length, Total: propTotal(p), Empenhado: propEmpenhado(p.id), "Margem %": propMargem(p)?.toFixed(1) || "", "Margem atual %": margemAtual(p)?.pct.toFixed(1) || "", "Venc. ATA": a?.vencimento ? fmtD(a.vencimento) : "", Status: statusExibido(p) }; }), "Propostas", "propostas"),
    });

    kpis();
    unsub = store.on("*", () => { kpis(); tabela.refresh(); });
  },

  destroy() { unsub?.(); stFiltro = ""; },
};

// ---------- custo defasado (proposta aberta há dias, custo do produto mudou) ----------
const STATUS_ATUALIZAVEL = ["Em Andamento", "Ag. Solic. Docs", "Enviei Docs"];
const DIAS_AVISO = 5;
const difCusto = (a, b) => Math.abs((+a || 0) - (+b || 0)) > 0.005;
export function itensDefasados(p) { return (p?.itens || []).filter((it) => { const pr = it.produtoId ? store.find("produtos", it.produtoId) : null; return pr && pr.custo > 0 && difCusto(it.custo, pr.custo); }); }
export const propostaDefasada = (p) => STATUS_ATUALIZAVEL.includes(p?.status || "Em Andamento") && itensDefasados(p).length > 0;
// Margem recalculada com o custo atual do cadastro (só nos status em que a proposta ainda pode mudar)
export function margemAtual(p) {
  if (!STATUS_ATUALIZAVEL.includes(p?.status || "Em Andamento")) return null;
  const cfg = getCfg(); const uf = getOrgao(getLicit(p.licitacaoId).orgaoId)?.estado || "";
  let venda = 0, custoProp = 0, custoAtual = 0, itensAbaixo = 0;
  // o lance mínimo da Effecti fica alguns centavos abaixo do piso de propósito (folga de desempate) — isso não é "abaixo do piso"
  const tol = ((+cfg.folgaDesempate || 3) + 0.5) / 100;
  (p.itens || []).forEach((it) => { const q = +it.qtd || 0, v = +it.preco || 0, c = +it.custo || 0; const pr = it.produtoId ? store.find("produtos", it.produtoId) : null; const ca = pr && pr.custo > 0 ? +pr.custo : c;
    venda += q * v; custoProp += q * c; custoAtual += q * ca; if (ca > 0 && v > 0 && v < piso(ca, cfg, uf) - tol) itensAbaixo++; });
  if (custoAtual <= 0) return null;
  const pct = (venda / custoAtual - 1) * 100; const varCusto = custoProp > 0 && difCusto(custoProp, custoAtual) ? (custoAtual - custoProp) / custoProp * 100 : null;
  const lucroLiq = venda > 0 ? (venda - custoAtual - venda * ((+cfg.simples || 0) + (+cfg.fretePct || 0) + encargoPct(uf, cfg)) / 100) / venda * 100 : 0;
  return { pct, varCusto, itensAbaixo, abaixoPiso: itensAbaixo > 0, abaixoLucroMin: lucroLiq < (+cfg.lucroMin || 7) };
}
const diasDesde = (iso) => iso ? Math.floor((new Date(hojeIso() + "T00:00:00") - new Date(dataLocal(iso) + "T00:00:00")) / 864e5) : null;

// ---------- formulário ----------
let seq = 0;
function itemHtml(d = {}) {
  const k = ++seq;
  return `<div class="item" data-k="${k}">
    <div class="item-top">
      <span class="item-warn tag tag-amber" ${d.produtoId ? "hidden" : ""}>${icon("alert", "ic-inline")} Sem produto do catálogo</span>
      <span class="item-tools">
        <button type="button" class="btn btn-ghost btn-sm" data-ins title="Inserir item acima">${icon("plus")} acima</button>
        <button type="button" class="icon-btn sm" data-dup title="Duplicar">${icon("doc")}</button>
        <button type="button" class="icon-btn sm" data-up title="Mover para cima">${icon("up")}</button>
        <button type="button" class="icon-btn sm" data-down title="Mover para baixo">${icon("down")}</button>
        <button type="button" class="icon-btn sm danger" data-rm title="Remover">${icon("x")}</button>
      </span>
    </div>
    <div class="form-row cols-4" style="grid-template-columns:70px 1fr 1fr 1fr">
      ${campo("Nº", `<input type="number" name="num" value="${esc(d.num ?? "")}" min="1" placeholder="item do edital">`)}
      <div class="field" style="grid-column:span 3"><span>Produto do catálogo</span><div class="prod-ssel"></div></div>
    </div>
    <div class="form-row cols-3">
      <label class="field"><span>Descrição${d.descricaoEdital ? ` <button type="button" class="btn btn-ghost btn-sm" data-desc-edital style="padding:0 6px;font-size:11px;height:18px;line-height:18px;margin-left:6px;vertical-align:middle" title="Substituir pela descrição do item no edital/TR">usar a do edital/TR</button>` : ""}</span><textarea name="nome" rows="2" required style="resize:vertical;min-height:38px">${esc(d.nome || "")}</textarea></label>
      ${campo("Código", `<input type="text" name="codigo" value="${esc(d.codigo || "")}">`)}
      ${campo("Marca", `<input type="text" name="marca" value="${esc(d.marca || "")}">`)}
    </div>
    <div class="form-row" style="grid-template-columns:repeat(5,1fr)">
      ${campo("Qtd", `<input type="number" name="qtd" value="${esc(d.qtd ?? 1)}" min="0.01" step="0.01">`)}
      ${campo("Custo", `<input type="number" name="custo" value="${esc(d.custo ?? 0)}" step="0.01" min="0"><div class="custo-nota muted" style="font-size:11px;line-height:1.35;margin-top:3px" hidden></div>`)}
      ${campo("Preço de venda", `<input type="number" name="preco" value="${esc(d.preco ?? 0)}" step="0.01" min="0">`)}
      ${campo("Margem", `<input type="text" class="ro-margem" readonly><div class="prog"><div class="prog-fill mg-bar"></div></div><div class="muted lucro-nota" style="font-size:11.5px;margin-top:4px;min-height:14px"></div>`)}
      ${campo("Total", `<input type="text" class="ro-total" readonly>`)}
    </div>
    <input type="hidden" name="produtoId" value="${esc(d.produtoId || "")}">
    <input type="hidden" name="extra" value="${esc(JSON.stringify({ descricaoEdital: d.descricaoEdital || "", unidadeEdital: d.unidadeEdital || "", precoReferencia: d.precoReferencia ?? null, produtoNome: d.produtoNome || "", precoInicial: d.precoInicial ?? null, custoData: d.custoData || "", historicoCusto: d.historicoCusto || [], numPortal: d.numPortal || "", convocado: d.convocado || false, convocadoEm: d.convocadoEm || "", precoVencedorDisputa: d.precoVencedorDisputa ?? null, vencedorDisputa: d.vencedorDisputa || "", ultimoLance: d.ultimoLance ?? null }))}">
  </div>`;
}

function abrirForm(p = null) {
  let orgSel, licSel;
  const prodOpts = () => store.get("produtos").map((x) => ({ id: x.id, label: `${x.codigo} — ${x.nome}`, sub: `${x.marca || ""} · ${getCat(x.catId).nome || ""} · custo ${fmt(x.custo)}` }));
  const lOld = p ? getLicit(p.licitacaoId) : null;

  const { form } = formModal({
    titulo: p ? `Editar proposta #${p.num || ""}` : "Nova proposta", largura: "xl",
    extra: p ? `<button type="button" class="btn btn-ghost" data-pdf>${icon("print")} PDF</button><button type="button" class="btn btn-ghost" data-decl title="Declarações exigidas no edital (da análise que originou esta proposta)">${icon("doc")} Declarações</button>` : "",
    corpo:
      (lOld?.orgaoId ? faixaOrgao(getOrgao(lOld.orgaoId), { semBotao: true }) : "")
      + linha(`<div class="field"><span>Órgão</span><div id="org-ssel"></div></div>`, `<div class="field"><span>Pregão / licitação</span><div id="lic-ssel"></div></div>`, campo("Status", select("status", STATUS, p?.status || "Em Andamento")))
      + `<div id="lic-info" class="info-box" hidden></div>
         <div id="aviso-custos" class="info-box" style="border-color:var(--amber);grid-template-columns:1fr auto;align-items:center" hidden></div>
         <div class="form-section"><span>Itens</span><span style="display:flex;gap:6px"><button type="button" class="btn btn-ghost btn-sm" data-ordenar title="Reordenar os itens pelo número">${icon("sort")} Ordenar por nº</button><button type="button" class="btn btn-ghost btn-sm" data-add>${icon("plus")} Item</button></span></div>
         <div id="itens"></div>
         <div class="totais"><div><span class="muted">Custo total</span><strong id="t-custo">R$ 0,00</strong></div><div><span class="muted">Margem geral</span><strong id="t-margem">—</strong></div><div><span class="muted">Frete estimado</span><strong id="t-frete" title="Maior valor entre o frete % e o frete mínimo dos Parâmetros">—</strong></div><div><span class="muted">Lucro líquido est.</span><strong id="t-lucro" title="Total − custo − Simples − frete (percentuais dos Parâmetros)">—</strong></div><div class="total-geral"><span class="muted">Total</span><strong id="t-total">R$ 0,00</strong></div></div>`
      + blocoEmissoes(p),
    onAberto(form, m) {
      orgSel = ssel(form.querySelector("#org-ssel"), { placeholder: "Nome, UASG, CNPJ ou e-mail do órgão…", itens: opcoesOrgaos(), value: lOld?.orgaoId || "",
        onSelect: (id) => { licSel.setItens(opcoesLicitacoes(id)); licSel.setValue(""); id ? licSel.enable("Selecione o pregão…") : licSel.disable("Selecione um órgão primeiro…"); infoLic(""); } });
      licSel = ssel(form.querySelector("#lic-ssel"), { placeholder: "Selecione um órgão primeiro…", itens: lOld ? opcoesLicitacoes(lOld.orgaoId) : [], value: p?.licitacaoId || "", disabled: !lOld, onSelect: infoLic });
      if (lOld) infoLic(p.licitacaoId);

      const ufForm = () => getOrgao(orgSel?.value || getLicit(licSel?.value || "").orgaoId || lOld?.orgaoId)?.estado || "";
      const cont = form.querySelector("#itens");
      const addItem = (d, before) => { const tmp = document.createElement("div"); tmp.innerHTML = itemHtml(d); const node = tmp.firstElementChild; before ? cont.insertBefore(node, before) : cont.appendChild(node); ligarItem(node, d); calcTotais(); };
      function infoLic(id) { const l = getLicit(id), box = form.querySelector("#lic-info"); if (!l.id) { box.hidden = true; return; } const o = getOrgao(l.orgaoId);
        box.hidden = false; box.innerHTML = `<div><div class="k">Órgão</div>${esc(toTitleCase(o.nome || "—"))}</div><div><div class="k">UASG</div>${esc(o.uasg || "—")}</div><div><div class="k">Portal</div>${esc(getPortal(l.portalId).sigla || "—")}</div><div><div class="k">Data do pregão</div>${fmtD(l.data)}</div>${encargoUF(o.estado) ? `<div><div class="k">Encargo estadual</div><span class="tag tag-amber" title="${esc(encargoUF(o.estado).obs || "")}">${esc(o.estado)} ${encargoUF(o.estado).pct}% sobre a nota — já no piso e no lucro</span></div>` : ""}`; form.querySelectorAll("#itens .item").forEach((n) => calcItem(n)); }
      function ligarItem(node, d) {
        const ps = ssel(node.querySelector(".prod-ssel"), { placeholder: "Código ou nome do produto…", itens: prodOpts(), value: d.produtoId || "", onSelect: (id) => {
          const prod = store.find("produtos", id); node.querySelector("[name=produtoId]").value = id || ""; node.querySelector(".item-warn").hidden = !!id;
          if (prod) { if (!d.descricaoEdital) node.querySelector("[name=nome]").value = prod.nome; node.querySelector("[name=codigo]").value = prod.codigo; node.querySelector("[name=marca]").value = prod.marca || "";
            node.querySelector("[name=custo]").value = prod.custo || 0; node.querySelector("[name=preco]").value = (d.precoReferencia > 0 ? d.precoReferencia : Math.max((prod.custo || 0) * 1.3, piso(prod.custo || 0, getCfg(), ufForm()))).toFixed(2); calcItem(node); } } });
        node.querySelector(".custo-nota").addEventListener("click", (e) => { const b = e.target.closest("[data-usar-custo]"); if (!b) return; usarCustoAtual(node); });
        node.querySelectorAll("[name=qtd],[name=custo],[name=preco]").forEach((i) => i.addEventListener("input", () => calcItem(node)));
        node.querySelector("[data-rm]").addEventListener("click", () => { node.remove(); calcTotais(); });
        node.querySelector("[data-dup]").addEventListener("click", () => addItem({ ...lerItem(node), num: "" }, node.nextElementSibling));
        node.querySelector("[data-up]").addEventListener("click", () => { const prev = node.previousElementSibling; if (prev) { cont.insertBefore(node, prev); node.scrollIntoView({ block: "nearest", behavior: "smooth" }); } });
        node.querySelector("[data-down]").addEventListener("click", () => { const next = node.nextElementSibling; if (next) { cont.insertBefore(next, node); node.scrollIntoView({ block: "nearest", behavior: "smooth" }); } });
        node.querySelector("[data-ins]").addEventListener("click", () => addItem({}, node));
        node.querySelector("[data-desc-edital]")?.addEventListener("click", () => { node.querySelector("[name=nome]").value = d.descricaoEdital || ""; });
        calcItem(node);
      }
      const podeAtualizar = () => STATUS_ATUALIZAVEL.includes(form.querySelector("[name=status]").value);
      const custoAtualDe = (node) => { const id = node.querySelector("[name=produtoId]").value; const pr = id ? store.find("produtos", id) : null; return pr && pr.custo > 0 ? pr : null; };
      const pctTxt = (x) => x.toFixed(1).replace(".", ",") + "%";
      function usarCustoAtual(node) {
        const pr = custoAtualDe(node); if (!pr) return; const inp = node.querySelector("[name=custo]"); const antes = +inp.value || 0; if (!difCusto(antes, pr.custo)) return;
        const ex = node.querySelector("[name=extra]"); let extra = {}; try { extra = JSON.parse(ex.value || "{}"); } catch {}
        extra.historicoCusto = [...(extra.historicoCusto || []), { custo: antes, ate: new Date().toISOString(), por: "atualização manual" }]; extra.custoData = pr.custoData || hojeIso(); ex.value = JSON.stringify(extra);
        inp.value = pr.custo; calcItem(node);
      }
      function calcItem(node) {
        const q = +node.querySelector("[name=qtd]").value || 0, c = +node.querySelector("[name=custo]").value || 0, v = +node.querySelector("[name=preco]").value || 0;
        node.querySelector(".ro-total").value = fmt(q * v);
        const mg = node.querySelector(".ro-margem"), bar = node.querySelector(".mg-bar"), nota = node.querySelector(".custo-nota");
        const pr = custoAtualDe(node); const defasado = pr && c > 0 && difCusto(c, pr.custo); const cfg = getCfg();
        if (c > 0) {
          const pct = (v / c - 1) * 100; let txt = pctTxt(pct); let cor = pct >= 0 ? "var(--green)" : "var(--red)";
          if (defasado) { const real = (v / pr.custo - 1) * 100; txt += ` · real ${pctTxt(real)}`; cor = v < piso(pr.custo, cfg, ufForm()) ? "var(--red)" : real < (cfg.lucroMin || 7) ? "var(--amber-txt)" : cor; }
          mg.value = txt; mg.style.color = cor; bar.style.width = Math.min(Math.abs(pct), 100) + "%"; bar.style.background = cor;
          const ln = node.querySelector(".lucro-nota"); if (ln) { const uf = ufForm(), enc = encargoUF(uf); const liq = lucroLiquido(q * v, q * c, uf, cfg); ln.textContent = `líquido ≈ ${fmt(liq)}${defasado ? ` · real ${fmt(lucroLiquido(q * v, q * pr.custo, uf, cfg))}` : ""}`; ln.title = `Total ${fmt(q * v)} − custo ${fmt(q * c)} − Simples ${cfg.simples}% − frete ${cfg.fretePct}%${enc ? ` − encargo ${enc.uf} ${enc.pct}%` : ""} sobre a venda`; ln.style.color = liq < 0 ? "var(--red)" : ""; }
        } else { mg.value = "—"; mg.style.color = ""; bar.style.width = "0"; const ln = node.querySelector(".lucro-nota"); if (ln) ln.textContent = ""; }
        if (defasado) { const varp = (pr.custo - c) / c * 100; nota.hidden = false; nota.style.color = v < piso(pr.custo, cfg, ufForm()) ? "var(--red)" : "var(--amber-txt)";
          nota.innerHTML = `custo da proposta ${fmt(c)}${p?.criadoEm ? ` (${fmtD(dataLocal(p.criadoEm))})` : ""} · atual <strong>${fmt(pr.custo)}</strong>${pr.custoData ? ` (${fmtD(pr.custoData)}` : " ("}${varp > 0 ? ", +" : ", "}${pctTxt(varp)}) · piso hoje ${fmt(piso(pr.custo, cfg, ufForm()))}${podeAtualizar() ? ` <button type="button" class="btn btn-ghost btn-sm" data-usar-custo style="padding:0 8px;height:20px;font-size:11px;margin-left:4px">Usar custo atual</button>` : ""}`; }
        else { nota.hidden = true; nota.innerHTML = ""; }
        calcTotais();
      }
      function calcTotais() {
        let venda = 0, custo = 0, custoReal = 0, defasados = 0, semCusto = 0;
        cont.querySelectorAll(".item").forEach((n) => { const q = +n.querySelector("[name=qtd]").value || 0, c = +n.querySelector("[name=custo]").value || 0; venda += q * (+n.querySelector("[name=preco]").value || 0); custo += q * c; const pr = custoAtualDe(n); const cr = pr ? pr.custo : c; custoReal += q * cr; if (pr && c > 0 && difCusto(c, pr.custo)) defasados++; if (!(c > 0)) semCusto++; });
        form.querySelector("#t-total").textContent = fmt(venda); form.querySelector("#t-custo").innerHTML = fmt(custo) + (difCusto(custo, custoReal) ? ` <span class="muted" style="font-weight:400;font-size:12px">· real ${fmt(custoReal)}</span>` : "");
        const tf = form.querySelector("#t-frete"); if (tf) { if (venda > 0) { const fe = freteEstimado(venda, getCfg()); tf.textContent = fmt(fe.valor); tf.style.color = fe.minimo ? "var(--amber-txt)" : ""; tf.title = fe.minimo ? "Pedido pequeno: prevalece o frete mínimo dos Parâmetros" : "Frete % sobre o total (Parâmetros)"; } else { tf.textContent = "—"; tf.style.color = ""; } }
        const tl = form.querySelector("#t-lucro"); if (tl) { if (custo > 0) { const cfg = getCfg(), uf = ufForm(); const liq = lucroLiquidoPedido(venda, custo, uf, cfg); tl.innerHTML = fmt(liq) + (difCusto(custo, custoReal) && custoReal > 0 ? ` <span class="muted" style="font-weight:400;font-size:12px">· real ${fmt(lucroLiquidoPedido(venda, custoReal, uf, cfg))}</span>` : "") + (notaEncargo(uf) ? ` <span class="muted" style="font-weight:400;font-size:11px">· ${esc(notaEncargo(uf))}</span>` : ""); tl.style.color = liq >= 0 ? "var(--green)" : "var(--red)"; } else { tl.textContent = "—"; tl.style.color = ""; } }
        const m = form.querySelector("#t-margem"); if (custo > 0) { const pct = (venda / custo - 1) * 100; let t = pctTxt(pct); if (difCusto(custo, custoReal) && custoReal > 0) { const r = (venda / custoReal - 1) * 100; t += ` <span style="font-weight:400;font-size:12px">· real ${pctTxt(r)}</span>`; } m.innerHTML = t; m.style.color = (custoReal > 0 ? venda / custoReal - 1 : pct) >= 0 ? "var(--green)" : "var(--red)"; } else { m.textContent = "—"; m.style.color = ""; }
        // aviso no topo
        const av = form.querySelector("#aviso-custos"); const dias = p ? diasDesde(p.criadoEm) : null;
        if (p && (defasados > 0 || semCusto > 0 || (dias !== null && dias > DIAS_AVISO))) { av.hidden = false;
          const notas = [defasados ? `<strong>${defasados} item(ns) com custo diferente do cadastro atual</strong>` : "", semCusto ? `<strong style="color:var(--red)">${semCusto} item(ns) sem custo</strong> — margem e lucro não calculados` : ""].filter(Boolean);
          av.innerHTML = `<div><div class="k">Revise os custos antes de enviar</div>Proposta criada em ${p.criadoEm ? fmtD(dataLocal(p.criadoEm)) : "—"}${dias !== null ? ` (há ${dias} dia${dias === 1 ? "" : "s"})` : ""} · ${notas.length ? notas.join(" · ") : "custos conferem com o cadastro"}.</div>${defasados && podeAtualizar() ? `<button type="button" class="btn btn-primary btn-sm" data-atualizar-todos>Atualizar custos de todos os itens</button>` : ""}`; }
        else { av.hidden = true; av.innerHTML = ""; }
      }
      form.querySelector("#aviso-custos").addEventListener("click", async (e) => { if (!e.target.closest("[data-atualizar-todos]")) return;
        const nodes = [...cont.querySelectorAll(".item")].filter((n) => { const pr = custoAtualDe(n); const c = +n.querySelector("[name=custo]").value || 0; return pr && c > 0 && difCusto(c, pr.custo); });
        const abaixo = nodes.filter((n) => { const pr = custoAtualDe(n); return (+n.querySelector("[name=preco]").value || 0) < piso(pr.custo, getCfg(), ufForm()); }).length;
        if (!await confirmar(`Atualizar o custo de ${nodes.length} item(ns) para o valor atual do cadastro?${abaixo ? ` Atenção: ${abaixo} ficará(ão) com preço de venda abaixo do piso de hoje.` : ""} Os custos anteriores ficam no histórico do item; o preço de venda não muda.`, { ok: "Atualizar custos" })) return;
        nodes.forEach(usarCustoAtual); toast(`${nodes.length} custo(s) atualizado(s).`); });
      form.querySelector("[name=status]").addEventListener("change", () => cont.querySelectorAll(".item").forEach(calcItem));
      form.querySelector("[data-add]").addEventListener("click", () => addItem({}));
      form.querySelector("[data-ordenar]").addEventListener("click", () => { const nodes = [...cont.querySelectorAll(".item")]; const numDe = (n) => { const v = String(n.querySelector("[name=num]")?.value || "").trim(); const m = v.match(/\d+(?:[.,]\d+)?/); return m ? parseFloat(m[0].replace(",", ".")) : Infinity; };
        nodes.sort((a, b) => numDe(a) - numDe(b) || 0).forEach((n) => cont.appendChild(n)); toast("Itens ordenados pelo número."); });
      // Itens sem vínculo com o catálogo, mas com código: religa pelo código (puxa custo e marca que estiverem vazios)
      const { itens: itensIni, religados } = religarPorCodigo(p?.itens?.length ? p.itens : [{}]);
      itensIni.forEach((d) => addItem(d));
      if (religados.length) toast(`${religados.length} item(ns) religado(s) ao catálogo pelo código (${religados.slice(0, 3).join("; ")}${religados.length > 3 ? "…" : ""}). Salve a proposta para manter o vínculo.`, "ok", 9000);
      m.querySelector("[data-pdf]")?.addEventListener("click", () => opcoesPdf(p));
      m.querySelector("[data-decl]")?.addEventListener("click", async () => {
        const a = analiseDaProposta(p);
        if (!a) return toast("Esta proposta não veio de uma análise de edital — as declarações são geradas a partir da análise (Analisar edital → aba Declarações).", "aviso", 8000);
        const docs = (a.declaracoes || []).filter((d) => d.forma !== "sistema");
        if (docs.length) { const doc = await gerarPdfDeclaracoes(docs, { data: new Date((a.declaracoesData || hojeIso()) + "T12:00:00") }); doc.save(`declaracoes_${String(getLicit(p.licitacaoId).numero || "proposta").replace(/[^\w]+/g, "_")}.pdf`); toast(`PDF com ${docs.length} declaração(ões) gerado. Para revisar ou refazer, abra a aba Declarações da análise.`, "ok", 7000); return; }
        closeModal(); abrirAnaliseDaProposta(p, "decl"); toast(a.declaracoes ? "Todas as declarações deste edital são marcadas no portal — veja a aba Declarações." : "As declarações ainda não foram localizadas: clique em \"Localizar e preencher com IA\".", "info", 8000);
      });
    },
    async onSalvar(form) {
      if (!licSel.value) throw new Error("Selecione a licitação.");
      const itens = [...form.querySelectorAll(".item")].map(lerItem);
      if (!itens.length) throw new Error("Adicione pelo menos um item.");
      if (itens.some((i) => !i.nome)) throw new Error("Todo item precisa de descrição.");
      const num = p?.num || Math.max(0, ...store.get("propostas").map((x) => +x.num || 0)) + 1;
      await store.setItem("propostas", { ...(p || {}), id: p?.id || newId(), num, licitacaoId: licSel.value, status: form.status.value, itens, criadoEm: p?.criadoEm || new Date().toISOString() });
      closeModal(); toast(p ? "Proposta atualizada." : `Proposta #${num} criada.`);
    },
  });
}

function lerItem(n) {
  const g = (name) => n.querySelector(`[name=${name}]`).value;
  const qtd = +g("qtd") || 0, preco = +g("preco") || 0;
  let extra = {}; try { extra = JSON.parse(g("extra") || "{}"); } catch { extra = {}; }
  const limpo = Object.fromEntries(Object.entries(extra).filter(([, v]) => v !== "" && v !== null && v !== undefined && v !== false && !(Array.isArray(v) && !v.length)));
  return { ...limpo, num: parseInt(g("num")) || "", produtoId: g("produtoId") || "", nome: g("nome").trim(), codigo: g("codigo").trim(), marca: g("marca").trim(), qtd, custo: +g("custo") || 0, preco, total: qtd * preco };
}

// ---------- PDF: opções ----------
// Religa ao catálogo, pelo código, os itens sem produtoId (puxa custo e marca que estiverem vazios). Devolve { itens, religados }.
function religarPorCodigo(itens) {
  const normCod = (c) => String(c || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const porCodigo = new Map(); store.get("produtos").forEach((pr) => { const k = normCod(pr.codigo); if (k && !porCodigo.has(k)) porCodigo.set(k, pr); });
  const religados = [];
  const out = (itens || []).map((d) => {
    if (d.produtoId || !d.codigo) return d; const pr = porCodigo.get(normCod(d.codigo)); if (!pr) return d;
    religados.push(`${d.num ? `item ${d.num} · ` : ""}${pr.codigo}`);
    return { ...d, produtoId: pr.id, custo: +d.custo > 0 ? d.custo : (pr.custo || 0), marca: d.marca || pr.marca || "" };
  });
  return { itens: out, religados };
}

// Histórico de emissões (V1, V2…) da proposta — somente leitura
function blocoEmissoes(p) {
  const em = emissoesDe(p); if (!em.length) return "";
  const fmtDt = (iso) => new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
  return `<div class="form-section"><span>Emissões</span><span class="muted" style="font-weight:400;text-transform:none;letter-spacing:0;font-size:12px">cada PDF gerado com conteúdo diferente vira uma versão</span></div>
    <div class="hist-lista" style="grid-column:1/-1">${em.slice().reverse().map((e, k, arr) => { const prev = arr[k + 1]; const dif = prev ? e.total - prev.total : null;
      return `<div class="hist-item"><div class="hist-meta"><strong>v${e.v}</strong> · ${fmtDt(e.data)} · ${esc(String(e.por || "").split("@")[0] || "—")} · ${fmt(e.total)}${dif != null && Math.abs(dif) >= 0.005 ? ` <span style="color:${dif < 0 ? "var(--red)" : "var(--green)"}">(${dif > 0 ? "+" : "−"}${fmt(Math.abs(dif))})</span>` : ""}</div>${e.motivo ? `<div class="hist-txt">${esc(e.motivo)}</div>` : ""}${e.mudancas?.length ? `<div class="muted" style="font-size:12px">${esc(e.mudancas.slice(0, 8).join("; "))}${e.mudancas.length > 8 ? "…" : ""}</div>` : ""}</div>`; }).join("")}</div>`;
}

function opcoesPdf(p) {
  if (!p) return;
  const prods = store.get("produtos");
  // Garante o vínculo com o catálogo antes do PDF (marca e ficha técnica vêm dele) e grava, para não repetir
  const rl = religarPorCodigo(p.itens || []);
  if (rl.religados.length) { p = { ...p, itens: rl.itens }; store.setItem("propostas", p).catch(console.error); toast(`${rl.religados.length} item(ns) religado(s) ao catálogo pelo código (${rl.religados.slice(0, 3).join("; ")}${rl.religados.length > 3 ? "…" : ""}).`, "ok", 7000); }
  const temFicha = (it) => !!prods.find((x) => x.id === it.produtoId)?.prodFichaData;
  const algumaFicha = (p.itens || []).some(temFicha);
  const lista = (p.itens || []).map((it, i) => { const prod = prods.find((x) => x.id === it.produtoId); const tem = !!prod?.prodFichaData;
    return h`<div class="list-item"><div class="list-main"><div class="list-title">Item ${it.num || i + 1} — ${(it.nome || "").slice(0, 50)}</div>${!prod ? raw(`<div class="muted" style="font-size:11.5px">Sem produto do catálogo — abra a proposta e selecione o produto do item para anexar a ficha</div>`) : ""}</div>${raw(tag(tem ? "Ficha disponível" : prod ? "Produto sem ficha" : "Sem produto", tem ? "tag-green" : prod ? "tag-gray" : "tag-amber"))}</div>`; }).join("");
  const px = proximaVersao(p); const muds = px.nova && px.anterior ? mudancasDesde(p, px.anterior.assinatura) : [];
  const infoVersao = px.nova
    ? `<div class="info-box" style="margin:0"><strong>Será emitida a versão ${px.v}</strong>${px.anterior ? ` — substitui a v${px.anterior.v} de ${new Date(px.anterior.data).toLocaleDateString("pt-BR")}` : " (primeira emissão)"}.${muds.length ? `<div class="muted" style="font-size:12px;margin-top:4px">Mudanças: ${esc(muds.slice(0, 6).join("; "))}${muds.length > 6 ? "…" : ""}</div>` : ""}</div>
       <div class="field"><span>Motivo desta versão <span class="muted" style="font-weight:400;text-transform:none;letter-spacing:0">(opcional · uso interno, não sai no PDF)</span></span><input type="text" name="motivo" value="${esc(p._motivoProximaVersao || "")}" placeholder="ex.: preço do item 41 ajustado após negociação"></div>`
    : `<div class="info-box" style="margin:0">Reemissão da <strong>versão ${px.v}</strong> (nada mudou desde ${new Date(px.ult.data).toLocaleDateString("pt-BR")}).</div>`;
  const m = openModal({ titulo: "Gerar PDF da proposta", largura: "sm",
    corpo: `<div class="form">
      ${infoVersao}
      <div><div class="help" style="margin-bottom:6px">Colunas da tabela</div>
        <label class="switch"><input type="checkbox" name="custo"> Incluir custo</label><br>
        <label class="switch"><input type="checkbox" name="marca" checked> Incluir marca</label><br>
        <label class="switch"><input type="checkbox" name="codigo" checked> Incluir código</label></div>
      <div><label class="switch"><input type="checkbox" name="ficha" ${algumaFicha ? "checked" : ""}> Anexar fichas técnicas (catálogo) dos produtos</label>
        <div class="list" id="fichas" ${algumaFicha ? "" : "hidden"} style="margin-top:8px;max-height:200px;overflow:auto">${lista}</div></div></div>`,
    rodape: `<button class="btn btn-ghost" data-close>Cancelar</button><button class="btn btn-primary" data-gerar>${icon("print")} Gerar PDF</button>` });
  m.querySelector("[name=ficha]").addEventListener("change", (e) => { m.querySelector("#fichas").hidden = !e.target.checked; });
  m.querySelector("[data-gerar]").addEventListener("click", async () => {
    const o = { comCusto: m.querySelector("[name=custo]").checked, comMarca: m.querySelector("[name=marca]").checked, comCodigo: m.querySelector("[name=codigo]").checked, comFicha: m.querySelector("[name=ficha]").checked };
    const motivo = m.querySelector("[name=motivo]")?.value || "";
    closeModal(); toast("Gerando PDF…", "info");
    try { const em = await registrarEmissao(p, motivo); await gerarPdfProposta(em.p, { ...o, versao: em.versao, versaoAnterior: em.anterior }); } catch (e) { console.error(e); toast("Não foi possível gerar o PDF.", "erro"); }
  });
}


// ---------- Etapa E: resultado da disputa → proposta readequada ----------
function lancarResultado(p) {
  if (!p) return; iniciarPreco(); const l = getLicit(p.licitacaoId), o = getOrgao(l.orgaoId); const itens = p.itens || []; const importado = {};
  formModal({
    titulo: `Resultado da disputa — ${l.numero || "?"} · ${toTitleCase(o.nome || "")}`, largura: "xl", salvarTexto: "Aplicar resultado",
    corpo: `
      <div style="display:flex;gap:10px;align-items:flex-start;justify-content:space-between;flex-wrap:wrap;margin:0 0 10px"><p class="muted" style="font-size:13px;margin:0;flex:1;min-width:280px">Informe o <strong>preço arrematado</strong> dos itens que vocês venceram e marque os perdidos (nos perdidos, deixe no mesmo campo o <strong>nosso último lance</strong>: é ele que vale numa convocação do remanescente) — ou importe a <strong>exportação de resultados da Effecti</strong>, que preenche tudo e guarda vencedor, preço e nossa posição por item. A proposta vira a <strong>readequada</strong> (só os itens vencidos), o status muda e a margem obtida fica registrada.</p>
        <div><button type="button" class="btn btn-ghost" id="btn-imp-res">${icon("upload")} Importar resultado da Effecti</button><input type="file" id="imp-res-file" accept=".xlsx,.xls" hidden></div></div>
      <div id="imp-res-aviso" class="info-box" hidden style="margin-bottom:10px"></div>
      <div class="table-wrap"><table><thead><tr><th>Item</th><th>Produto</th><th class="num">Qtd</th><th class="num">Custo</th><th class="num">Piso</th><th class="num">Preço inicial</th><th style="width:130px">Arrematado /<br><span class="muted" style="font-weight:400;font-size:11px">nosso último lance</span></th><th class="num">Margem</th><th>Perdido</th><th class="col-conc" hidden>Concorrência</th></tr></thead><tbody>
        ${itens.map((it, i) => `<tr data-i="${i}"><td><strong>${esc(it.num ?? i + 1)}</strong></td><td>${esc(it.nome)}<div class="muted" style="font-size:11px">${esc(it.codigo || "")}</div></td><td class="num">${fmtNum(it.qtd)}</td><td class="num">${fmt(it.custo)}</td><td class="num">${fmt(piso(it.custo, getCfg(), o.estado))}</td><td class="num">${fmt(it.preco)}</td><td><input type="number" class="input input-sm" name="final_${i}" value="${it.preco ?? ""}" step="0.01" min="0" style="width:120px"></td><td class="num mg" style="font-weight:600"></td><td style="text-align:center"><input type="checkbox" name="perdido_${i}"></td><td class="col-conc conc" hidden style="font-size:12px;max-width:260px"></td></tr>`).join("")}
      </tbody></table></div>
      <div class="totais" style="margin-top:10px"><div class="total-geral"><span class="muted">Total readequado (itens vencidos)</span><strong id="t-final">—</strong></div></div>
      ${linha(campo(`Data da disputa${l.data ? ` (sessão: ${fmtD(l.data)})` : ""}`, `<input type="date" name="dataDisputa" value="${l.data && l.data <= hojeIso() ? l.data : hojeIso()}">`), campo("Observação", `<input type="text" name="obsDisputa" placeholder="ex.: perdemos o item 3 por R$ 0,02">`))}`,
    onAberto(form) {
      const calc = () => { let tot = 0; form.querySelectorAll("tr[data-i]").forEach((tr) => { const i = +tr.dataset.i, it = itens[i]; const perdido = form.elements[`perdido_${i}`].checked; const v = +form.elements[`final_${i}`].value || 0; const mg = tr.querySelector(".mg"); tr.style.opacity = perdido ? ".45" : "1";
        if (perdido || !v) { mg.textContent = perdido ? (v && Math.abs(v - (+it.preco || 0)) > 0.005 ? `perdido · último lance ${fmt(v)}` : "perdido") : "—"; mg.style.color = "var(--muted)"; mg.title = perdido ? "Nos perdidos, o valor do campo é guardado como nosso último lance (usado na convocação do remanescente)" : ""; return; }
        const pct = it.custo > 0 ? (v / it.custo - 1) * 100 : 0; const abaixo = v < piso(it.custo, getCfg(), o.estado); mg.textContent = `${pct.toFixed(1)}%${abaixo ? " ⚠" : ""}`; mg.style.color = abaixo ? "var(--red)" : "var(--green)"; mg.title = abaixo ? "Abaixo do piso" : ""; tot += v * (it.qtd || 0); });
        form.querySelector("#t-final").textContent = fmt(tot); };
      form.addEventListener("input", calc); form.addEventListener("change", calc); calc();
      // importação da exportação de resultados da Effecti
      const fileInp = form.querySelector("#imp-res-file"); form.querySelector("#btn-imp-res").addEventListener("click", () => fileInp.click());
      fileInp.addEventListener("change", async () => { const f = fileInp.files[0]; fileInp.value = ""; if (!f) return;
        let res; try { res = await lerResultadosEffecti(f); } catch (e) { return toast(e.message, "erro", 8000); }
        const numItem = (x) => String(x ?? "").trim().replace(/^0+(?=\d)/, "");
        let casados = 0; const semNos = [], naoAchados = [], porValor = [];
        // 1ª passada: pelo número do item; 2ª: pelo valor do nosso lance (a numeração do portal às vezes difere da proposta)
        const usados = new Set(); const porNum = itens.map((it, i) => { const n = numItem(it.num ?? i + 1), np = it.numPortal ? numItem(it.numPortal) : ""; const r = (np && (res.find((x) => x.item === np) || res.find((x) => numItem(x.itemOriginal) === np))) || res.find((x) => x.item === n) || res.find((x) => numItem(x.itemOriginal) === n); if (r) usados.add(r); return r || null; });
        const nossoLance = (r) => r.lances.find((l) => /rlux/i.test(l.empresa))?.valor;
        const igual = (a, b) => a > 0 && b > 0 && Math.abs(a - b) <= 0.011;
        itens.forEach((it, i) => { if (porNum[i]) return; const ps = piso(it.custo, getCfg(), o.estado); const cand = res.filter((r) => !usados.has(r) && (igual(nossoLance(r), ps) || igual(nossoLance(r), lanceDesempate(ps)) || igual(nossoLance(r), +it.preco)) && (!r.qtd || !it.qtd || +r.qtd === +it.qtd));
          if (cand.length === 1) { porNum[i] = cand[0]; usados.add(cand[0]); porValor.push(`${numItem(it.num ?? i + 1)}→${cand[0].item}`); } });
        const preencherLinha = (it, i, r) => {
          const tr = form.querySelector(`tr[data-i="${i}"]`); const cel = tr.querySelector(".conc"); const n = numItem(it.num ?? i + 1);
          if (!r) { importado[i] = null; const livres = res.filter((x) => !usados.has(x));
            cel.innerHTML = `<span class="muted">não consta no arquivo</span>${livres.length ? `<div style="margin-top:4px"><select class="input input-sm" data-manual="${i}" style="font-size:11.5px;height:26px;max-width:230px"><option value="">é outro item do portal?</option>${livres.map((x) => `<option value="${esc(x.item)}">item ${esc(x.item)} · ${(x.lances.find((l) => /rlux/i.test(l.empresa)) ? "nosso " + fmt(nossoLance(x)) : "sem lance nosso")} · 1º ${fmt(x.lances[0]?.valor)}${x.qtd ? ` · ${fmtNum(x.qtd)} un` : ""}</option>`).join("")}</select></div>` : ""}`; return; }
          const ri = resumoItem(r); importado[i] = { ...ri, qtd: r.qtd, lances: r.lances.length, itemPortal: r.item, tabela: r.lances.map((l) => ({ pos: l.pos, empresa: l.empresa, cnpj: l.cnpj || "", porte: l.porte || "", marca: [l.marca, l.modelo].filter(Boolean).join(" "), valor: l.valor })) };
          const nota = r.item !== n ? `<div class="muted" style="font-size:11px">item ${esc(r.item)} no portal</div>` : "";
          if (!ri.participamos) { semNos.push(n); form.elements[`perdido_${i}`].checked = true; cel.innerHTML = `<span class="muted">RLUX não aparece nos lances</span><div>1º ${esc(ri.vencedor)} · ${fmt(ri.precoVencedor)}</div>${nota}`; return; }
          casados++;
          if (ri.ganhamos) { form.elements[`perdido_${i}`].checked = false; form.elements[`final_${i}`].value = ri.nossoPreco; cel.innerHTML = `<strong style="color:var(--green)">1º lugar</strong>${ri.precoSegundo ? ` · 2º ${esc((r.lances.find((l) => l.pos === 2) || {}).empresa || "")} ${fmt(ri.precoSegundo)}` : ""}${nota}`; }
          else { form.elements[`perdido_${i}`].checked = true; form.elements[`final_${i}`].value = ri.nossoPreco; const cls = classificarPerda({ precoVencedor: ri.precoVencedor, nossoPreco: ri.nossoPreco, custo: +it.custo || 0, piso: piso(it.custo, getCfg(), o.estado) }); importado[i].classe = cls;
            cel.innerHTML = `<div><strong>${ri.nossaPosicao}º</strong> · nosso ${fmt(ri.nossoPreco)} · 1º ${esc(ri.vencedor)} <strong>${fmt(ri.precoVencedor)}</strong> (${((ri.nossoPreco - ri.precoVencedor) / ri.precoVencedor * 100).toFixed(1)}%)${ri.marcaVencedor ? `<div class="muted" style="font-size:11px">marca do vencedor: ${esc(ri.marcaVencedor)}</div>` : ""}${nota}</div>${cls ? `<span class="tag ${CLASSE_ROTULO[cls][1]}" title="${esc(CLASSE_ROTULO[cls][2])}">${CLASSE_ROTULO[cls][0]}</span>` : ""}`; } };
        itens.forEach((it, i) => { if (!porNum[i]) naoAchados.push(numItem(it.num ?? i + 1)); preencherLinha(it, i, porNum[i]); });
        form.querySelectorAll(".col-conc").forEach((c) => { c.hidden = false; }); calc();
        const av = form.querySelector("#imp-res-aviso"); av.hidden = false;
        av.innerHTML = `<div><div class="k">Resultado importado: ${esc(f.name)}</div>${casados} item(ns) com lance da RLUX · ${res.length} item(ns) no arquivo${porValor.length ? ` · <strong>numeração diferente no portal</strong>, casados pelo valor do nosso lance: ${porValor.join(", ")}` : ""}${semNos.length ? ` · <strong>sem lance nosso: ${semNos.join(", ")}</strong> (marcados como perdidos)` : ""}${naoAchados.length ? ` · não constam no arquivo: ${naoAchados.join(", ")} (use o seletor na coluna Concorrência se for outro número no portal)` : ""}. Revise e clique em Aplicar resultado.</div>`;
        // casamento manual: escolher o item do portal
        form.querySelectorAll("[data-manual]").forEach((sel) => sel.addEventListener("change", () => { const i = +sel.dataset.manual; const r = res.find((x) => x.item === sel.value); if (!r) return; usados.add(r); porNum[i] = r; preencherLinha(itens[i], i, r); calc(); }));
        if (!form.elements.obsDisputa.value) form.elements.obsDisputa.value = `Resultado importado da Effecti (${f.name})`;
      });
    },
    async onSalvar(form) {
      const v = lerForm(form); const vencidos = [], perdidos = [], hist = [];
      itens.forEach((it, i) => { const perdido = !!v[`perdido_${i}`]; const fin = +v[`final_${i}`] || 0;
        const imp = importado[i]; const conc = imp ? { vencedor: imp.vencedor, cnpjVencedor: imp.cnpjVencedor, precoVencedor: imp.precoVencedor, marcaVencedor: imp.marcaVencedor || "", nossaMarca: imp.nossaMarca || "", nossaPosicao: imp.nossaPosicao, nossoPreco: imp.nossoPreco ?? (perdido ? fin || it.preco : fin), precoSegundo: imp.precoSegundo, melhorConcorrente: imp.melhorConcorrente, precoMelhorConcorrente: imp.precoMelhorConcorrente, nLances: imp.nLances, participamos: imp.participamos, itemPortal: imp.itemPortal || "", lances: imp.tabela || [], qtd: it.qtd, custo: +it.custo || 0, piso: +piso(it.custo, getCfg(), o.estado).toFixed(4), uf: o.estado || "" } : null;
        hist.push({ num: it.num ?? i + 1, codigo: it.codigo, precoInicial: it.preco, precoFinal: perdido ? null : fin, perdido, ...(perdido && fin > 0 ? { ultimoLance: fin } : {}), ...(conc ? { concorrencia: conc } : {}) });
        if (perdido) perdidos.push({ ...it, ultimoLance: fin > 0 ? fin : null }); else { if (fin <= 0) throw new Error(`Informe o preço arrematado do item ${it.num ?? i + 1} ou marque como perdido.`); vencidos.push({ ...it, precoInicial: it.preco, preco: fin, total: +(fin * (it.qtd || 0)).toFixed(2) }); } });
      const abaixo = vencidos.filter((it) => it.preco < piso(it.custo, getCfg(), o.estado));
      if (abaixo.length && !await confirmar(`${abaixo.length} item(ns) arrematado(s) abaixo do piso. Aplicar mesmo assim?`, { ok: "Aplicar" })) return;
      const status = vencidos.length ? "Vencida" : "Perdida";
      await store.setItem("propostas", { ...p, itens: vencidos.length ? vencidos : itens, status, resultadoDisputa: { data: v.dataDisputa || hojeIso(), obs: v.obsDisputa || "", itens: hist, perdidos: perdidos.map((it) => ({ num: it.num, codigo: it.codigo, nome: it.nome, marca: it.marca || "", descricaoEdital: !!it.descricaoEdital, numPortal: it.numPortal || "", qtd: it.qtd, preco: it.preco, ultimoLance: it.ultimoLance || null, custo: it.custo, produtoId: it.produtoId || "" })) }, readequadaEm: vencidos.length ? new Date().toISOString() : "" });
      closeModal(); toast(vencidos.length ? `Proposta readequada: ${vencidos.length} item(ns) vencido(s), ${perdidos.length} perdido(s). Status: Vencida.` : "Todos os itens perdidos. Status: Perdida.", "ok", 6000);
      if (vencidos.length && await confirmar("Gerar o PDF da proposta readequada agora?", { ok: "Gerar PDF" })) opcoesPdf(store.find("propostas", p.id));
    },
  });
}

// Desclassificação após a disputa: vencemos o lance, mas fomos desclassificados na habilitação/formalização (documento, amostra, prazo).
// O item sai da proposta e vai para os perdidos; o histórico da disputa guarda que vencemos o lance; nos painéis conta como "Desclassificado".
function desclassificarItens(p) {
  if (!p) return; const l = getLicit(p.licitacaoId), o = getOrgao(l.orgaoId); const itens = p.itens || []; const rd = p.resultadoDisputa || {};
  if (!itens.length) return toast("Esta proposta não tem itens vencidos.", "aviso");
  const regs = p.desclassificacoes || [];
  formModal({
    titulo: `Desclassificação após a disputa — ${l.numero || "?"} · ${toTitleCase(o.nome || "")}`, largura: "xl", salvarTexto: "Registrar desclassificação",
    corpo: `
      <p class="muted" style="font-size:13px;margin:0 0 10px">Marque os itens em que a RLUX <strong>venceu o lance mas foi desclassificada</strong> (habilitação, amostra, documento, prazo). Eles saem da proposta e vão para os perdidos; o resultado da disputa fica guardado e, nos painéis, contam como <em>Desclassificado</em> — separado das perdas por preço. A ação pode ser desfeita abaixo.</p>
      <div class="table-wrap"><table><thead><tr><th style="width:40px"></th><th>Item</th><th class="num">Qtd</th><th class="num">Preço</th><th class="num">Total</th><th>Origem</th></tr></thead><tbody>
        ${itens.map((it, i) => `<tr><td style="text-align:center"><input type="checkbox" name="d_${i}"></td><td><strong>${esc(it.num ?? "")}</strong> ${esc(it.nome || "")}<div class="muted" style="font-size:11px">${esc(it.codigo || "")}${it.marca ? ` · ${esc(it.marca)}` : ""}</div></td><td class="num">${fmtNum(it.qtd)}</td><td class="num">${fmt(it.preco)}</td><td class="num">${fmt((it.qtd || 0) * (it.preco || 0))}</td><td>${it.convocado ? '<span class="tag tag-teal">convocação</span>' : '<span class="tag tag-green">vencido na disputa</span>'}</td></tr>`).join("")}
      </tbody></table></div>
      ${linha(campo("Data", `<input type="date" name="dataDesc" value="${hojeIso()}">`), campo("Motivo", `<input type="text" name="motivoDesc" placeholder="ex.: atestado de capacidade técnica não aceito; amostra reprovada" required>`), campo("Quem assumiu o item (opcional)", `<input type="text" name="assumiu" placeholder="empresa chamada em nosso lugar">`))}
      ${regs.length ? `<div class="info-box" style="margin-top:10px"><div><div class="k">Desclassificações já registradas</div>${regs.map((r, i) => `<div style="display:flex;gap:8px;align-items:center;margin-top:4px;flex-wrap:wrap"><span style="flex:1;min-width:220px">${fmtD(r.data)} · itens ${esc((r.itens || []).map((x) => x.num).join(", "))}${r.motivo ? ` · ${esc(r.motivo)}` : ""}${r.por ? ` · por ${esc(r.por.split("@")[0])}` : ""}</span><button type="button" class="btn btn-ghost btn-sm" data-desfazer-desc="${i}" title="Devolve os itens à proposta e apaga o registro">Desfazer</button></div>`).join("")}</div></div>` : ""}`,
    onAberto(form) {
      form.querySelectorAll("[data-desfazer-desc]").forEach((b) => b.addEventListener("click", async () => { const i = +b.dataset.desfazerDesc; const r = regs[i]; if (!r) return;
        if (!await confirmar(`Desfazer a desclassificação de ${fmtD(r.data)} (itens ${(r.itens || []).map((x) => x.num).join(", ")})? Os itens voltam à proposta.`, { ok: "Desfazer", perigo: true })) return;
        const atual = store.find("propostas", p.id); const rd0 = atual.resultadoDisputa || {}; const nums = new Set((r.itens || []).map((x) => String(x.num)));
        const volta = (r.itens || []).map((x) => { const { desclassificacao, ...it } = x; return it; });
        const rdNovo = { ...rd0, perdidos: (rd0.perdidos || []).filter((x) => !(nums.has(String(x.num)) && x.desclassificacao)), itens: (rd0.itens || []).map((h) => nums.has(String(h.num)) && h.desclassificado ? { ...h, desclassificado: false, desclassificadoEm: null, motivoDesclassificacao: "", ...(h.eraConvocado ? { convocado: true, convocacaoDesclassificada: false } : {}) } : h) };
        const novo = { ...atual, itens: [...(atual.itens || []), ...volta], status: r.statusAnterior || (atual.status === "Perdida" ? "Vencida" : atual.status), resultadoDisputa: rdNovo, desclassificacoes: regs.filter((_, k) => k !== i), historico: comEntradas(atual, [entrada(`Desclassificação de ${fmtD(r.data)} desfeita (itens ${(r.itens || []).map((x) => x.num).join(", ")})`, "sistema")]) };
        await store.setItem("propostas", novo); closeModal(); toast("Desclassificação desfeita — itens de volta à proposta."); }));
    },
    async onSalvar(form) {
      const v = lerForm(form); const escolhidos = itens.filter((_, i) => !!v[`d_${i}`]);
      if (!escolhidos.length) throw new Error("Marque ao menos um item."); if (!(v.motivoDesc || "").trim()) throw new Error("Informe o motivo da desclassificação.");
      const nums = new Set(escolhidos.map((it) => String(it.num))); const data = v.dataDesc || hojeIso(); const motivo = v.motivoDesc.trim(); const assumiu = (v.assumiu || "").trim();
      const atual = store.find("propostas", p.id); const rd0 = atual.resultadoDisputa || {};
      const itensRest = (atual.itens || []).filter((it) => !nums.has(String(it.num)));
      const snap = escolhidos.map((it) => ({ num: it.num, codigo: it.codigo, nome: it.nome, marca: it.marca || "", descricaoEdital: !!it.descricaoEdital, numPortal: it.numPortal || "", qtd: it.qtd, preco: it.precoInicial ?? it.preco, ultimoLance: it.preco, custo: it.custo, produtoId: it.produtoId || "", ...(it.convocado ? { convocacaoDesclassificada: true } : {}), desclassificacao: { data, motivo, assumiu } }));
      const rdNovo = { ...rd0, perdidos: [...(rd0.perdidos || []), ...snap], itens: (rd0.itens || []).map((h) => nums.has(String(h.num)) ? { ...h, desclassificado: true, desclassificadoEm: data, motivoDesclassificacao: motivo, assumiu, ...(h.convocado ? { eraConvocado: true, convocado: false, convocacaoDesclassificada: true } : {}) } : h) };
      const convs = (atual.convocacoes || []).map((c) => !c.desclassificada && (c.itens || []).length && (c.itens || []).every((n) => nums.has(String(n)) || rdNovo.itens.some((h) => String(h.num) === String(n) && h.convocacaoDesclassificada)) ? { ...c, desclassificada: { data, motivo, por: store.usuarioAtual || "" } } : c);
      const registro = { data, motivo, assumiu, itens: escolhidos.map((it) => ({ ...it })), statusAnterior: atual.status, registradoEm: new Date().toISOString(), por: store.usuarioAtual || "" };
      const novo = comMotivoProximaVersao({ ...atual, itens: itensRest, status: itensRest.length ? atual.status : "Perdida", resultadoDisputa: rdNovo, convocacoes: convs, desclassificacoes: [...regs, registro], historico: comEntradas(atual, [entrada(`Desclassificados após a disputa: itens ${[...nums].join(", ")} — ${motivo}${assumiu ? ` (assumiu: ${assumiu})` : ""}`, "sistema")]) }, `Desclassificação após a disputa — itens ${[...nums].join(", ")}`);
      await store.setItem("propostas", novo); closeModal();
      toast(`${nums.size} item(ns) marcado(s) como desclassificado(s)${itensRest.length ? "" : " · proposta sem itens: status Perdida"}. Nos painéis contam como "Desclassificado".`, "ok", 7000);
      if (o?.id) registrarNoOrgao(o.id, `Desclassificação na proposta #${atual.num || ""} (${l.numero || "?"}), itens ${[...nums].join(", ")}: ${motivo}${assumiu ? ` — assumiu: ${assumiu}` : ""}.`, ["penalizou"]).catch(console.error);
    },
  });
}

// Convocação do remanescente: perdemos itens na disputa, mas o pregoeiro nos chamou (vencedor desclassificado/desistente).
function convocarRemanescente(p) {
  if (!p) return; iniciarPreco(); const l = getLicit(p.licitacaoId), o = getOrgao(l.orgaoId); const rd = p.resultadoDisputa || {}; const perdidos = rd.perdidos || [];
  if (!perdidos.length) return toast("Esta proposta não tem itens perdidos registrados.", "aviso");
  const hist = (num) => (rd.itens || []).find((h) => String(h.num) === String(num)) || {};
  formModal({
    titulo: `Convocação do remanescente — ${l.numero || "?"} · ${toTitleCase(o.nome || "")}`, largura: "xl", salvarTexto: "Registrar convocação",
    corpo: `
      <p class="muted" style="font-size:13px;margin:0 0 10px">Marque os itens para os quais a RLUX foi convocada e informe o preço. A regra é o <strong>nosso último lance</strong>; o pregoeiro pode negociar até o preço do vencedor desclassificado — os dois aparecem abaixo, com o piso. Os itens entram na proposta (que volta a Vencida) e o resultado original da disputa fica guardado; nos painéis, contam como <em>ganho por convocação</em>.</p>
      <div class="table-wrap"><table><thead><tr><th>Convocado</th><th>Item</th><th class="num">Qtd</th><th class="num">Custo</th><th class="num">Piso</th><th class="num">Nosso último lance</th><th class="num">Vencedor na disputa</th><th style="width:130px">Preço convocação</th><th class="num">Margem</th></tr></thead><tbody>
        ${perdidos.map((it, i) => { const h = hist(it.num), c = h.concorrencia || {}; const ult = +(c.nossoPreco || it.ultimoLance || h.ultimoLance || it.preco) || 0; const semLance = !c.nossoPreco && !it.ultimoLance && !h.ultimoLance; const ps = piso(+it.custo || 0, getCfg(), o.estado);
          return `<tr data-i="${i}"><td style="text-align:center"><input type="checkbox" name="conv_${i}"></td><td><strong>${esc(it.num ?? "")}</strong> ${esc(it.nome || "")}${it.convocacaoDesclassificada ? ` <span class="tag tag-red" title="Já fomos convocados para este item e acabamos desclassificados">convocado · desclassificado</span>` : it.desclassificacao ? ` <span class="tag tag-gray" title="${esc(it.desclassificacao.motivo || "")}">desclassificado após a disputa</span>` : ""}<div class="muted" style="font-size:11px">${esc(it.codigo || "")}</div></td><td class="num">${fmtNum(it.qtd)}</td><td class="num">${it.custo ? fmt(it.custo) : "—"}</td><td class="num">${it.custo ? fmt(ps) : "—"}</td><td class="num"><strong>${fmt(ult)}</strong>${semLance ? `<div class="muted" style="font-size:11px" title="O resultado da disputa não registrou nosso último lance; este é o preço inicial da proposta. Corrija no campo ao lado.">preço inicial ⚠</div>` : ""}</td><td class="num">${c.precoVencedor ? `${fmt(c.precoVencedor)}<div class="muted" style="font-size:11px;max-width:160px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(c.vencedor || "")}">${esc(c.vencedor || "")}</div>` : '<span class="muted">—</span>'}</td><td><input type="number" class="input input-sm" name="preco_${i}" value="${ult || ""}" step="0.01" min="0" style="width:120px" disabled></td><td class="num mg" style="font-weight:600"></td></tr>`; }).join("")}
      </tbody></table></div>
      ${linha(campo("Data da convocação", `<input type="date" name="dataConv" value="${hojeIso()}">`), campo("Prazo para aceite / documentos", `<input type="date" name="prazoConv">`), campo("Observação", `<input type="text" name="obsConv" placeholder="ex.: 1º colocado desclassificado por falta de atestado">`))}
      ${(p.convocacoes || []).length ? `<div class="info-box" style="margin-top:10px"><div><div class="k">Convocações já registradas nesta proposta</div>${(p.convocacoes || []).map((c, i) => `<div style="display:flex;gap:8px;align-items:center;margin-top:4px;flex-wrap:wrap"><span style="flex:1;min-width:220px">${fmtD(c.data)} · itens ${esc((c.itens || []).join(", "))}${c.por ? ` · por ${esc(c.por.split("@")[0])}` : ""}${c.obs ? ` · ${esc(c.obs)}` : ""}</span>${c.desclassificada ? `<span class="tag tag-red" title="${esc(c.desclassificada.motivo || "")}">desclassificados em ${fmtD(c.desclassificada.data)}</span>` : `<button type="button" class="btn btn-ghost btn-sm" data-desfazer-conv="${i}" title="Registro feito por engano: devolve os itens aos perdidos e apaga o registro">Desfazer</button><button type="button" class="btn btn-ghost btn-sm" data-desclass-conv="${i}" title="A RLUX foi convocada mas acabou desclassificada: tira os itens da proposta e conta como perda, mantendo o histórico">Desclassificados</button>`}</div>`).join("")}</div></div>` : ""}`,
    onAberto(form) {
      form.querySelectorAll("[data-desfazer-conv]").forEach((b) => b.addEventListener("click", async () => { const i = +b.dataset.desfazerConv; const c = (p.convocacoes || [])[i]; if (!c) return;
        if (!await confirmar(`Desfazer a convocação de ${fmtD(c.data)} (itens ${(c.itens || []).join(", ")})? Os itens voltam para "perdidos" e a proposta volta ao status anterior se não sobrar item.`, { ok: "Desfazer", perigo: true })) return;
        const nums = new Set((c.itens || []).map(String)); const atual = store.find("propostas", p.id); const rd0 = atual.resultadoDisputa || {};
        const volta = (atual.itens || []).filter((it) => it.convocado && nums.has(String(it.num))).map((it) => ({ num: it.num, codigo: it.codigo, nome: it.nome, marca: it.marca || "", descricaoEdital: !!it.descricaoEdital, numPortal: it.numPortal || "", qtd: it.qtd, preco: it.precoInicial ?? it.preco, ultimoLance: it.ultimoLance || null, custo: it.custo, produtoId: it.produtoId || "" }));
        const itensRest = (atual.itens || []).filter((it) => !(it.convocado && nums.has(String(it.num))));
        const rdNovo = { ...rd0, perdidos: [...(rd0.perdidos || []), ...volta], itens: (rd0.itens || []).map((h) => nums.has(String(h.num)) ? { ...h, convocado: false, precoConvocacao: null, convocadoEm: null } : h) };
        const convs = (atual.convocacoes || []).filter((_, k) => k !== i);
        await store.setItem("propostas", { ...atual, itens: itensRest, status: itensRest.length ? atual.status : "Perdida", resultadoDisputa: rdNovo, convocacoes: convs });
        closeModal(); toast("Convocação desfeita."); }));
      form.querySelectorAll("[data-desclass-conv]").forEach((b) => b.addEventListener("click", () => { const i = +b.dataset.desclassConv; const c = (p.convocacoes || [])[i]; if (!c) return;
        formModal({ titulo: `Desclassificados na convocação de ${fmtD(c.data)} — itens ${(c.itens || []).join(", ")}`, salvarTexto: "Registrar desclassificação", corpo: `<p class="muted" style="font-size:13px;margin:0 0 10px">Os itens saem da proposta e voltam para os perdidos marcados como <em>convocado · desclassificado</em>; nos painéis contam como perda. O registro da convocação fica guardado.</p>${linha(campo("Data", `<input type="date" name="dataDesc" value="${hojeIso()}">`), campo("Motivo", `<input type="text" name="motivoDesc" placeholder="ex.: atestado de capacidade técnica não aceito">`))}`,
          async onSalvar(f2) { const v2 = lerForm(f2); const nums = new Set((c.itens || []).map(String)); const atual = store.find("propostas", p.id); const rd0 = atual.resultadoDisputa || {};
            const histDe = (num) => (rd0.itens || []).find((h) => String(h.num) === String(num)) || {};
            const jaPerdido = new Set((rd0.perdidos || []).map((x) => String(x.num)));
            const volta = [...nums].filter((n) => !jaPerdido.has(n)).map((n) => { const it = (atual.itens || []).find((x) => String(x.num) === n && x.convocado); const h = histDe(n); const cc = h.concorrencia || {};
              return it ? { num: it.num, codigo: it.codigo, nome: it.nome, marca: it.marca || "", descricaoEdital: !!it.descricaoEdital, numPortal: it.numPortal || "", qtd: it.qtd, preco: it.precoInicial ?? it.preco, ultimoLance: it.ultimoLance || null, custo: it.custo, produtoId: it.produtoId || "", convocacaoDesclassificada: true }
                : { num: n, codigo: h.codigo || "", nome: h.codigo || `Item ${n}`, marca: cc.nossaMarca || "", qtd: +cc.qtd || 0, preco: +h.precoInicial || 0, ultimoLance: +cc.nossoPreco || null, custo: +cc.custo || 0, produtoId: "", convocacaoDesclassificada: true }; });
            const itensRest = (atual.itens || []).filter((it) => !(it.convocado && nums.has(String(it.num))));
            const rdNovo = { ...rd0, perdidos: [...(rd0.perdidos || []).map((x) => nums.has(String(x.num)) ? { ...x, convocacaoDesclassificada: true } : x), ...volta], itens: (rd0.itens || []).map((h) => nums.has(String(h.num)) ? { ...h, convocado: false, convocacaoDesclassificada: true, desclassificadoEm: v2.dataDesc || hojeIso(), precoConvocacao: h.precoConvocacao ?? null } : h) };
            const convs = (atual.convocacoes || []).map((x, k) => k === i ? { ...x, desclassificada: { data: v2.dataDesc || hojeIso(), motivo: v2.motivoDesc || "", por: store.usuarioAtual || "" } } : x);
            await store.setItem("propostas", { ...atual, itens: itensRest, status: itensRest.length ? atual.status : "Perdida", resultadoDisputa: rdNovo, convocacoes: convs });
            closeModal(); toast(`Desclassificação registrada: ${nums.size} item(ns) voltaram aos perdidos${itensRest.length ? "" : " · proposta sem itens: status Perdida"}.`, "ok", 7000); } }); }));
      const calc = () => { form.querySelectorAll("tr[data-i]").forEach((tr) => { const i = +tr.dataset.i, it = perdidos[i]; const on = form.elements[`conv_${i}`].checked; const inp = form.elements[`preco_${i}`]; inp.disabled = !on; tr.style.opacity = on ? "1" : ".55"; const mg = tr.querySelector(".mg"); const v = +inp.value || 0;
        if (!on || !v || !it.custo) { mg.textContent = on ? "—" : ""; mg.style.color = ""; return; } const pct = (v / it.custo - 1) * 100; const abaixo = v < piso(+it.custo, getCfg(), o.estado); mg.textContent = `${pct.toFixed(1)}%${abaixo ? " ⚠" : ""}`; mg.style.color = abaixo ? "var(--red)" : "var(--green)"; mg.title = abaixo ? "Abaixo do piso" : ""; }); };
      form.addEventListener("input", calc); form.addEventListener("change", calc); calc();
    },
    async onSalvar(form) {
      const v = lerForm(form); const escolhidos = perdidos.map((it, i) => ({ it, i, on: !!v[`conv_${i}`], preco: +v[`preco_${i}`] || 0 })).filter((x) => x.on);
      if (!escolhidos.length) throw new Error("Marque ao menos um item convocado."); const semPreco = escolhidos.find((x) => x.preco <= 0); if (semPreco) throw new Error(`Informe o preço do item ${semPreco.it.num}.`);
      const abaixo = escolhidos.filter((x) => x.it.custo && x.preco < piso(+x.it.custo, getCfg(), o.estado));
      if (abaixo.length && !await confirmar(`${abaixo.length} item(ns) abaixo do piso. Registrar mesmo assim?`, { ok: "Registrar" })) return;
      const quando = new Date().toISOString(); const nums = new Set(escolhidos.map((x) => String(x.it.num)));
      const novos = escolhidos.map(({ it, preco }) => { const h = hist(it.num); const marca = it.marca || (it.produtoId ? (store.find("produtos", it.produtoId)?.marca || "") : ""); return { ...it, marca, preco, precoInicial: h.precoInicial ?? it.preco, total: +(preco * (it.qtd || 0)).toFixed(2), convocado: true, convocadoEm: v.dataConv || hojeIso(), precoVencedorDisputa: h.concorrencia?.precoVencedor || null, vencedorDisputa: h.concorrencia?.vencedor || "" }; });
      const itensProp = (p.status === "Perdida" ? [] : (p.itens || [])).concat(novos);
      const rdNovo = { ...rd, perdidos: perdidos.filter((it) => !nums.has(String(it.num))), itens: (rd.itens || []).map((h) => nums.has(String(h.num)) ? { ...h, convocado: true, precoConvocacao: escolhidos.find((x) => String(x.it.num) === String(h.num)).preco, convocadoEm: v.dataConv || hojeIso() } : h) };
      const convocacoes = [...(p.convocacoes || []), { data: v.dataConv || hojeIso(), prazo: v.prazoConv || "", obs: v.obsConv || "", itens: [...nums], registradoEm: quando, por: store.usuarioAtual || "" }];
      await store.setItem("propostas", comMotivoProximaVersao({ ...p, itens: itensProp, status: p.status === "Perdida" ? "Vencida" : p.status, resultadoDisputa: rdNovo, convocacoes, readequadaEm: p.readequadaEm || quando }, `Convocação do remanescente — itens ${escolhidos.map((x) => x.it.num).join(", ")}`));
      closeModal(); toast(`Convocação registrada: ${novos.length} item(ns) entraram na proposta${p.status === "Perdida" ? " · status: Vencida" : ""}.`, "ok", 7000);
      if (await confirmar("Gerar o PDF da proposta readequada agora?", { ok: "Gerar PDF" })) opcoesPdf(store.find("propostas", p.id));
    },
  });
}
