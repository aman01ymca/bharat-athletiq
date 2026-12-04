import assert from "node:assert/strict";
import { test } from "node:test";
import ExcelJS from "exceljs";
import { buildCatalog } from "./catalog.js";
import { importTabular, readExtraction, startExtraction, uploadKind } from "./import-files.js";
import { openIntakeStore } from "./intake-store.js";
import { validateResult } from "./record-schema.js";
import { parseSampleQuery, retrieveAthletes } from "./search.js";

const headings = ["Participant", "Event", "Gender", "Age group", "Home district", "State", "Competition", "Date", "Time"];
const values = ["Fictional Intake Runner", "800m", "Girls", "Under 20", "Coimbatore", "Tamil Nadu", "Example Athletics Meet", "07/09/2026", "2:21.56"];
const csv = Buffer.from(headings.join(",") + "\n" + values.join(",") + "\n");

test("CSV aliases and XLSX sheet rows normalize to the same schema", async () => {
  const [csvDraft] = await importTabular("csv", csv);
  assert.equal(csvDraft.location, "row 2");
  const { record } = validateResult(csvDraft.fields);
  assert.equal(record.mark, 141.56);
  assert.equal(record.date, "2026-09-07");
  assert.equal(record.category, "Women");
  assert.equal(record.markRaw, "2:21.56");
  assert.equal(record.verification, "reported");
  assert.ok(validateResult({ ...csvDraft.fields, markRaw: "141 m" }).errors.markRaw);
  assert.ok(validateResult({ ...csvDraft.fields, date: "31/02/2026" }).errors.date);
  const wrongUnit = Buffer.from(headings.join(",") + ",Unit\n" + values.slice(0, -1).join(",") + ",141.56,metres\n");
  assert.ok(validateResult((await importTabular("csv", wrongUnit))[0].fields).errors.markRaw);

  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Finals");
  sheet.addRow(["Example meet"]);
  sheet.addRow(headings);
  sheet.addRow(values);
  const bytes = Buffer.from(await workbook.xlsx.writeBuffer());
  assert.equal(uploadKind("meet.xlsx", bytes).format, "xlsx");
  const [xlsxDraft] = await importTabular("xlsx", bytes);
  assert.deepEqual(xlsxDraft.fields, csvDraft.fields);
  assert.equal(xlsxDraft.location, "Finals · row 3");
});

test("a review publishes once and only confirmed rows reach the scout tool", async t => {
  const store = openIntakeStore(":memory:");
  t.after(() => store.close());
  const create = () => store.create({ name: "meet.csv", role: "organizer", kind: "csv", bytes: csv });
  const job = create();
  assert.equal(create().id, job.id);
  const drafts = await importTabular("csv", csv);
  store.saveDrafts(job.id, drafts, null);
  const request = {
    query: "U20 women 800 m in Coimbatore under 145 seconds",
    filters: { event: "", age: "", category: "", district: "", status: "" },
  };
  const search = () => {
    const catalog = buildCatalog(store.list());
    return retrieveAthletes(request, parseSampleQuery(request.query, catalog), null, catalog).hits;
  };
  assert.deepEqual(search(), []);
  const { record } = validateResult(drafts[0].fields);
  assert.equal(store.publish(job.id, [{ index: 0, record }]).published_count, 1);
  assert.equal(store.publish(job.id, [{ index: 0, record }]).published_count, 1);
  const [hit] = search();
  assert.equal(hit.mark, 141.56);
  assert.equal(hit.evidence.location, "row 2");
  assert.equal(hit.evidence.sourceName, "Example Athletics Meet");
  assert.equal(hit.evidence.verified, false);
});

test("document extraction retains page provenance and flags uncertain fields", async t => {
  const pdf = Buffer.from("%PDF-1.4");
  const png = Buffer.from("89504e470d0a1a0a", "hex");
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push(String(url));
    if (options.method === "POST") {
      assert.equal(options.headers["Idempotency-Key"], "fixture-job");
      assert.equal(options.body.get("file").type, "application/pdf");
      const schema = JSON.parse(options.body.get("schema"));
      assert.equal(schema.properties.performances.items.properties.markRaw.type, "string");
      return Response.json({ job_id: "doc-job" });
    }
    return String(url).endsWith("/status") ? Response.json({ status: "completed" }) : Response.json({
      result: { performances: [{ athleteName: "Fictional Athlete", markRaw: "12.04 s" }] },
      annotations: { performances: [{ markRaw: { confidence: 0.7, sources: [{ page_num: 2 }] } }] },
    });
  });
  assert.equal(uploadKind("scan.pdf", pdf).format, "document");
  assert.equal(uploadKind("screen.png", png).mime, "image/png");
  assert.equal(uploadKind("mismatch.pdf", png), null);
  const id = await startExtraction("fixture-key", { id: "fixture-job", filename: "scan.pdf" }, pdf, "application/pdf", "en-IN");
  const result = await readExtraction("fixture-key", id);
  assert.equal(calls.length, 3);
  assert.equal(result.drafts[0].location, "Page 2");
  assert.deepEqual(result.drafts[0].lowConfidence, ["markRaw"]);
  assert.equal(result.drafts[0].fields.state, "");
});
