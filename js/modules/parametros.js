// Parâmetros: precificação (piso) e regras da IA (padrões por família e equivalências de termo).
// Firestore: config/precificacao e config/regrasIA. Só Admin edita; todos podem ver.
import { store } from "../core/store.js?v=20261207-172550";
import { toast, icon, closeModal, confirmar } from "../core/ui.js?v=20261207-172550";
import { formModal, lerForm, campo, inputTxt, textarea, select, linha } from "../core/forms.js?v=20261207-172550";
import { esc, fmt, fmtNum, dataLocal, hojeIso } from "../core/utils.js?v=20261207-172550";
import { isAdmin } from "../core/auth.js?v=20261207-172550";
import { iniciarPreco, getCfg, onCfg, salvarCfg, piso, pedidoMinimoSemAjuste, FAMILIAS_TEC } from "../core/preco.js?v=20261207-172550";
import { iniciarBalanco, getBalanco, salvarBalanco, indices, fmtIdx, BALANCO_PADRAO } from "../core/balanco.js?v=20261207-172550";

// Regras portadas do prompt "GPT 2" — ponto de partida editável
export const REGRAS_PADRAO = {
  padroes: [
    { familia: "iluminacao", regra: "Tubular T8 sem potência informada: usar a menor potência compatível com o comprimento — 60 cm = 9 W, 120 cm = 18 W, 240 cm = 36 W." },
    { familia: "iluminacao", regra: "Tubular T8 sem temperatura de cor informada: considerar 6500 K. Se o edital exigir outra (3000 K, 4000 K…), prevalece o edital." },
    { familia: "iluminacao", regra: "Sem potência exata na base: adotar a próxima potência MAIOR compatível, sem conflito técnico. Potência menor só se não houver maior, com confiança baixa." },
    { familia: "iluminacao", regra: "Refletor sem detalhe = refletor LED SMD quando potência e IP coincidirem." },
    { familia: "protecao", regra: "Disjuntor sem curva informada = curva C; sem padrão informado = DIN; sem kA informado ou sem exigência acima de 3 kA = 3 kA." },
    { familia: "protecao", regra: "Se o edital exigir kA acima de 3 (4,5 / 5 / 6 / 10 kA), nunca oferecer 3 kA." },
    { familia: "protecao", regra: "Padrão construtivo é eliminatório: disjuntor NEMA (padrão americano, caixa moldada NEMA, 'tipo NEMA', 'NEMA 1') NÃO é atendido por disjuntor DIN. A RLUX não possui linha NEMA — devolver sem produto, com o motivo.", fixa: "nema" },
    { familia: "protecao", regra: "Disjuntor: a corrente nominal deve ser EXATA (ex.: 50 A só com 50 A). Não adotar a próxima corrente maior — a proteção ficaria acima da capacidade do condutor. Sem a corrente exata na lista, devolver sem produto.", fixa: "corrente-exata" },
    { familia: "comando", regra: "Contator: corrente nominal e tensão da bobina têm prioridade sobre potência. Próxima corrente maior só sem conflito de bobina, polos, classe e contato auxiliar." },
    { familia: "conexao", regra: "Priorizar tipo, corrente, polos, tensão, padrão industrial (IEC 60309), IP e posição horária." },
    { familia: "barramento", regra: "Priorizar tipo, aplicação, polos/vias, corrente, padrão DIN/pente e compatibilidade dimensional." },
    { familia: "pilhas", regra: "Pilha/bateria sem embalagem definida no edital (ou unidade 'pacote' sem contagem): cotar a MENOR embalagem disponível — unidade avulsa; se não houver, blister com 2. Nunca assumir blister com 4 ou mais sem o edital dizer." },
    { familia: "pilhas", regra: "Pilha sem química informada = alcalina. 'Pilha palito' = AAA; 'pilha pequena' = AA; 'pilha média' = C; 'pilha grande' = D." },
    { familia: "pilhas", regra: "Bateria selada VRLA/AGM: casar por tensão (V) e capacidade (Ah); terminal T1 = Faston 187 (4,8 mm) e T2 = Faston 250 (6,3 mm). Se o edital aceita 'Faston 187 ou 250', qualquer T1/T2 atende com confiança alta." },
    { familia: "outros", regra: "Entre candidatos tecnicamente equivalentes para o mesmo item, escolher o de MENOR custo; cite o outro em 'alternativas'." },
  ],
  equivalencias: [
    { termoEdital: "relé fotoelétrico", termoBase: "relé fotocontrolador" },
    { termoEdital: "fotocélula", termoBase: "relé fotocontrolador" },
    { termoEdital: "lâmpada tubular", termoBase: "lâmpada LED tubular T8" },
    { termoEdital: "interruptor diferencial residual", termoBase: "IDR" },
    { termoEdital: "tomada industrial", termoBase: "acoplador industrial" },
    { termoEdital: "pilha palito", termoBase: "pilha alcalina AAA" },
    { termoEdital: "bateria 9V 6LF22", termoBase: "bateria alcalina 9V 6LR61" },
    { termoEdital: "terminal Faston 250", termoBase: "T2" },
    { termoEdital: "terminal Faston 187", termoBase: "T1" },
    { termoEdital: "bateria chumbo-ácida regulada por válvula", termoBase: "bateria selada VRLA-AGM" },
  ],
};
let regras = null, unsubR = null, unsubC = null; const ouvintesR = new Set();
export const getRegras = () => regras || REGRAS_PADRAO;

