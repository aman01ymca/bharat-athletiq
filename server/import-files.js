import ExcelJS from "exceljs";
import { parse } from "csv-parse/sync";
import { extname } from "node:path";
import { draftFields, fieldKeys, inputFields, maxRows } from "./record-schema.js";

const aliases = {
  athleteName: ["athlete", "name", "athlete name", "full name", "participant", "competitor", "player name"],
  athleteReference: ["athlete id", "athlete reference", "registration id", "registration number", "federation id"],
  event: ["event", "discipline", "event name", "sport event"],
  category: ["category", "competition category", "gender", "sex", "division"],
  ageGroup: ["age group", "age category", "age bracket", "ageclass"],
  district: ["district", "home district", "athlete district", "represented district"],
  state: ["state", "home state", "athlete state", "represented state"],
  meetName: ["meet", "competition", "meet name", "competition name", "tournament", "championship"],
  date: ["date", "result date", "meet date", "performance date", "competition date"],
  markRaw: ["mark", "time", "marks", "result", "performance", "distance", "timing s", "time s", "time seconds", "distance m", "result sec"],
  markUnit: ["unit", "result unit", "mark unit", "time unit"],
  timing: ["timing method", "timing type", "timing system", "timing"],
  wind: ["wind", "wind reading", "wind m s", "wind speed"],
};
const headerKey = value => String(value ?? "").normalize("NFKC").toLowerCase().replace(/[^a-z0-9]/g, "");
const headers = new Map(Object.entries(aliases).flatMap(([key, labels]) => [key, ...labels].map(label => [headerKey(label), key])));
const documentTypes = {
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".tif": "image/tiff",
  ".tiff": "image/tiff",
};

export function uploadKind(filename, bytes) {
  const extension = extname(filename).toLowerCase();
  const hex = bytes.subarray(0, 8).toString("hex");
  if (extension === ".csv" && !bytes.includes(0)) return { format: "csv", mime: "text/csv" };
  if (extension === ".xlsx" && hex.startsWith("504b0304")) {
    return { format: "xlsx", mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" };
  }
  const mime = documentTypes[extension];
  const matchesSignature = {
    "application/pdf": hex.startsWith("255044462d"),
    "image/png": hex === "89504e470d0a1a0a",
    "image/jpeg": hex.startsWith("ffd8ff"),
    "image/tiff": hex.startsWith("49492a00") || hex.startsWith("4d4d002a"),
  };
  return mime && matchesSignature[mime] ? { format: "document", mime } : null;
}

function cellText(value) {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.toISOString().slice(0, 10) : "";
  if (typeof value !== "object" || value === null) return value;
  if ("result" in value) return cellText(value.result);
  if (Array.isArray(value.richText)) return value.richText.map(part => part.text).join("");
  return typeof value.text === "string" ? value.text : "";
}

function mapRows(input, sheet) {
  const candidates = input.slice(0, 20).map(({ cells }, index) => {
    const fields = cells.map(value => headers.get(headerKey(value)));
    const used = new Set(fields.filter(Boolean));
    return { index, fields, score: used.has("athleteName") || used.has("markRaw") ? used.size : 0 };
  });
  const header = candidates.sort((a, b) => b.score - a.score)[0];
  if (!header || header.score < 2) return [];

  return input.slice(header.index + 1).flatMap(({ cells, number }) => {
    const values = {};
    header.fields.forEach((key, index) => {
      if (key && !values[key] && cells[index] != null) values[key] = cells[index];
    });
    if (values.markUnit && /^[\d:.,]+$/.test(String(values.markRaw ?? "").trim())) {
      values.markRaw = String(values.markRaw).trim() + " " + values.markUnit;
    }
    const fields = draftFields(values);
    return fields.athleteName || fields.markRaw
      ? [{ fields, location: (sheet ? sheet + " · " : "") + "row " + number }]
      : [];
  });
}

export async function importTabular(format, bytes) {
  let drafts;
  if (format === "csv") {
    const entries = parse(bytes, { bom: true, skip_empty_lines: true, relax_column_count: true, info: true, max_record_size: 20000 });
    drafts = mapRows(entries.map(entry => ({ cells: entry.record, number: entry.info.lines })));
  } else {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(bytes);
    drafts = workbook.worksheets.flatMap(sheet => {
      const rows = [];
      sheet.eachRow((row, number) => rows.push({ cells: row.values.slice(1, 101).map(cellText), number }));
      return mapRows(rows, sheet.name);
    });
  }

  if (drafts.length > maxRows) throw new Error("Split the results into files with at most " + maxRows + " performance rows each.");
  return drafts;
}

const extractionSchema = {
  type: "object",
  properties: {
    performances: {
      type: "array",
      description: "One item per recorded track and field result. Use only values explicitly present in the source. Leave unknown values blank and never use the venue as athlete geography.",
      items: {
        type: "object",
        properties: Object.fromEntries(Object.entries(inputFields).map(([key, description]) => [key, { type: "string", description }])),
      },
    },
  },
};

const documentApi = "https://api.sarvam.ai/doc-ai/v1/job/";
async function sarvamRequest(apiKey, path, options = {}) {
  const response = await fetch(documentApi + path, {
    ...options,
    headers: { "api-subscription-key": apiKey, ...options.headers },
    signal: AbortSignal.timeout(25_000),
  });
  if (!response.ok) {
    const status = response.status;
    const error = new Error("Document extraction returned HTTP " + status + ".");
    error.status = status;
    throw error;
  }
  return response.json();
}

export async function startExtraction(apiKey, job, bytes, mime, language) {
  const form = new FormData();
  form.set("file", new Blob([bytes], { type: mime }), job.filename);
  form.set("schema", JSON.stringify(extractionSchema));
  form.set("output_format", "json");
  form.set("language", language);
  const payload = await sarvamRequest(apiKey, "extract", {
    method: "POST", body: form, headers: { "Idempotency-Key": job.id },
  });
  if (typeof payload.job_id !== "string" || !payload.job_id) throw new Error("Document extraction did not provide a job ID.");
  return payload.job_id;
}

export async function readExtraction(apiKey, providerId) {
  const path = encodeURIComponent(providerId);
  const status = await sarvamRequest(apiKey, path + "/status");
  if (["failed", "rejected", "cancelled", "expired"].includes(status.status)) {
    return { drafts: [], warning: "Document extraction could not read this upload. You can enter a result from the original." };
  }
  if (!["completed", "partially_completed"].includes(status.status)) return null;
  let output;
  try {
    output = await sarvamRequest(apiKey, path + "/results");
  } catch (error) {
    if (error.status === 409) return null;
    throw error;
  }
  const results = Array.isArray(output.result?.performances) ? output.result.performances : [];
  const drafts = results.slice(0, maxRows).map((row, index) => {
    const annotations = output.annotations?.performances?.[index];
    const markSources = annotations?.markRaw?.sources ?? [];
    const locations = [...new Set(markSources.map(source => source.page_num).filter(Number.isInteger))];
    const lowConfidence = fieldKeys.filter(key => typeof annotations?.[key]?.confidence === "number" && annotations[key].confidence < 0.8);
    return {
      fields: draftFields(row),
      location: locations.length ? "Page " + locations.join(", ") : "Extracted item " + (index + 1),
      lowConfidence,
    };
  }).filter(draft => Object.values(draft.fields).some(Boolean));
  const warning = results.length > maxRows ? "Only the first " + maxRows + " results were drafted. Split this file to review the remaining results."
    : status.status === "partially_completed" ? "Some pages could not be read. Check the source for missing results." : null;
  return { drafts, warning };
}
