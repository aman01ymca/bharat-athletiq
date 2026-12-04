import { createRequire } from "node:module";
import { dirname } from "node:path";
import { createWorker } from "tesseract.js";
import { z } from "zod";
import { validateResult } from "./record-schema.js";

const require = createRequire(import.meta.url);
const maxImageBytes = 3 * 1024 * 1024;
const reason = {
  matched: "The name on Masked Aadhaar, the athlete profile, and the result proof matched. The mark matched the extracted result.",
  no_id: "Masked Aadhaar was not supplied.",
  invalid_id: "The ID image could not be read as a PNG or JPEG.",
  unmasked_id: "Use a Masked Aadhaar image showing only the last four digits.",
  unreadable_id: "The Masked Aadhaar image could not be read clearly enough.",
  name_mismatch: "The name on Masked Aadhaar did not match the athlete profile.",
  no_proof: "No readable result proof was available for comparison.",
  proof_mismatch: "The name on the result proof did not match the athlete profile.",
  result_mismatch: "The submitted performance details differed from the result proof.",
  proof_incomplete: "The performance details could not be read reliably from the result proof.",
  unavailable: "The local name check could not finish.",
};
const characters = value => value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();

function finding(code) {
  return { status: code === "matched" ? "passed" : "not_verified", reason: reason[code], code };
}

export const athleteProfileSchema = z.strictObject({
  fullName: z.string().trim().min(2).max(150),
  dateOfBirth: z.iso.date(),
  gender: z.enum(["woman", "man", "non_binary", "self_described", "prefer_not_to_say"]),
  district: z.string().trim().min(1).max(120),
  state: z.string().trim().min(1).max(120),
  contact: z.string().trim().max(22).transform(value => value.replace(/[\s()-]/g, ""))
    .pipe(z.string().regex(/^(?:\+91)?[6-9]\d{9}$/, "Enter a valid Indian mobile number."))
    .transform(value => value.startsWith("+91") ? value : "+91" + value),
  guardianConsent: z.boolean(),
  consent: z.literal(true),
}).superRefine((profile, ctx) => {
  const today = new Date();
  const dob = new Date(profile.dateOfBirth + "T00:00:00Z");
  if (!Number.isFinite(dob.getTime()) || dob > today) {
    ctx.addIssue({ code: "custom", path: ["dateOfBirth"], message: "Enter a valid date of birth." });
    return;
  }
  if (ageInIndia(profile.dateOfBirth, today) < 18 && !profile.guardianConsent) {
    ctx.addIssue({ code: "custom", path: ["guardianConsent"], message: "A parent or guardian must consent for an athlete under 18." });
  }
});

export function ageInIndia(dateOfBirth, today = new Date()) {
  const date = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(today);
  const birthdayPending = date.slice(5) < dateOfBirth.slice(5);
  return Number(date.slice(0, 4)) - Number(dateOfBirth.slice(0, 4)) - Number(birthdayPending);
}

function dimensions(bytes, png) {
  if (png) return bytes.length >= 24 ? [bytes.readUInt32BE(16), bytes.readUInt32BE(20)] : [];
  for (let i = 2; i + 3 < bytes.length && bytes[i] === 255;) {
    const marker = bytes[++i];
    if (marker === 255) continue;
    if (marker === 0xda || marker === 0xd9) break;
    const length = bytes.readUInt16BE(i + 1);
    if (length < 2 || i + 1 + length > bytes.length) break;
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker) && length >= 7) {
      return [bytes.readUInt16BE(i + 6), bytes.readUInt16BE(i + 4)];
    }
    i += length + 1;
  }
  return [];
}

function readImage(encoded) {
  if (!/^[a-z0-9+/]+={0,2}$/i.test(encoded)) return null;
  const bytes = Buffer.from(encoded, "base64");
  const signature = bytes.subarray(0, 8).toString("hex");
  const png = signature === "89504e470d0a1a0a";
  const [width, height] = png || signature.startsWith("ffd8ff") ? dimensions(bytes, png) : [];
  if (bytes.length > maxImageBytes || !width || !height || width * height > 10_000_000) {
    bytes.fill(0);
    return null;
  }
  return bytes;
}

async function readAadhaarLocally(image) {
  const langPath = dirname(require.resolve("@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz"));
  let worker;
  let expired = false;
  let timer;
  let failWorker;
  const failed = new Promise((_resolve, reject) => { failWorker = reject; });
  const run = async () => {
    worker = await createWorker("eng", 1, { langPath, cacheMethod: "none", errorHandler: failWorker });
    if (expired) { await worker.terminate(); return null; }
    const { data } = await worker.recognize(image);
    return data.text;
  };
  try {
    return await Promise.race([run(), failed, new Promise((_resolve, reject) => {
      timer = setTimeout(() => { expired = true; reject(new Error("OCR timed out")); }, 12_000);
    })]);
  } finally {
    clearTimeout(timer);
    await worker?.terminate();
  }
}

export function verifyEvidence({ profile, fields, proof, aadhaarText }) {
  const text = aadhaarText.normalize("NFKC");
  if (/(?:\d[ \t-]*){12}/.test(text) || !/(?:[xX*•●][ \t-]*){8}\d[ \t-]*\d[ \t-]*\d[ \t-]*\d(?!\d)/.test(text)) {
    return finding("unmasked_id");
  }
  if (!/\b(?:aadhaar|government of india|unique identification authority)\b/i.test(text)) return finding("unreadable_id");
  const name = characters(profile.fullName);
  const lines = text.split(/\r?\n/).map(line => characters(line.replace(/^\s*name\s*[:.-]\s*/i, "")));
  if (!lines.includes(name)) return finding("name_mismatch");
  if (!proof?.athleteName) return finding("no_proof");
  if (characters(proof.athleteName) !== name) return finding("proof_mismatch");

  // Compare the source event and mark with the reviewed values without guessing missing source fields.
  const comparableFields = ["category", "ageGroup", "date", "meetName", "timing", "wind"];
  const comparison = { ...fields, event: proof.event, markRaw: proof.markRaw };
  for (const key of comparableFields) if (proof[key]) comparison[key] = proof[key];
  const read = validateResult(comparison);
  if (!read.record) return finding("proof_incomplete");
  const expected = validateResult(fields).record;
  if (!expected || read.record.event !== expected.event || Math.abs(read.record.mark - expected.mark) > 1e-8
    || comparableFields.some(key => proof[key] && (key === "meetName"
      ? characters(read.record.meetName) !== characters(expected.meetName) : read.record[key] !== expected[key]))) {
    return finding("result_mismatch");
  }
  return finding("matched");
}

export function createVerifierAgent(recognize = readAadhaarLocally) {
  let busy = false;
  return async ({ profile, fields, proof, aadhaarImage }) => {
    if (!aadhaarImage) return finding("no_id");
    if (busy) return finding("unavailable");
    const image = readImage(aadhaarImage);
    if (!image) return finding("invalid_id");
    busy = true;
    try {
      const aadhaarText = await recognize(image);
      if (!aadhaarText?.trim()) return finding("unreadable_id");
      return verifyEvidence({ profile, fields, proof, aadhaarText });
    } catch {
      return finding("unavailable");
    } finally {
      image.fill(0);
      busy = false;
    }
  };
}
