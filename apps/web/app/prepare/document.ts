import { Unzip, UnzipInflate } from "fflate";
import { notesLimit } from "../../../../packages/contracts/worship";
const error = "Could not read the document. Try saving it as DOCX or paste the sermon text.";
const xmlLimit = 8 * 1024 * 1024;
function bodyXml(bytes: Uint8Array, path: string) {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let length = 0,
    found = false,
    complete = false,
    text = "";
  const archive = new Unzip((entry) => {
    if (entry.name !== path) return;
    if (found || (entry.originalSize ?? 0) > xmlLimit) throw Error(error);
    found = true;
    entry.ondata = (err, data, end) => {
      length += data.length;
      if (err || length > xmlLimit) throw Error(error);
      text += decoder.decode(data, { stream: !end });
      complete = end;
    };
    entry.start();
  });
  archive.register(UnzipInflate);
  for (let i = 0; i < bytes.length && !complete; i += 4096)
    archive.push(bytes.subarray(i, i + 4096), i + 4096 >= bytes.length);
  if (!complete || /<!DOCTYPE|<!ENTITY/i.test(text)) throw Error(error);
  return text;
}
function office(bytes: Uint8Array, word: boolean) {
  const xml = bodyXml(bytes, word ? "word/document.xml" : "content.xml");
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  if (doc.querySelector("parsererror")) throw Error(error);
  const paragraphs: string[] = [];
  const body = doc.getElementsByTagNameNS("*", word ? "body" : "text")[0];
  if (!body) throw Error(error);
  function visit(el: Element, depth: number) {
    if (depth > 128) throw Error(error);
    const name = el.localName;
    if (
      [
        "del",
        "moveFrom",
        "annotation",
        "tracked-changes",
        "comment",
        "instrText",
        "delText",
        "script",
      ].includes(name)
    )
      return;
    if (word && name === "r" && el.getElementsByTagNameNS("*", "vanish").length) return;
    if (name === "tab" || name === "s") paragraphs.push(" ");
    if (name === "br" || name === "line-break") paragraphs.push("\n");
    for (const node of el.childNodes) {
      if (node instanceof Element) visit(node, depth + 1);
      else if (node.nodeType === Node.TEXT_NODE && (!word || name === "t"))
        paragraphs.push(node.textContent ?? "");
    }
    if (name === "p" || name === "h") paragraphs.push("\n");
  }
  visit(body, 0);
  return paragraphs.join("");
}
async function pdf(bytes: Uint8Array) {
  const lib = await import("pdfjs-dist");
  lib.GlobalWorkerOptions.workerSrc = new URL(
    "pdfjs-dist/build/pdf.worker.min.mjs",
    import.meta.url,
  ).toString();
  const task = lib.getDocument({
    data: bytes,
    useWorkerFetch: false,
    disableFontFace: true,
    useWasm: false,
    useSystemFonts: false,
    enableXfa: false,
  });
  try {
    const doc = await task.promise;
    if (doc.numPages > 150) throw Error(error);
    let text = "";
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      for (const item of content.items) if ("str" in item) text += item.str + (item.hasEOL ? "\n" : " ");
      text += "\n";
      page.cleanup();
      if (text.length > notesLimit * 2) throw Error(error);
    }
    return text;
  } finally {
    await task.destroy();
  }
}
export async function readDocument(file: File) {
  if (file.size > 15 * 1024 * 1024) throw Error("Choose a document smaller than 15 MB.");
  const ext = file.name.split(".").pop()?.toLowerCase();
  if (!ext || !["docx", "odt", "pdf", "txt", "md"].includes(ext))
    throw Error("Choose a DOCX, PDF, ODT, TXT or Markdown document.");
  let text = "";
  try {
    const data = new Uint8Array(await file.arrayBuffer());
    if (ext === "pdf") text = await pdf(data);
    else if (ext === "docx" || ext === "odt") text = office(data, ext === "docx");
    else text = new TextDecoder("utf-8", { fatal: true }).decode(data);
  } catch {
    throw Error(error);
  }
  text = text
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t\u00a0]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (!text || text.includes("\0"))
    throw Error("No readable text found. Use a text-based document or paste the notes.");
  if (text.length > notesLimit)
    throw Error("The document exceeds 120,000 characters. Import a shorter version.");
  return text;
}
