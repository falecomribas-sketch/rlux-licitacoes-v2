// Kit de habilitação: junta os anexos dos Documentos de habilitação num ZIP ou num PDF único (capa + índice + cabeçalho por documento).
// Chamada: gerarKitDocumentos({ formato: "zip" | "pdf", ids: [...], capa: true }) → { url, nome, tamanho, avisos[] }
const { HttpsError } = require("firebase-functions/v2/https");
const admin = require("firebase-admin");
const archiver = require("archiver");
const { PDFDocument, StandardFonts, rgb } = require("pdf-lib");
const crypto = require("crypto"); const fs = require("fs"); const os = require("os"); const path = require("path");

const CAT = { juridica: "Jurídica", fiscal: "Fiscal / trabalhista", tecnica: "Técnica", economica: "Econ.-financeira", pessoas: "Pessoas / sócios", outros: "Outros" };
const fmtD = (iso) => (iso && /^\d{4}-\d{2}-\d{2}/.test(iso) ? iso.slice(0, 10).split("-").reverse().join("/") : iso || "—");
// Helvetica (WinAnsi) não tem todos os caracteres: troca o que não dá para desenhar
const seguro = (t) => String(t || "").normalize("NFC").replace(/[–—]/g, "-").replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[^\x20-\x7E\xA0-\xFF]/g, "?");
const limpo = (t) => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\w.\-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60);
const A4 = [595.28, 841.89];

// Caminho do arquivo no bucket a partir do registro (path salvo ou URL de download)
function caminhoDe(anexo) {
  if (anexo?.path) return anexo.path;
  const m = /\/o\/([^?]+)/.exec(anexo?.url || ""); return m ? decodeURIComponent(m[1]) : null;
}

async function baixar(bucket, anexo) {
  const p = caminhoDe(anexo); if (!p) throw new Error("anexo sem caminho");
  const [buf] = await bucket.file(p).download(); return buf;
}

// Publica o arquivo em kits/<uid>/… com token de download e devolve a URL
async function publicar(bucket, uid, nome, caminhoLocal, contentType) {
  const token = crypto.randomUUID(); const dest = `kits/${uid}/${Date.now()}_${nome}`;
  await bucket.upload(caminhoLocal, { destination: dest, metadata: { contentType, metadata: { firebaseStorageDownloadTokens: token } } });
  // limpeza: kits do mesmo usuário com mais de 2 dias
  try { const [arqs] = await bucket.getFiles({ prefix: `kits/${uid}/` }); const lim = Date.now() - 2 * 864e5;
    await Promise.all(arqs.filter((f) => +(f.name.split("/").pop().split("_")[0]) < lim).map((f) => f.delete().catch(() => {}))); } catch {}
  return `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodeURIComponent(dest)}?alt=media&token=${token}`;
}

const tipoDe = (anexo) => { const t = (anexo?.tipo || "").toLowerCase(), n = (anexo?.nome || "").toLowerCase(); if (t.includes("pdf") || n.endsWith(".pdf")) return "pdf"; if (t.includes("jpeg") || t.includes("jpg") || /\.jpe?g$/.test(n)) return "jpg"; if (t.includes("png") || n.endsWith(".png")) return "png"; return "outro"; };

