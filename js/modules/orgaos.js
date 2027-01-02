// Órgãos públicos. Campos: id, uasg, nome, cnpj, municipio, estado, contatos[{nome,cargo,email,telefone}]
import { store, newId } from "../core/store.js?v=20270102-123622";
import { dataTable, acoes, btnEditar, btnExcluir, btnVer, onAction } from "../core/table.js?v=20270102-123622";
import { formModal, lerForm, campo, inputTxt, select, linha, exportarExcel, UFS, mascaraCnpj } from "../core/forms.js?v=20270102-123622";
import { toast, confirmar, closeModal, openModal, icon, tag } from "../core/ui.js?v=20270102-123622";
import { esc, h, raw, fmt, toTitleCase, cnpjDigitos, cnpjFormatado } from "../core/utils.js?v=20270102-123622";
import { podeEditar } from "../core/auth.js?v=20270102-123622";
import { getPortal, PAPEIS, papelNome, deduzirPapel, PAPEL_CLASS } from "../core/domain.js?v=20270102-123622";
import { popover } from "../core/popover.js?v=20270102-123622";
import { blocoRelacao, ligarRelacao, lerRelacaoForm, relacaoDe, marcadorOrgao, NIVEL_TAG, nivelNome, faixaOrgao, anotarNoOrgao, empenhosDoOrgao } from "../core/orgao-relacao.js?v=20270102-123622";

const REGIAO = {
  PR: "Sul", SC: "Sul", RS: "Sul", SP: "Sudeste", RJ: "Sudeste", MG: "Sudeste", ES: "Sudeste",
  AM: "Norte", PA: "Norte", AC: "Norte", RO: "Norte", RR: "Norte", AP: "Norte", TO: "Norte",
  BA: "Nordeste", PE: "Nordeste", CE: "Nordeste", MA: "Nordeste", PB: "Nordeste", RN: "Nordeste", AL: "Nordeste", SE: "Nordeste", PI: "Nordeste",
  MT: "Centro-Oeste", MS: "Centro-Oeste", GO: "Centro-Oeste", DF: "Centro-Oeste",
};
const REGIOES = ["Sul", "Sudeste", "Norte", "Nordeste", "Centro-Oeste"];
const COR_REGIAO = { Sul: "tag-blue", Sudeste: "tag-green", Norte: "tag-amber", Nordeste: "tag-red", "Centro-Oeste": "tag-purple" };

let unsub = null;
let regiao = "";