// Preços da IA (config/precosIA): US$ por milhão de tokens e câmbio. Padrões aproximados — confira em anthropic.com/pricing.
export const PRECOS_PADRAO = { cambio: 5.5, modelos: { "claude-haiku-5-5": { entrada: 1, saida: 5 }, "claude-sonnet-5-5": { entrada: 3, saida: 15 }, "claude-opus-5-5": { entrada: 15, saida: 75 } } };
let precos = null, unsubPr = null;
export const getPrecos = () => precos || PRECOS_PADRAO;
export function iniciarPrecos() { if (unsubPr) return; unsubPr = store.watchObj("config", "precosIA", (d) => { precos = d && d.modelos ? { cambio: +d.cambio || PRECOS_PADRAO.cambio, modelos: { ...PRECOS_PADRAO.modelos, ...d.modelos } } : null; ouvintesR.forEach((f) => f()); }); }
const chaveModelo = (m) => Object.keys(PRECOS_PADRAO.modelos).find((k) => (m || "").startsWith(k.replace(/-5-5$/, ""))) || "claude-haiku-5-5";
export function custoUso(u, pr = getPrecos()) { const p = pr.modelos[chaveModelo(u.modelo)] || pr.modelos["claude-haiku-5-5"]; return ((u.entrada || 0) * p.entrada + (u.saida || 0) * p.saida) / 1e6 * pr.cambio; }
// Lista todos os usos de IA registrados nas análises (com compatibilidade para análises antigas sem usoIA)
export function usosIA() {
  const out = [];
  store.get("analises").forEach((a) => {
    if (Array.isArray(a.usoIA) && a.usoIA.length) { a.usoIA.forEach((u) => out.push({ ...u, analiseId: a.id })); return; }
    const em = a.criadoEm || "";
    if (a.meta) out.push({ etapa: "analise", modelo: a.meta.modelo, entrada: (a.meta.tokensEntrada || 0) + (a.meta.tokensCache || 0), saida: a.meta.tokensSaida || 0, em, analiseId: a.id });
    if (a.metaCorr) out.push({ etapa: "correspondencia", modelo: a.metaCorr.modelo, entrada: a.metaCorr.tokensEntrada || 0, saida: a.metaCorr.tokensSaida || 0, em, analiseId: a.id });
    if (a.declaracoesMeta) out.push({ etapa: "declaracoes", modelo: a.declaracoesMeta.modelo, entrada: a.declaracoesMeta.tokensEntrada || 0, saida: a.declaracoesMeta.tokensSaida || 0, em, analiseId: a.id });
  });
  return out;
}

// Prompts da IA (config/promptsIA). Vazio = usa o padrão do servidor (functions/prompts-padrao.json).
let prompts = {}, unsubP = null, padraoPrompts = null;
export const getPrompts = () => ({ analise: prompts.analise || "", casar: prompts.casar || "", declaracoes: prompts.declaracoes || "", habilitacao: prompts.habilitacao || "", recurso: prompts.recurso || "" });
export function iniciarPrompts() { if (unsubP) return; unsubP = store.watchObj("config", "promptsIA", (d) => { prompts = d || {}; ouvintesR.forEach((f) => f()); }); }
async function carregarPadrao() { if (padraoPrompts) return padraoPrompts; try { padraoPrompts = await (await fetch("functions/prompts-padrao.json", { cache: "no-cache" })).json(); } catch { padraoPrompts = { analise: "", casar: "" }; } return padraoPrompts; }
export function iniciarRegras() { if (unsubR) return; unsubR = store.watchObj("config", "regrasIA", (d) => {
  if (d && Array.isArray(d.padroes)) { // regras fixas novas do padrão entram mesmo em configuração já personalizada (até o admin removê-las)
    const faltam = REGRAS_PADRAO.padroes.filter((r) => r.fixa && !d.padroes.some((x) => x.fixa === r.fixa) && !(d.removidas || []).includes(r.fixa));
    regras = { padroes: [...d.padroes, ...faltam], equivalencias: d.equivalencias || [], removidas: d.removidas || [] };
  } else regras = null;
  ouvintesR.forEach((f) => f()); }); }

