import { fileBase, fileStamp, renderMarkdown } from "./format.js";
import { renderTranscriptPdf } from "./pdf.js";
import { createZip } from "./zip.js";

export async function filesFor(transcripts, format, fontBytes) {
  const files = [];
  for (let index = 0; index < transcripts.length; index++) {
    const transcript = transcripts[index];
    const base = fileBase(transcript, index);
    if (format === "markdown" || format === "both") {
      files.push({ name: `${base}.md`, text: renderMarkdown(transcript) });
    }
    if (format === "json" || format === "both") {
      files.push({ name: `${base}.json`, text: `${JSON.stringify(transcript, null, 2)}\n` });
    }
    if (format === "pdf") {
      files.push({ name: `${base}.pdf`, data: await renderTranscriptPdf(transcript, fontBytes) });
    }
  }
  return files;
}

export function errorsFile(errors) {
  if (!errors?.length) return null;
  const lines = errors.map((error) => {
    const title = String(error.title || "").replace(/[\t\n\r]/g, " ");
    const message = String(error.message || "").replace(/[\t\n\r]/g, " ");
    return `${error.id}\t${title}\t${message}`;
  });
  return { name: "errors.txt", text: `${lines.join("\n")}\n` };
}

function indexText(site, transcripts, errors) {
  return `${JSON.stringify({
    source: site,
    exportedAt: transcripts[0]?.exportedAt || new Date().toISOString(),
    conversations: transcripts.map((transcript, index) => ({
      id: transcript.id,
      title: transcript.title,
      messageCount: transcript.messages.length,
      updatedAt: transcript.updatedAt,
      file: fileBase(transcript, index),
    })),
    errors: errors?.length ? errors : undefined,
  }, null, 2)}\n`;
}

function mimeFor(name) {
  if (name.endsWith(".md")) return "text/markdown;charset=utf-8";
  if (name.endsWith(".json")) return "application/json;charset=utf-8";
  if (name.endsWith(".pdf")) return "application/pdf";
  if (name.endsWith(".zip")) return "application/zip";
  return "text/plain;charset=utf-8";
}

export async function buildDownload(site, transcripts, format, errors = [], date = new Date(), fontBytes = null) {
  const files = await filesFor(transcripts, format, fontBytes);
  const errFile = errorsFile(errors);
  if (errFile) files.push(errFile);
  if (files.length === 0) return [];
  if (files.length === 1) {
    const file = files[0];
    if (file.data) return [{ filename: file.name, mime: mimeFor(file.name), bytes: file.data }];
    return [{ filename: file.name, mime: mimeFor(file.name), text: file.text }];
  }
  const zipped = [{ name: "index.json", text: indexText(site, transcripts, errors) }, ...files];
  return [{
    filename: `${site}-sessions-${fileStamp(date)}.zip`,
    mime: "application/zip",
    bytes: createZip(zipped, date),
  }];
}