export default {
  id: "orgaos", titulo: "Órgãos", grupo: "Cadastros", icone: "building",

  render(el) {
    const licsDe = (id) => store.get("licitacoes").filter((l) => l.orgaoId === id);

    el.innerHTML = `
      <div class="grid grid-3" id="kpis" style="margin-bottom:16px"></div>
      <div class="page-head"><h2>Órgãos</h2>
        <div class="actions">
          <button class="btn btn-ghost" data-act="excel">${icon("download")} Excel</button>
          ${podeEditar() ? `<button class="btn btn-primary" data-act="novo">${icon("plus")} Novo órgão</button>` : ""}
        </div></div>
      <div class="card">
        <div class="chip-filters"><span class="muted">Região:</span>
          <button class="chip ${!regiao ? "active" : ""}" data-act="regiao" data-id="">Todas</button>
          ${REGIOES.map((r) => `<button class="chip ${regiao === r ? "active" : ""}" data-act="regiao" data-id="${r}">${r}</button>`).join("")}
        </div>
        <div class="card-body flush" id="tbl"></div></div>`;

    const kpis = () => {
      const todos = store.get("orgaos");
      el.querySelector("#kpis").innerHTML = `
        <div class="kpi"><div class="kpi-label">Órgãos cadastrados</div><div class="kpi-value">${todos.length}</div></div>
        <div class="kpi"><div class="kpi-label">Estados atendidos</div><div class="kpi-value">${new Set(todos.map((o) => o.estado).filter(Boolean)).size}</div></div>
        <div class="kpi"><div class="kpi-label">Em atenção / evitar</div><div class="kpi-value">${todos.filter((o) => relacaoDe(o).nivel !== "normal").length}</div></div>`;
    };

    const tabela = dataTable({
      el: el.querySelector("#tbl"),
      rows: () => store.get("orgaos").filter((o) => !regiao || REGIAO[o.estado] === regiao),
      search: (o, q) => [o.nome, o.uasg, o.cnpj, o.municipio, o.estado, ...(o.contatos || []).flatMap((c) => [c.nome, c.email, c.telefone])]
        .some((x) => (x || "").toLowerCase().includes(q)),
      placeholder: "Buscar órgão, UASG, CNPJ, cidade ou contato…",
      sort: { key: "nome", dir: "asc" },
      empty: "Nenhum órgão cadastrado",
      columns: [
        { key: "uasg", label: "UASG", width: "90px", render: (o) => o.uasg ? tag(o.uasg, "tag-purple") : '<span class="muted">—</span>' },
        { key: "nome", label: "Nome", render: (o) => `${marcadorOrgao(o)}<strong>${esc(toTitleCase(o.nome))}</strong>` },
        { key: "cnpj", label: "CNPJ", render: (o) => o.cnpj ? `<span class="mono muted">${esc(o.cnpj)}</span>` : '<span class="muted">—</span>' },
        { key: "municipio", label: "Município / UF", sort: (o) => `${o.estado || ""} ${o.municipio || ""}`,
          render: (o) => `${o.estado ? tag(o.estado, COR_REGIAO[REGIAO[o.estado]] || "tag-gray") + " " : ""}${esc(o.municipio || "—")}` },
        { key: "contatos", label: "Contatos", num: true, sort: (o) => (o.contatos || []).length,
          render: (o) => { const n = (o.contatos || []).length; return tag(String(n), n ? "tag-green" : "tag-red"); } },
        { key: "relacao", label: "Relacionamento", sort: (o) => ({ evitar: 0, atencao: 1, normal: 2 })[relacaoDe(o).nivel], render: (o) => { const r = relacaoDe(o); return r.nivel === "normal" ? '<span class="muted">Normal</span>' : `<span class="tag ${NIVEL_TAG[r.nivel]}" title="${esc(r.textos.join(" · "))}">${nivelNome(r.nivel)}</span>${r.auto.atraso ? `<div class="muted" style="font-size:11px">pgto. médio ${r.auto.atraso.dias} dias</div>` : ""}`; } },
        { key: "empenhado", label: "Empenhado", num: true, sort: (o) => empenhosDoOrgao(o.id).total, render: (o) => { const e = empenhosDoOrgao(o.id); return e.n ? `${fmt(e.total)}<div class="muted" style="font-size:11px">${e.n} emp. · ticket ${fmt(e.medio)}</div>` : '<span class="muted">—</span>'; } },
        { key: "lics", label: "Licitações", num: true, sort: (o) => licsDe(o.id).length,
          render: (o) => licsDe(o.id).length ? `<button class="link-btn" data-act="lics" data-id="${esc(o.id)}">${licsDe(o.id).length}</button>` : '<span class="muted">0</span>' },
        { key: "acoes", label: "", sort: false, width: "120px", render: (o) => acoes(btnVer(o.id), ...(podeEditar()
          ? [btnEditar(o.id), btnExcluir(o.id, licsDe(o.id).length ? `${licsDe(o.id).length} licitação(ões) usam este órgão` : "")] : [])) },
      ],
    });

    onAction(el, {
      regiao: (r) => { regiao = r; el.querySelectorAll(".chip").forEach((c) => c.classList.toggle("active", c.dataset.id === r)); tabela.refresh(); },
      novo: () => abrirForm(),
      editar: (id) => abrirForm(store.find("orgaos", id)),
      ver: (id) => verOrgao(store.find("orgaos", id)),
      anotar: (id) => anotarNoOrgao(id),
      excluir: async (id) => {
        if (!await confirmar("Excluir este órgão?", { ok: "Excluir", perigo: true })) return;
        await store.remove("orgaos", id); toast("Órgão excluído.");
      },
      lics: (id, btn) => {
        const o = store.find("orgaos", id);
        const itens = licsDe(id).sort((a, b) => (b.data || "").localeCompare(a.data || ""));
        popover(btn, {
          titulo: `${toTitleCase(o.nome)} — ${itens.length} licitação(ões)`,
          corpo: itens.map((l) => h`<div class="list-item"><div class="list-main"><div class="list-title">${l.numero}</div><div class="list-sub">${getPortal(l.portalId).sigla || "—"} · ${l.tipo || "—"}</div></div></div>`).join(""),
        });
      },
      excel: () => {
        const rows = [];
        store.get("orgaos").forEach((o) => {
          const rel = relacaoDe(o); const base = { UASG: o.uasg || "", Nome: o.nome, CNPJ: o.cnpj || "", Município: o.municipio || "", Estado: o.estado || "", Relacionamento: nivelNome(rel.nivel), Motivos: rel.textos.join("; "), "Total empenhado": +empenhosDoOrgao(o.id).total.toFixed(2), "Nº empenhos": empenhosDoOrgao(o.id).n, "Ticket médio": empenhosDoOrgao(o.id).medio != null ? +empenhosDoOrgao(o.id).medio.toFixed(2) : "" };
          const cs = o.contatos || [];
          if (!cs.length) rows.push({ ...base, Contato: "", Cargo: "", Email: "", Telefone: "" });
          else cs.forEach((c) => rows.push({ ...base, Contato: c.nome || "", Cargo: c.cargo || "", Papel: papelNome(deduzirPapel(c)) || "", Email: c.email || "", Telefone: c.telefone || "" }));
        });
        exportarExcel(rows, "Órgãos", "orgaos");
      },
    });

    kpis();
    unsub = store.on("*", () => { kpis(); tabela.refresh(); });
  },

  destroy() { unsub?.(); regiao = ""; },
};