export default {
  id: "parametros", titulo: "Parâmetros", grupo: "CRM e análise", icone: "scale",
  render(el) {
    iniciarPreco(); iniciarBalanco();
    const desenhar = () => {
      const c = getCfg(), r = getRegras(), b = getBalanco(), ro = isAdmin() ? "" : "disabled";
      el.innerHTML = `
        <div class="page-head"><h2>Parâmetros</h2></div>
        <div class="grid grid-2">
          <div class="card"><div class="card-head"><h2>Precificação (piso de venda)</h2></div><div class="card-body">
            <form id="f-preco" class="form">
              <div class="form-row cols-2">
                <label class="field"><span>Simples Nacional (%)</span><input type="number" step="0.01" name="simples" value="${c.simples}" ${ro}></label>
                <label class="field"><span>Lucro mínimo (%)</span><input type="number" step="0.01" name="lucroMin" value="${c.lucroMin}" ${ro}></label>
                <label class="field"><span>Frete (%)</span><input type="number" step="0.01" name="fretePct" value="${c.fretePct}" ${ro}></label>
                <label class="field"><span>Frete mínimo (R$)</span><input type="number" step="0.01" name="freteMin" value="${c.freteMin}" ${ro}></label>
                <label class="field"><span>Desconto sobre a referência do órgão (%)</span><input type="number" step="0.01" name="descontoRef" value="${c.descontoRef}" ${ro}></label>
                <label class="field"><span>Validade do custo (dias)</span><input type="number" name="custoValidadeDias" value="${c.custoValidadeDias}" ${ro}></label>
                <label class="field"><span>Reequilíbrio: alertar se lucro atual &lt; (%)</span><input type="number" step="0.1" name="lucroMinReq" value="${c.lucroMinReq ?? c.lucroMin}" ${ro}></label>
                <label class="field"><span>Reequilíbrio: alertar se custo subiu &gt; (%)</span><input type="number" step="0.1" name="altaCustoReq" value="${c.altaCustoReq ?? 10}" ${ro}></label>
                <label class="field"><span>Lance mínimo: folga de desempate (centavos)</span><input type="number" step="1" min="0" max="9" name="folgaDesempate" value="${c.folgaDesempate ?? 3}" ${ro} title="O lance mínimo da Effecti evita centavos terminados em 0 ou 5 (que empatam com o limite do concorrente), descendo até esta quantidade de centavos abaixo do piso. 0 desliga."></label>
              </div>
              <div style="margin-top:14px"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px"><strong style="font-size:13.5px">Encargos por estado (sobre o valor da nota)</strong>${isAdmin() ? `<button type="button" class="btn btn-ghost btn-sm" id="enc-add">+ Estado</button>` : ""}</div>
                <p class="muted" style="font-size:12px;margin:0 0 8px">Imposto cobrado pelo estado do órgão como % do valor da nota (ex.: Tocantins, 13% de ICMS na entrada). Entra no piso, no lucro líquido e no monitor de reequilíbrio de toda licitação daquele estado — para todos os produtos. Por lei, faturamento e entrega são no mesmo estado, então vale a UF do órgão.</p>
                <table id="enc-tab" style="max-width:640px"><thead><tr><th style="width:70px">UF</th><th style="width:110px">% da nota</th><th>Observação</th>${ro ? "" : "<th></th>"}</tr></thead><tbody>${(c.encargosUF || []).map((e, i) => encLinha(e, i, ro)).join("")}</tbody></table>
              </div>
              <div class="info-box" id="simul"></div>
              ${isAdmin() ? `<div style="text-align:right;margin-top:10px"><button class="btn btn-primary" type="submit">Salvar</button></div>` : `<p class="muted" style="font-size:12px">Somente administradores alteram os parâmetros.</p>`}
            </form></div></div>
          <div class="card"><div class="card-head"><h2>Como o piso é calculado</h2></div><div class="card-body" style="font-size:13.5px;line-height:1.55">
            <p><strong>Piso = custo ÷ (1 − Simples − frete − lucro − encargo do estado)</strong>. Os percentuais incidem sobre o preço de venda; por isso a divisão, e não a soma sobre o custo. O encargo do estado só entra quando a UF do órgão está na tabela acima (hoje: ${(c.encargosUF || []).filter((e) => e.pct > 0).map((e) => `${e.uf} ${e.pct}%`).join(", ") || "nenhum"}).</p>
            <p>A proposta entra com o <strong>preço de referência do órgão</strong> (menos o desconto configurado, se houver). O piso é o limite para o robô de lance.</p>
            <p>Quando ${c.fretePct}% do pedido fica abaixo de ${fmt(c.freteMin)} (pedidos abaixo de <strong>${fmt(pedidoMinimoSemAjuste(c))}</strong>), a diferença é rateada entre os itens e o sistema avisa.</p>
            <p><strong>Lance mínimo (Effecti)</strong>: o valor limite é o piso, mas evitando centavos terminados em 0 ou 5 — limites "redondos" costumam coincidir com o do concorrente e o desempate vai para quem cobriu primeiro. O sistema desce até ${c.folgaDesempate ?? 3} centavo(s) abaixo do piso para fugir do empate (ex.: piso 5,50 → limite 5,49).</p>
            <p>Produto com custo há mais de ${c.custoValidadeDias} dias aparece marcado como <strong>custo vencido</strong> na proposta e na análise do edital.</p>
            <p><strong>Monitor de reequilíbrio</strong> (tela Reequilíbrio): para ATAs vigentes com saldo, compara o custo gravado na proposta com o custo atual do produto e alerta quando o lucro de hoje fica abaixo de ${c.lucroMinReq ?? c.lucroMin}% ou o custo subiu mais de ${c.altaCustoReq ?? 10}%.</p>
          </div></div>
        </div>
        <div class="section-title">Dados contábeis (balanço patrimonial do último exercício — usado nas declarações de índices econômicos)</div>
        <div class="grid grid-2">
          <div class="card"><div class="card-head"><h2>Balanço patrimonial</h2></div><div class="card-body">
            <form id="f-bal" class="form">
              <div class="form-row cols-3">
                <label class="field"><span>Exercício</span><input name="exercicio" value="${esc(b.exercicio || "")}" placeholder="2025" ${ro}></label>
                <label class="field"><span>Encerrado em</span><input name="encerramento" value="${esc(b.encerramento || "")}" placeholder="31/12/2025" ${ro}></label>
                <label class="field"><span>Registro na Junta</span><input name="registro" value="${esc(b.registro || "")}" placeholder="JUCESC, Diário nº 6, 10/07/2026" ${ro}></label>
              </div>
              <div class="form-row cols-3">
                <label class="field"><span>Ativo Circulante (R$)</span><input type="number" step="0.01" name="ativoCirculante" value="${b.ativoCirculante || ""}" ${ro}></label>
                <label class="field"><span>Realizável a Longo Prazo (R$)</span><input type="number" step="0.01" name="realizavelLP" value="${b.realizavelLP || ""}" ${ro}></label>
                <label class="field"><span>Ativo Total (R$)</span><input type="number" step="0.01" name="ativoTotal" value="${b.ativoTotal || ""}" ${ro}></label>
                <label class="field"><span>Passivo Circulante (R$)</span><input type="number" step="0.01" name="passivoCirculante" value="${b.passivoCirculante || ""}" ${ro}></label>
                <label class="field"><span>Passivo Não Circulante (R$)</span><input type="number" step="0.01" name="passivoNaoCirculante" value="${b.passivoNaoCirculante || ""}" ${ro}></label>
                <label class="field"><span>Patrimônio Líquido (R$)</span><input type="number" step="0.01" name="patrimonioLiquido" value="${b.patrimonioLiquido || ""}" ${ro}></label>
                <label class="field"><span>Capital Social (R$)</span><input type="number" step="0.01" name="capitalSocial" value="${b.capitalSocial || ""}" ${ro}></label>
                <label class="field"><span>Contador(a) — nome</span><input name="contadorNome" value="${esc(b.contadorNome || "")}" ${ro}></label>
                <label class="field"><span>Contador(a) — CRC</span><input name="contadorCRC" value="${esc(b.contadorCRC || "")}" placeholder="1SP225860/O-0" ${ro}></label>
                <label class="field"><span>Contador(a) — CPF</span><input name="contadorCPF" value="${esc(b.contadorCPF || "")}" ${ro}></label>
              </div>
              <p class="muted" style="font-size:12px;margin:6px 0 0">Realizável a Longo Prazo são só os créditos a receber após 12 meses (duplicatas de longo prazo, depósitos judiciais) — imobilizado, intangível e investimentos NÃO entram. Deixe 0 quando o balanço não tiver a conta.</p>
              ${isAdmin() ? `<div style="text-align:right;margin-top:10px"><button class="btn btn-primary" type="submit">Salvar balanço</button></div>` : ""}
            </form></div></div>
          <div class="card"><div class="card-head"><h2>Índices calculados</h2></div><div class="card-body" style="font-size:13.5px;line-height:1.55">
            <div class="info-box" id="bal-idx" style="grid-template-columns:repeat(5,1fr)"></div>
            <p style="margin-top:10px">Fórmulas usuais dos editais (Lei 14.133, art. 69; IN SEGES 3/2018): <strong>LG</strong> = (Ativo Circulante + Realizável a LP) ÷ (Passivo Circulante + Passivo Não Circulante); <strong>SG</strong> = Ativo Total ÷ (Passivo Circulante + Passivo Não Circulante); <strong>LC</strong> = Ativo Circulante ÷ Passivo Circulante; <strong>Endividamento</strong> = (PC + PNC) ÷ Ativo Total.</p>
            <p>Com o balanço cadastrado, o gerador de declarações preenche os índices, o exercício e, quando algum índice fica abaixo do mínimo, o patrimônio líquido/capital social; a assinatura do contador sai com nome e CRC. Se o edital usar outra fórmula, a IA recalcula a partir das contas acima e cita a fórmula do edital — confira sempre.</p>
          </div></div>
        </div>
        <div class="section-title">Regras da IA (correspondência item do edital → produto RLUX)</div>
        <div class="grid grid-2">
          <div class="card"><div class="card-head"><h2>Padrões por família</h2>${isAdmin() ? `<button class="btn btn-ghost btn-sm" data-act="add-padrao">${icon("plus")} Regra</button>` : ""}</div><div class="card-body flush" id="padroes"></div></div>
          <div class="card"><div class="card-head"><h2>Equivalências de termo</h2>${isAdmin() ? `<button class="btn btn-ghost btn-sm" data-act="add-equiv">${icon("plus")} Equivalência</button>` : ""}</div><div class="card-body flush" id="equivs"></div></div>
        </div>
        <div class="section-title">Custo da IA (calculado pelos tokens gravados em cada análise)</div>
        <div class="grid grid-2">
          <div class="card"><div class="card-head"><h2>Consumo</h2></div><div class="card-body flush" id="custo-ia"></div></div>
          <div class="card"><div class="card-head"><h2>Preços por milhão de tokens (US$)</h2></div><div class="card-body">
            <form id="f-precos" class="form"><div class="form-row cols-2">
              ${Object.entries(getPrecos().modelos).map(([k, v]) => `<label class="field"><span>${esc(k.replace("claude-", "").replace("-5-5", " 5.5"))} — entrada</span><input type="number" step="0.01" name="in_${k}" value="${v.entrada}" ${ro}></label><label class="field"><span>${esc(k.replace("claude-", "").replace("-5-5", " 5.5"))} — saída</span><input type="number" step="0.01" name="out_${k}" value="${v.saida}" ${ro}></label>`).join("")}
              <label class="field"><span>Câmbio (R$ por US$)</span><input type="number" step="0.01" name="cambio" value="${getPrecos().cambio}" ${ro}></label>
            </div><p class="muted" style="font-size:12px;margin:6px 0 0">Valores de referência; confira na tabela oficial da Anthropic e ajuste. Não inclui impostos sobre o pagamento internacional.</p>
            ${isAdmin() ? `<div style="text-align:right;margin-top:8px"><button class="btn btn-primary btn-sm" type="submit">Salvar preços</button></div>` : ""}</form>
          </div></div>
        </div>
        <div class="section-title">Prompts da IA (texto que a IA recebe; a parte técnica do formato de resposta é fixa)</div>
        <div class="grid grid-2" id="prompts">
          ${[["analise", "Analisador de edital (Etapa 1: resumo, documentação e itens — antigo Leitor + GPT 1)", "Marcadores que o sistema preenche: {{familias}} (famílias e palavras-chave) e {{naoLocalizado}} (frase padrão para dado não encontrado)."], ["casar", "Correspondência item → produto (Etapa 3 — antigo GPT 2)", "Marcadores: {{padroes}} (regras por família acima) e {{equivalencias}} (tabela de equivalências acima)."], ["declaracoes", "Declarações exigidas no edital", "Marcador: {{empresa}} (dados da RLUX: razão social, CNPJ, IE, endereço, representante, RG, CPF, cargo, enquadramento)."], ["habilitacao", "Checklist de habilitação (exigências × documentos cadastrados)", "Marcador: {{certame}} (dados do certame). Os identificadores de modelo (cnd_federal, cndt, falencia…) são os mesmos dos Documentos de habilitação."], ["recurso", "Auditoria do concorrente e peças de recurso", "Marcadores: {{papel}}, {{certame}}, {{concorrente}}, {{itens}} (especificações), {{habilitacao}} (checklist)."]].map(([k, t, dica]) => `
          <div class="card"><div class="card-head"><h2 style="font-size:14px">${t}</h2><span class="tag ${getPrompts()[k] ? "tag-amber" : "tag-gray"}" id="pst-${k}">${getPrompts()[k] ? "editado" : "padrão"}</span></div><div class="card-body">
            <textarea id="pr-${k}" rows="14" style="width:100%;font:12.5px/1.45 ui-monospace,Menlo,Consolas,monospace;resize:vertical" ${ro} placeholder="Carregando o texto padrão…"></textarea>
            <p class="muted" style="font-size:12px;margin:6px 0 0">${dica}</p>
            ${isAdmin() ? `<div style="display:flex;gap:8px;justify-content:flex-end;margin-top:8px"><button class="btn btn-ghost btn-sm" data-act="pr-padrao" data-k="${k}">Restaurar padrão</button><button class="btn btn-primary btn-sm" data-act="pr-salvar" data-k="${k}">Salvar</button></div>` : ""}
          </div></div>`).join("")}
        </div>`;
      painelCusto(el);
      el.querySelector("#f-precos").addEventListener("submit", async (e) => { e.preventDefault(); if (!isAdmin()) return; const f = e.target; const modelos = {}; Object.keys(PRECOS_PADRAO.modelos).forEach((k) => { modelos[k] = { entrada: +f.elements[`in_${k}`].value || 0, saida: +f.elements[`out_${k}`].value || 0 }; }); await store.setObj("config", "precosIA", { cambio: +f.elements.cambio.value || PRECOS_PADRAO.cambio, modelos, _atualizado: new Date().toISOString() }); toast("Preços salvos."); });
      carregarPadrao().then((pd) => ["analise", "casar", "declaracoes", "habilitacao", "recurso"].forEach((k) => { const ta = el.querySelector(`#pr-${k}`); if (ta && !ta.value) ta.value = getPrompts()[k] || pd[k] || ""; }));
      const simul = () => { const v = lerPreco(el); const ex = [16.44, 22.45, 142.68]; const encs = (v.encargosUF || []).filter((e) => e.uf && e.pct > 0); el.querySelector("#simul").innerHTML = `<div><div class="k">Fator</div>× ${(1 / Math.max(0.05, 1 - (v.simples + v.fretePct + v.lucroMin) / 100)).toFixed(3)}</div>` + ex.map((x) => `<div><div class="k">Custo ${fmt(x)}</div>piso ${fmt(piso(x, v))}${encs.map((e) => `<div class="muted" style="font-size:11.5px">${esc(e.uf)}: ${fmt(piso(x, v, e.uf))}</div>`).join("")}</div>`).join(""); };
      el.querySelector("#enc-add")?.addEventListener("click", () => { const tb = el.querySelector("#enc-tab tbody"); tb.insertAdjacentHTML("beforeend", encLinha({ uf: "", pct: 0, obs: "" }, tb.children.length, "")); tb.lastElementChild.querySelector("input").focus(); });
      el.querySelector("#enc-tab").addEventListener("click", (e) => { const b = e.target.closest("[data-enc-rm]"); if (!b) return; b.closest("tr").remove(); simul(); });
      el.querySelector("#f-preco").addEventListener("input", simul); simul();
      const lerBal = () => { const f = el.querySelector("#f-bal"); const o = {}; Object.keys(BALANCO_PADRAO).forEach((k) => { const v = f.elements[k]?.value ?? ""; o[k] = typeof BALANCO_PADRAO[k] === "number" ? (+v || 0) : String(v).trim(); }); return o; };
      const mostrarIdx = () => { const v = lerBal(); const i = indices(v); const tem = i.AT > 0; const chip = (nome, val, bom) => `<div><div class="k">${nome}</div><strong style="color:${!tem || val == null ? "var(--muted)" : bom ? "var(--green)" : "var(--red)"}">${tem ? (val == null ? "∞" : fmtIdx(val)) : "—"}</strong></div>`;
        el.querySelector("#bal-idx").innerHTML = chip("Liquidez Geral (LG)", i.LG, i.LG == null || i.LG >= 1) + chip("Solvência Geral (SG)", i.SG, i.SG == null || i.SG >= 1) + chip("Liquidez Corrente (LC)", i.LC, i.LC == null || i.LC >= 1) + chip("Endividamento", i.GE, i.GE == null || i.GE <= 0.5) + `<div><div class="k">Patrimônio líquido</div><strong>${tem ? fmt(i.PL) : "—"}</strong></div>`; };
      el.querySelector("#f-bal").addEventListener("input", mostrarIdx); mostrarIdx();
      el.querySelector("#f-bal").addEventListener("submit", async (e) => { e.preventDefault(); if (!isAdmin()) return; await salvarBalanco(lerBal()); toast("Balanço salvo — as próximas declarações usam estes índices."); });
      el.querySelector("#f-preco").addEventListener("submit", async (e) => { e.preventDefault(); if (!isAdmin()) return; await salvarCfg(lerPreco(el)); toast("Parâmetros salvos."); });
      tabelas(el, r);
    };
    const tabelas = (el, r) => {
      const ro = !isAdmin();
      el.querySelector("#padroes").innerHTML = `<div class="table-wrap"><table><thead><tr><th style="width:190px">Família</th><th>Regra</th>${ro ? "" : "<th></th>"}</tr></thead><tbody>${r.padroes.map((p, i) => `<tr><td>${esc(FAMILIAS_TEC[p.familia]?.nome.split(" (")[0] || p.familia)}</td><td style="font-size:13px">${esc(p.regra)}</td>${ro ? "" : `<td><button class="icon-btn sm" data-act="ed-padrao" data-id="${i}">${icon("edit")}</button><button class="icon-btn sm danger" data-act="rm-padrao" data-id="${i}">${icon("trash")}</button></td>`}</tr>`).join("") || `<tr><td colspan="3" class="muted">Nenhuma regra</td></tr>`}</tbody></table></div>`;
      el.querySelector("#equivs").innerHTML = `<div class="table-wrap"><table><thead><tr><th>Termo no edital</th><th>Equivale a (na base RLUX)</th>${ro ? "" : "<th></th>"}</tr></thead><tbody>${r.equivalencias.map((q, i) => `<tr><td>${esc(q.termoEdital)}</td><td>${esc(q.termoBase)}</td>${ro ? "" : `<td><button class="icon-btn sm danger" data-act="rm-equiv" data-id="${i}">${icon("trash")}</button></td>`}</tr>`).join("") || `<tr><td colspan="3" class="muted">Nenhuma equivalência</td></tr>`}</tbody></table></div>`;
    };
    const salvarRegras = async (r) => { await store.setObj("config", "regrasIA", { ...r, _atualizado: new Date().toISOString() }); toast("Regras salvas."); };
    el.addEventListener("click", async (e) => { const b = e.target.closest("[data-act]"); if (!b || !isAdmin()) return; const r = JSON.parse(JSON.stringify(getRegras())); const i = +b.dataset.id;
      if (b.dataset.act === "add-padrao" || b.dataset.act === "ed-padrao") { const ed = b.dataset.act === "ed-padrao"; const atual = ed ? r.padroes[i] : { familia: "iluminacao", regra: "" };
        formModal({ titulo: ed ? "Editar regra" : "Nova regra", corpo: campo("Família", select("familia", Object.entries(FAMILIAS_TEC).map(([k, v]) => [k, v.nome]), atual.familia)) + campo("Regra (uma frase objetiva)", textarea("regra", atual.regra, 'rows="3" required')),
          async onSalvar(form) { const v = lerForm(form); if (!v.regra.trim()) throw new Error("Escreva a regra."); if (ed) r.padroes[i] = { familia: v.familia, regra: v.regra.trim() }; else r.padroes.push({ familia: v.familia, regra: v.regra.trim() }); await salvarRegras(r); closeModal(); } }); return; }
      if (b.dataset.act === "add-equiv") { formModal({ titulo: "Nova equivalência", corpo: linha(campo("Termo como aparece no edital", inputTxt("termoEdital", "", "required")), campo("Equivale a (termo da base RLUX)", inputTxt("termoBase", "", "required"))),
          async onSalvar(form) { const v = lerForm(form); if (!v.termoEdital.trim() || !v.termoBase.trim()) throw new Error("Preencha os dois termos."); r.equivalencias.push({ termoEdital: v.termoEdital.trim(), termoBase: v.termoBase.trim() }); await salvarRegras(r); closeModal(); } }); return; }
      if (b.dataset.act === "pr-salvar" || b.dataset.act === "pr-padrao") { const k = b.dataset.k; const ta = el.querySelector(`#pr-${k}`); const pd = await carregarPadrao();
        if (b.dataset.act === "pr-padrao") { ta.value = pd[k] || ""; }
        const txt = ta.value.trim(); const igual = txt === (pd[k] || "").trim();
        if (!igual && txt.length < 50) return toast("O prompt ficou curto demais.", "erro");
        const marcadores = k === "analise" ? ["{{familias}}"] : k === "casar" ? ["{{padroes}}"] : ["{{empresa}}"]; const faltando = marcadores.filter((m) => !txt.includes(m));
        if (!igual && faltando.length && !await confirmar(`O texto não contém ${faltando.join(", ")}: a IA não receberá essa parte. Salvar mesmo assim?`)) return;
        await store.setObj("config", "promptsIA", { ...prompts, [k]: igual ? "" : txt, _atualizado: new Date().toISOString() });
        const st = el.querySelector(`#pst-${k}`); if (st) { st.textContent = igual ? "padrão" : "editado"; st.className = `tag ${igual ? "tag-gray" : "tag-amber"}`; }
        toast(igual ? "Prompt restaurado ao padrão." : "Prompt salvo. Vale para as próximas análises."); return; }
      if (b.dataset.act === "rm-padrao") { const [rem] = r.padroes.splice(i, 1); if (rem?.fixa) r.removidas = [...new Set([...(r.removidas || []), rem.fixa])]; await salvarRegras(r); }
      if (b.dataset.act === "rm-equiv") { r.equivalencias.splice(i, 1); await salvarRegras(r); } });
    iniciarRegras(); iniciarPrompts(); iniciarPrecos(); const fR = () => { if (el.querySelector("#padroes")) { tabelas(el, getRegras()); painelCusto(el); } }; ouvintesR.add(fR); el._fR = fR;
    unsubC = onCfg(() => { if (document.activeElement?.form?.id !== "f-preco") desenhar(); });
    desenhar();
  },
  destroy() { unsubC?.(); unsubC = null; ouvintesR.clear(); },
};
const lerPreco = (el) => { const f = el.querySelector("#f-preco"); const n = (k) => parseFloat(f.elements[k].value) || 0;
  const encargosUF = [...el.querySelectorAll("#enc-tab tbody tr")].map((tr) => ({ uf: (tr.querySelector("[data-enc=uf]")?.value || "").trim().toUpperCase().slice(0, 2), pct: parseFloat(tr.querySelector("[data-enc=pct]")?.value) || 0, obs: (tr.querySelector("[data-enc=obs]")?.value || "").trim() })).filter((e) => /^[A-Z]{2}$/.test(e.uf));
  return { simples: n("simples"), lucroMin: n("lucroMin"), fretePct: n("fretePct"), freteMin: n("freteMin"), descontoRef: n("descontoRef"), custoValidadeDias: Math.round(n("custoValidadeDias")) || 90, lucroMinReq: n("lucroMinReq"), altaCustoReq: n("altaCustoReq"), folgaDesempate: Math.max(0, Math.round(n("folgaDesempate"))), encargosUF }; };