async function gerarKit(req, servicos = {}) {
  if (!req.auth) throw new HttpsError("unauthenticated", "Faça login para gerar o kit.");
  const { formato = "pdf", ids = [], capa = true } = req.data || {};
  if (!Array.isArray(ids) || !ids.length) throw new HttpsError("invalid-argument", "Nenhum documento selecionado.");
  const db = servicos.db || admin.firestore(); const bucket = servicos.bucket || admin.storage().bucket();
  const snaps = await Promise.all(ids.slice(0, 60).map((id) => db.collection("documentos").doc(String(id)).get()));
  const docs = snaps.filter((s) => s.exists).map((s) => ({ id: s.id, ...s.data() })).filter((d) => d.anexo?.url);
  if (!docs.length) throw new HttpsError("not-found", "Os documentos selecionados não têm anexo.");
  const avisos = []; const hoje = new Date().toISOString().slice(0, 10); const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kit-")); const uid = req.auth.uid;
  const nomeBase = `RLUX_habilitacao_${hoje}`;

  if (formato === "zip") {
    const saida = path.join(tmp, nomeBase + ".zip");
    await new Promise(async (res, rej) => {
      const out = fs.createWriteStream(saida); const zip = archiver("zip", { zlib: { level: 6 } });
      out.on("close", res); zip.on("error", rej); zip.pipe(out);
      for (let i = 0; i < docs.length; i++) { const d = docs[i];
        try { const buf = await baixar(bucket, d.anexo); const ext = path.extname(d.anexo.nome || "") || (tipoDe(d.anexo) === "pdf" ? ".pdf" : ""); zip.append(buf, { name: `${String(i + 1).padStart(2, "0")}_${limpo(d.nome)}${ext}` }); }
        catch (e) { avisos.push(`${d.nome}: não foi possível ler o anexo`); } }
      zip.finalize();
    });
    const url = await publicar(bucket, uid, nomeBase + ".zip", saida, "application/zip");
    const tamanho = fs.statSync(saida).size; fs.rmSync(tmp, { recursive: true, force: true });
    return { url, nome: nomeBase + ".zip", tamanho, avisos };
  }

  // ---- PDF único ----
  const out = await PDFDocument.create(); const fonte = await out.embedFont(StandardFonts.Helvetica); const negrito = await out.embedFont(StandardFonts.HelveticaBold);
  const partes = [];
  for (const d of docs) {
    const tipo = tipoDe(d.anexo);
    if (tipo === "outro") { avisos.push(`${d.nome}: arquivo ${path.extname(d.anexo.nome || "") || "não PDF/imagem"} não entra no PDF único`); continue; }
    try {
      const buf = await baixar(bucket, d.anexo);
      if (tipo === "pdf") { const src = await PDFDocument.load(buf, { ignoreEncryption: true }); partes.push({ d, src, paginas: src.getPageCount() }); }
      else { const img = tipo === "jpg" ? await out.embedJpg(buf) : await out.embedPng(buf); partes.push({ d, img, paginas: 1 }); }
    } catch (e) { avisos.push(`${d.nome}: não foi possível abrir o anexo (${/encrypt/i.test(e.message) ? "PDF protegido" : "arquivo inválido"})`); }
  }
  if (!partes.length) throw new HttpsError("failed-precondition", "Nenhum anexo pôde ser incluído no PDF." + (avisos.length ? " " + avisos.join("; ") : ""));

  // capa + índice (páginas próprias; numeração do índice considera as páginas da capa)
  const linhasIdx = partes.length; const porPagina = 28; const pagsCapa = capa ? Math.max(1, Math.ceil((linhasIdx + 2) / porPagina)) : 0;
  let pag = pagsCapa + 1; const indice = partes.map((p) => { const ini = pag; pag += p.paginas; return { ...p, ini }; });
  if (capa) {
    let y = 0, page = null; const nova = () => { page = out.addPage(A4); y = A4[1] - 60; return page; };
    nova();
    page.drawRectangle({ x: 0, y: A4[1] - 28, width: A4[0], height: 28, color: rgb(0.10, 0.11, 0.14) }); page.drawRectangle({ x: 0, y: A4[1] - 30, width: A4[0], height: 2, color: rgb(0.81, 0, 0) });
    page.drawText("RLUX ILUMINACAO LTDA - CNPJ 23.535.805/0001-35", { x: 36, y: A4[1] - 19, size: 9, font: negrito, color: rgb(1, 1, 1) });
    page.drawText(seguro("Documentos de habilitação"), { x: 36, y, size: 18, font: negrito, color: rgb(0.10, 0.11, 0.14) }); y -= 18;
    page.drawText(seguro(`Kit gerado em ${fmtD(hoje)} · ${partes.length} documento(s)`), { x: 36, y, size: 9.5, font: fonte, color: rgb(0.45, 0.47, 0.52) }); y -= 26;
    const cab = () => { page.drawText("#", { x: 36, y, size: 8, font: negrito }); page.drawText("DOCUMENTO", { x: 54, y, size: 8, font: negrito }); page.drawText("NUMERO", { x: 300, y, size: 8, font: negrito }); page.drawText("EMISSAO", { x: 400, y, size: 8, font: negrito }); page.drawText("VALIDADE", { x: 460, y, size: 8, font: negrito }); page.drawText("PAG.", { x: 530, y, size: 8, font: negrito }); y -= 6; page.drawLine({ start: { x: 36, y }, end: { x: A4[0] - 36, y }, thickness: .6, color: rgb(0.10, 0.11, 0.14) }); y -= 12; };
    cab();
    indice.forEach((p, i) => {
      if (y < 60) { nova(); cab(); }
      const nome = seguro(p.d.nome).slice(0, 58); const num = seguro(p.d.numero || "").slice(0, 18);
      page.drawText(String(i + 1), { x: 36, y, size: 8.5, font: fonte }); page.drawText(nome, { x: 54, y, size: 8.5, font: fonte }); page.drawText(num, { x: 300, y, size: 8, font: fonte, color: rgb(0.3, 0.3, 0.3) });
      page.drawText(fmtD(p.d.emissao), { x: 400, y, size: 8.5, font: fonte }); page.drawText(p.d.semValidade || !p.d.validade ? "-" : fmtD(p.d.validade), { x: 460, y, size: 8.5, font: fonte, color: p.d.validade && p.d.validade < hoje ? rgb(0.78, 0.21, 0.17) : rgb(0, 0, 0) }); page.drawText(String(p.ini), { x: 530, y, size: 8.5, font: fonte });
      page.drawText(seguro(CAT[p.d.categoria] || ""), { x: 54, y: y - 9, size: 7, font: fonte, color: rgb(0.5, 0.5, 0.5) }); y -= 22;
    });
    if (avisos.length) { y -= 6; page.drawText(seguro("Não incluídos: " + avisos.join("; ")).slice(0, 180), { x: 36, y: Math.max(36, y), size: 7.5, font: fonte, color: rgb(0.78, 0.21, 0.17) }); }
  }
  // documentos
  let n = 0; const total = pag - 1;
  for (let i = 0; i < indice.length; i++) { const p = indice[i]; const rotulo = seguro(`${i + 1}. ${p.d.nome}${p.d.numero ? ` · nº ${p.d.numero}` : ""}${p.d.validade && !p.d.semValidade ? ` · validade ${fmtD(p.d.validade)}` : ""}`).slice(0, 120);
    if (p.src) { const pages = await out.copyPages(p.src, p.src.getPageIndices()); pages.forEach((pg) => { out.addPage(pg); n++; const { width, height } = pg.getSize(); pg.drawText(rotulo, { x: 18, y: height - 12, size: 6.5, font: fonte, color: rgb(0.45, 0.47, 0.52) }); pg.drawText(`${pagsCapa + n}/${total}`, { x: width - 40, y: height - 12, size: 6.5, font: fonte, color: rgb(0.45, 0.47, 0.52) }); }); }
    else { const pg = out.addPage(A4); n++; const esc = Math.min((A4[0] - 56) / p.img.width, (A4[1] - 80) / p.img.height, 1.5); const w = p.img.width * esc, hh = p.img.height * esc;
      pg.drawImage(p.img, { x: (A4[0] - w) / 2, y: (A4[1] - 40 - hh) / 2 + 10, width: w, height: hh }); pg.drawText(rotulo, { x: 18, y: A4[1] - 12, size: 6.5, font: fonte, color: rgb(0.45, 0.47, 0.52) }); pg.drawText(`${pagsCapa + n}/${total}`, { x: A4[0] - 40, y: A4[1] - 12, size: 6.5, font: fonte, color: rgb(0.45, 0.47, 0.52) }); }
  }
  out.setTitle(seguro("Documentos de habilitação - RLUX")); out.setAuthor("RLUX Iluminacao");
  const bytes = await out.save({ useObjectStreams: true }); const saida = path.join(tmp, nomeBase + ".pdf"); fs.writeFileSync(saida, bytes);
  const url = await publicar(bucket, uid, nomeBase + ".pdf", saida, "application/pdf"); const tamanho = bytes.length; fs.rmSync(tmp, { recursive: true, force: true });
  return { url, nome: nomeBase + ".pdf", tamanho, paginas: total, avisos };
}

module.exports = { gerarKit };