function contatoHtml(c = {}) {
  return `<div class="subcard contato">
    <div class="contato-tools" style="position:absolute;top:6px;right:6px;display:flex;gap:2px;align-items:center">
      <button type="button" class="btn btn-ghost btn-sm" data-ins-acima title="Inserir contato acima" style="height:24px;padding:0 8px;font-size:11.5px">${icon("plus")} acima</button>
      <button type="button" class="icon-btn sm" data-sobe title="Mover para cima" aria-label="Mover para cima">↑</button>
      <button type="button" class="icon-btn sm" data-desce title="Mover para baixo" aria-label="Mover para baixo">↓</button>
      <button type="button" class="icon-btn sm danger" data-remove aria-label="Remover contato">${icon("x")}</button>
    </div>
    ${linha(campo("Nome", inputTxt("c_nome", c.nome || "")), campo("Cargo", inputTxt("c_cargo", c.cargo || "")), campo("Papel", select("c_papel", [["", "— (deduzir pelo cargo)"], ...PAPEIS], c.papel || "")))}
    ${linha(campo("E-mail", `<input type="email" name="c_email" value="${esc(c.email || "")}">`), campo("Telefone", inputTxt("c_tel", c.telefone || "")))}
  </div>`;
}

function abrirForm(o = null) {
  formModal({
    titulo: o ? "Editar órgão" : "Novo órgão",
    largura: "lg",
    corpo:
      linha(campo("UASG", inputTxt("uasg", o?.uasg || "", 'placeholder="Opcional"')),
            campo("Nome", inputTxt("nome", o?.nome || "", "required")),
            campo("CNPJ", inputTxt("cnpj", o?.cnpj || "", 'placeholder="00.000.000/0000-00" data-cnpj')))
      + linha(campo("Município", inputTxt("municipio", o?.municipio || "")),
              campo("Estado", select("estado", [["", "Selecione…"], ...UFS], o?.estado || "")))
      + `<div class="form-section"><span>Contatos</span><button type="button" class="btn btn-ghost btn-sm" data-add-contato>${icon("plus")} Contato</button></div>
         <div id="contatos">${(o?.contatos?.length ? o.contatos : [{}]).map(contatoHtml).join("")}</div>
         ${blocoRelacao(o)}`,
    onAberto(form) {
      form.querySelector("[data-cnpj]").addEventListener("input", (e) => mascaraCnpj(e.target));
      ligarRelacao(form, o, async (novo) => { await store.setItem("orgaos", { ...store.find("orgaos", o.id), historico: novo }); });
      const lista = form.querySelector("#contatos");
      form.querySelector("[data-add-contato]").addEventListener("click", () => { lista.insertAdjacentHTML("beforeend", contatoHtml()); lista.lastElementChild.querySelector("input")?.focus(); });
      form.addEventListener("click", (e) => {
        const card = e.target.closest(".contato"); if (!card) return;
        if (e.target.closest("[data-remove]")) { card.remove(); return; }
        if (e.target.closest("[data-ins-acima]")) { card.insertAdjacentHTML("beforebegin", contatoHtml()); card.previousElementSibling.querySelector("input")?.focus(); return; }
        if (e.target.closest("[data-sobe]")) { const ant = card.previousElementSibling; if (ant) lista.insertBefore(card, ant); return; }
        if (e.target.closest("[data-desce]")) { const prox = card.nextElementSibling; if (prox) lista.insertBefore(prox, card); return; }
      });
    },
    async onSalvar(form) {
      const v = lerForm(form);
      const nome = v.nome.trim();
      if (!nome) throw new Error("Informe o nome do órgão.");
      const cnpj = cnpjFormatado(v.cnpj); const dig = cnpjDigitos(cnpj);
      if (dig) { const dup = store.get("orgaos").find((x) => cnpjDigitos(x.cnpj) === dig && x.id !== o?.id); if (dup) throw new Error(`Já existe um órgão com este CNPJ: ${dup.nome}.`); }
      const contatos = [...form.querySelectorAll(".contato")].map((c) => ({
        nome: c.querySelector("[name=c_nome]").value.trim(), cargo: c.querySelector("[name=c_cargo]").value.trim(), papel: c.querySelector("[name=c_papel]")?.value || "",
        email: c.querySelector("[name=c_email]").value.trim(), telefone: c.querySelector("[name=c_tel]").value.trim(),
      })).filter((c) => c.nome || c.email || c.telefone);
      const { relacao, historico } = lerRelacaoForm(form, o);
      await store.setItem("orgaos", { ...(o || {}), id: o?.id || newId(), uasg: v.uasg.trim(), nome, cnpj, municipio: v.municipio.trim(), estado: v.estado, contatos, relacao, historico });
      closeModal(); toast(o ? "Órgão atualizado." : "Órgão criado.");
    },
  });
}