const encLinha = (e, i, ro) => `<tr><td><input class="input input-sm" data-enc="uf" value="${esc(e.uf || "")}" maxlength="2" placeholder="UF" style="width:56px;text-transform:uppercase" ${ro}></td><td><input class="input input-sm" type="number" step="0.01" data-enc="pct" value="${e.pct ?? ""}" style="width:90px" ${ro}></td><td><input class="input input-sm" data-enc="obs" value="${esc(e.obs || "")}" placeholder="ex.: ICMS na entrada" ${ro}></td>${ro ? "" : `<td><button type="button" class="icon-btn sm danger" data-enc-rm title="Remover">${icon("x")}</button></td>`}</tr>`;

const ETAPAS = { analise: "Análise do edital", correspondencia: "Correspondência", declaracoes: "Declarações", habilitacao: "Habilitação", recurso: "Recurso" };
function painelCusto(el) {
  const box = el.querySelector("#custo-ia"); if (!box) return;
  const usos = usosIA(); const hoje = hojeIso(), mes = hoje.slice(0, 7);
  const soma = (lst) => lst.reduce((a, u) => a + custoUso(u), 0);
  const dia = usos.filter((u) => dataLocal(u.em) === hoje), doMes = usos.filter((u) => dataLocal(u.em).slice(0, 7) === mes);
  const porEtapa = Object.keys(ETAPAS).map((k) => { const l = doMes.filter((u) => u.etapa === k); return { k, n: l.length, custo: soma(l), entrada: l.reduce((a, u) => a + (u.entrada || 0), 0), saida: l.reduce((a, u) => a + (u.saida || 0), 0) }; });
  const analisesMes = new Set(doMes.map((u) => u.analiseId)).size;
  const diasUteis = Math.max(1, new Set(doMes.map((u) => dataLocal(u.em))).size);
  const projecao = soma(doMes) / diasUteis * 22;
  box.innerHTML = `<div class="kpis" style="display:grid;grid-template-columns:repeat(3,1fr);gap:0;border-bottom:1px solid var(--border)">
      <div style="padding:12px 16px"><div class="muted" style="font-size:11px">Hoje</div><div style="font-size:18px;font-weight:700">${fmt(soma(dia))}</div><div class="muted" style="font-size:11px">${dia.length} chamada(s)</div></div>
      <div style="padding:12px 16px;border-left:1px solid var(--border)"><div class="muted" style="font-size:11px">Este mês</div><div style="font-size:18px;font-weight:700">${fmt(soma(doMes))}</div><div class="muted" style="font-size:11px">${analisesMes} edital(is) · ${analisesMes ? fmt(soma(doMes) / analisesMes) : "—"} por edital</div></div>
      <div style="padding:12px 16px;border-left:1px solid var(--border)"><div class="muted" style="font-size:11px">Projeção (22 dias úteis)</div><div style="font-size:18px;font-weight:700">${fmt(projecao)}</div><div class="muted" style="font-size:11px">no ritmo dos ${diasUteis} dia(s) com uso</div></div>
    </div>
    <div class="table-wrap"><table><thead><tr><th>Etapa (mês)</th><th class="num">Chamadas</th><th class="num">Tokens lidos</th><th class="num">Gerados</th><th class="num">Custo</th><th class="num">Média</th></tr></thead><tbody>
      ${porEtapa.map((e) => `<tr><td>${ETAPAS[e.k]}</td><td class="num">${e.n}</td><td class="num">${fmtNum(e.entrada)}</td><td class="num">${fmtNum(e.saida)}</td><td class="num">${fmt(e.custo)}</td><td class="num">${e.n ? fmt(e.custo / e.n) : "—"}</td></tr>`).join("")}
    </tbody></table></div>
    <p class="muted" style="font-size:11.5px;padding:8px 16px;margin:0">Texto gerado custa ~5× mais por token do que texto lido. Análises refeitas e declarações entram cada vez que são executadas.</p>`;
}
