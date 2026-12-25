import { randomUUID } from "node:crypto";
import path from "node:path";
import { getDocumentProxy } from "unpdf";
import { sanitizeDisplayFileName, sniffImageMime } from "./attachments.js";
import { spruceExtensions, type SpruceFile } from "../shared/spruce.js";

export type Upload = SpruceFile & { bytes: Buffer; excerpt: string };
const imageTypes: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
};
const maxChars = 12000;

async function pdfText(bytes: Buffer) {
  const doc = await getDocumentProxy(new Uint8Array(bytes), {
    isEvalSupported: false,
  });
  try {
    let text = "";
    for (let page = 1; page <= Math.min(60, doc.numPages); page++) {
      const data = await (await doc.getPage(page)).getTextContent();
      text +=
        data.items
          .map((item: object) => ("str" in item ? item.str : ""))
          .join(" ") + "\n";
      if (text.length > maxChars) break;
    }
    return {
      text,
      note: !text.trim()
        ? "No searchable text · OCR unavailable"
        : doc.numPages > 60 || text.length > maxChars
          ? "Excerpt only"
          : "",
    };
  } finally {
    await doc.destroy();
  }
}

export async function prepareUpload(
  file: Express.Multer.File,
): Promise<Upload> {
  const bytes = file.buffer;
  const decoded = Buffer.from(file.originalname, "latin1").toString("utf8");
  const name = sanitizeDisplayFileName(
    decoded.includes("�") ? file.originalname : decoded,
  );
  const ext = path.extname(name).slice(1).toLowerCase();
  if (!bytes.length || !spruceExtensions.includes(ext) || name.length > 240)
    throw Error(
      "Choose a nonempty image, PDF or UTF-8 text file with a shorter filename.",
    );
  let mime = "text/plain",
    text = "",
    note = "";
  if (imageTypes[ext]) {
    mime = imageTypes[ext];
    if (sniffImageMime(bytes) !== mime)
      throw Error(name + " does not match its image format. Export it again.");
  } else if (ext === "pdf") {
    mime = "application/pdf";
    try {
      if (!bytes.subarray(0, 5).equals(Buffer.from("%PDF-"))) throw Error();
      ({ text, note } = await pdfText(bytes));
    } catch {
      throw Error("Cannot read " + name + ". Try an unlocked PDF.");
    }
  } else {
    try {
      text = new TextDecoder("utf8", { fatal: true }).decode(bytes);
      if (text.includes("\0")) throw Error();
    } catch {
      throw Error("Save " + name + " as UTF-8 text and try again.");
    }
    if (text.length > maxChars) note = "Excerpt only";
  }
  return {
    id: randomUUID(),
    name,
    mime,
    size: bytes.length,
    bytes,
    note,
    excerpt: text.slice(0, maxChars),
  };
}