function verOrgao(o) {
  if (!o) return;
  openModal({
    titulo: toTitleCase(o.nome), largura: "md",
    corpo: `
      ${faixaOrgao(o)}
      <div class="grid grid-2" style="margin-bottom:14px">
        <div><div class="muted" style="font-size:12px">UASG</div><strong>${esc(o.uasg || "—")}</strong></div>
        <div><div class="muted" style="font-size:12px">CNPJ</div><strong class="mono">${esc(o.cnpj || "—")}</strong></div>
        <div><div class="muted" style="font-size:12px">Local</div><strong>${esc(o.municipio || "—")}${o.estado ? " / " + esc(o.estado) : ""}</strong></div>
        <div><div class="muted" style="font-size:12px">Região</div><strong>${esc(REGIAO[o.estado] || "—")}</strong></div>
      </div>
      <div class="form-section">Contatos</div>
      ${(o.contatos || []).length ? (o.contatos || []).map((c) => h`<div class="list-item"><div class="list-main"><div class="list-title">${c.nome || "—"}${c.cargo ? raw(` <span class="muted">· ${esc(c.cargo)}</span>`) : ""}${deduzirPapel(c) ? raw(` <span class="tag ${PAPEL_CLASS[deduzirPapel(c)] || "tag-gray"}" style="margin-left:4px">${esc(papelNome(deduzirPapel(c)))}${c.papel ? "" : " (deduzido)"}</span>`) : ""}</div><div class="list-sub">${c.email || "—"} · ${c.telefone || "—"}</div></div></div>`).join("")
        : '<p class="muted" style="padding:10px 0">Nenhum contato cadastrado.</p>'}`,
    rodape: `<button class="btn btn-ghost" data-close>Fechar</button>`,
  });
}
