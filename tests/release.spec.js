import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import express from "express";
import { createScoutApi } from "../server/api.js";

let site;
let origin;
let server;
const emptyFilters = { event: "", age: "", category: "", district: "", status: "" };
const noMatch = "No athletes match your search";
const contact = "+919000000000";
const dateOfBirth = "2007-01-01";

test.beforeAll(async () => {
  site = createScoutApi({ BHARAT_INTAKE_DB_PATH: ":memory:" });
  site.use(express.static(fileURLToPath(new URL("../dist/", import.meta.url))));
  site.get(["/athlete", "/scout"], (_req, res) => res.sendFile(fileURLToPath(new URL("../dist/index.html", import.meta.url))));
  server = site.listen(0, "127.0.0.1");
  await once(server, "listening");
  origin = "http://127.0.0.1:" + server.address().port;
});

test.afterAll(async () => {
  if (server?.listening) await new Promise(resolve => server.close(resolve));
  site?.locals.closeIntakeStore();
});

async function scout(page, query) {
  await page.getByRole("textbox", { name: "Message the scout assistant" }).fill(query);
  await page.getByRole("button", { name: "Send" }).click();
}

async function searchApi(request, query, overrides) {
  const response = await request.post(origin + "/api/scout/search", {
    data: { query, filters: { ...emptyFilters, ...overrides } },
  });
  expect(response.ok()).toBeTruthy();
  return response.json();
}

function resultList(page) {
  return page.getByRole("list", { name: "Ranked athlete matches" });
}

function csvFixture(name) {
  return {
    name: "synthetic-finals.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("Participant,Event,Gender,Age group,Home district,State,Competition,Date,Time\n" +
      name + ",800m,Women,U20,Coimbatore,Tamil Nadu,Fictional Finals,07/09/2026,2:21.56\n"),
  };
}

test("Role entry keeps athlete submissions separate from scouting", async ({ page }) => {
  await page.goto(origin);
  await page.getByRole("link", { name: /^Athlete/ }).click();
  await expect(page).toHaveURL(/\/athlete$/);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Performance proof" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Scout workspace" })).toHaveCount(0);
  await page.getByRole("link", { name: "Choose workspace" }).click();
  await page.getByRole("link", { name: /Scout \/ Meet organizer/ }).click();
  await expect(page).toHaveURL(/\/scout$/);
  await expect(page.getByRole("link", { name: "Meet organizer intake" })).toBeVisible();
});

test("Discover ranks athletes, opens the cited result and exports a persistent shortlist", async ({ page }) => {
  await page.goto(origin);
  await page.getByRole("link", { name: /Scout \/ Meet organizer/ }).click();
  await scout(page, "Women’s 100 m in Maharashtra");
  const list = resultList(page);
  await expect(list.getByRole("heading")).toHaveText(["Aanya Raut", "Ishita Kale", "Tanvi Patil"]);
  const first = list.getByRole("listitem").first();
  await expect(first).toContainText("12.04 s");
  await first.getByRole("link", { name: "Aanya Raut" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await first.getByRole("button", { name: "Shortlist Aanya Raut" }).click();
  await first.locator('a[href*="record=aanya-raut-4"]').first().click();
  await expect(page).toHaveURL(/view=records.*record=aanya-raut-4/);
  await expect(page.locator("#record-aanya-raut-4")).toContainText("12.04 s");
  await page.reload();
  await expect(page.locator("#record-aanya-raut-4")).toBeVisible();
  await page.getByRole("link", { name: "My shortlist" }).click();
  await expect(page.getByRole("link", { name: "Aanya Raut" })).toBeVisible();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Export CSV" }).click(),
  ]);
  expect(await readFile(await download.path(), "utf8")).toMatch(/Aanya Raut.*12\.04 s/);
});

test("Scout chat summarizes the evidence, carries refinements forward, and resets", async ({ page }) => {
  await page.goto(origin);
  await page.getByRole("link", { name: /Scout \/ Meet organizer/ }).click();
  await scout(page, "Women’s 100 m in Maharashtra");
  const chat = page.getByRole("log", { name: "Scout conversation" });
  await expect(chat).toContainText("Aanya Raut ranks first");
  await scout(page, "Only U20");
  await expect(resultList(page).getByRole("heading")).toHaveText(["Aanya Raut", "Ishita Kale"]);
  await expect(chat).toContainText("Only U20");
  const composer = page.getByRole("textbox", { name: "Message the scout assistant" });
  await composer.fill("What about Nashik?");
  await composer.press("Enter");
  await expect(chat).toContainText("Ishita Kale matches your criteria");
  await expect(resultList(page).getByRole("heading")).toHaveText(["Ishita Kale"]);
  expect(new URL(page.url()).searchParams.has("q")).toBe(false);
  await page.getByRole("button", { name: "New chat" }).click();
  await expect(chat).toHaveCount(0);
  await expect(composer).toBeFocused();
});

test("Discover handles empty results, clarification and retry on a narrow viewport", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(origin);
  await page.getByRole("link", { name: /Scout \/ Meet organizer/ }).click();
  await scout(page, "Women’s 100 m under 12.04 seconds");
  await expect(page.getByRole("heading", { name: noMatch })).toBeVisible();
  await scout(page, "400 m over 4 metres");
  await expect(page.getByRole("heading", { name: "Refine your search" })).toBeVisible();
  await expect(page.getByText(/cutoff in seconds/)).toBeVisible();
  await page.route("**/api/scout/search", route => route.abort(), { times: 1 });
  await scout(page, "Women’s 100 m in Maharashtra");
  await expect(page.getByRole("alert")).toContainText("Search is temporarily unavailable");
  await page.getByRole("button", { name: "Retry search" }).click();
  await expect(resultList(page).getByRole("heading", { name: "Aanya Raut" })).toBeVisible();
});

test("Organizer CSV stays out of Discover in review, publishes once and links to its source row", async ({ page, request }) => {
  const name = "Synthetic Organizer Runner";
  const upload = csvFixture(name);
  await page.goto(origin + "/?view=intake");
  await page.getByLabel("Result file").setInputFiles(upload);
  await page.getByRole("button", { name: "Upload for review" }).click();
  await expect(page.getByLabel("Athlete name")).toHaveValue(name);
  expect((await searchApi(request, name)).matches).toEqual([]);
  await page.getByLabel("Recorded mark").fill("141 metres");
  await page.getByRole("button", { name: "Confirm and publish results" }).click();
  await expect(page.getByText("Correct the marked values before publishing.")).toBeVisible();
  await page.getByLabel("Recorded mark").fill("2:21.56");
  const publish = page.waitForResponse(response => response.url().endsWith("/publish") && response.ok());
  await page.getByRole("button", { name: "Confirm and publish results" }).click();
  const { id, drafts } = await (await publish).json();
  await expect(page.getByRole("heading", { name: "Results published" })).toBeVisible();
  const retry = await request.post(origin + "/api/intake/jobs/" + id + "/publish", {
    data: { rows: [{ index: 0, fields: drafts[0].fields }] },
  });
  expect((await retry.json()).publishedCount).toBe(1);
  const original = await request.get(origin + "/api/intake/jobs/" + id + "/original");
  expect(await original.body()).toEqual(upload.buffer);
  await page.getByRole("button", { name: "Open Discover" }).click();
  await scout(page, name);
  const list = resultList(page);
  await expect(list.getByRole("listitem")).toHaveCount(1);
  await expect(list).toContainText("141.56 s");
  await list.getByRole("link", { name: "Fictional Finals", exact: true }).click();
  await expect(page.getByText(/row 2/)).toBeVisible();
});

test("Organizer can transcribe a PDF and publish when document extraction is unavailable", async ({ page, request }) => {
  const name = "Synthetic PDF Runner";
  await page.setContent("<p>" + name + " · 200 m · Men U18 · 22.67 s</p>");
  const pdf = await page.pdf();
  await page.goto(origin + "/?view=intake");
  await page.getByLabel("Result file").setInputFiles({ name: "synthetic.pdf", mimeType: "application/pdf", buffer: pdf });
  await page.getByRole("button", { name: "Upload for review" }).click();
  await expect(page.getByText(/Document extraction requires Sarvam/)).toBeVisible();
  const originalPath = await page.getByRole("link", { name: "Download original file" }).getAttribute("href");
  const original = await request.get(origin + originalPath);
  expect(await original.body()).toEqual(pdf);
  for (const [label, value] of Object.entries({
    "Athlete name": name, Event: "200 m", "Recorded category": "Men", "Age group": "U18",
    "Athlete district": "Nashik", "Athlete state": "Maharashtra", "Meet name": "Synthetic PDF Finals",
    "Result date": "2026-09-07", "Recorded mark": "22.67 s",
  })) await page.getByLabel(label, { exact: true }).fill(value);
  expect((await searchApi(request, name)).matches).toEqual([]);
  await page.getByRole("button", { name: "Confirm and publish results" }).click();
  await expect(page.getByRole("heading", { name: "Results published" })).toBeVisible();
  const { matches } = await searchApi(request, name);
  expect(matches).toHaveLength(1);
  expect(matches[0].evidence).toMatchObject({ location: "Manual transcription", mark: "22.67 s", verified: false });
});

for (const withId of [false, true]) {
  const status = withId ? "Name match passed" : "Not verified";
  test("Athlete submission reaches Discover with " + status + " and keeps identity data private", async ({ page, context, request }) => {
    const name = withId ? "Synthetic Match Runner" : "Synthetic Review Runner";
    await page.goto(origin + "/?view=athlete");
    if (withId) {
      await page.getByLabel("Competition result file").setInputFiles(csvFixture(name));
      await page.getByRole("button", { name: "Upload result proof" }).click();
    } else {
      await page.getByRole("button", { name: "Enter a mark without a file" }).click();
    }
    await page.getByLabel("Full name on your ID").fill(name);
    await page.getByLabel("Date of birth").fill(dateOfBirth);
    await page.getByRole("combobox", { name: /^Gender/ }).selectOption("woman");
    await page.getByLabel("Home or represented district").fill("Coimbatore");
    await page.getByLabel("Home or represented state").fill("Tamil Nadu");
    await page.getByLabel("Athlete or guardian mobile number").fill(contact);
    if (withId) {
      const fixture = await context.newPage();
      await fixture.setContent('<div style="font: 36px monospace; width: 760px; padding: 24px">' +
        "Government of India<br>Name: " + name + "<br>Masked Aadhaar<br>XXXX XXXX 0000</div>");
      const buffer = await fixture.locator("div").screenshot();
      await fixture.close();
      await page.getByLabel("Masked Aadhaar image").setInputFiles({ name: "synthetic-masked-id.png", mimeType: "image/png", buffer });
      await page.getByLabel(/consent to using the image/).check();
    } else {
      for (const [label, value] of Object.entries({
        Event: "800 m", "Recorded category": "Women", "Age group": "U20", "Meet name": "Fictional Athlete Meet",
        "Result date": "2026-09-07", "Recorded mark": "2:21.56",
      })) await page.getByLabel(label, { exact: true }).fill(value);
    }
    expect((await searchApi(request, name)).matches).toEqual([]);
    await page.getByLabel(/consent to saving my profile/).check();
    const submitted = page.waitForResponse(response => response.url().endsWith("/submit"));
    await page.getByRole("button", { name: "Submit result for verification" }).click();
    const submittedResponse = await submitted;
    expect(submittedResponse.ok()).toBeTruthy();
    const { id, nameCheck } = await submittedResponse.json();
    expect(nameCheck.code).toBe(withId ? "matched" : "no_id");
    await expect(page.getByRole("heading", { name: "Result added to Discover" })).toBeVisible();
    await page.goto(origin + "/scout");
    await scout(page, name);
    const list = resultList(page);
    await expect(list).toContainText(status);
    await expect(list).toContainText(nameCheck.reason);
    await expect(list).toContainText("141.56 s");
    expect((await searchApi(request, name, { status: withId ? "name_match" : "name_unverified" })).matches).toHaveLength(1);
    expect((await searchApi(request, name, { status: "verified" })).matches).toEqual([]);
    const catalog = await (await request.get(origin + "/api/catalog")).text();
    const searchResults = JSON.stringify(await searchApi(request, name));
    for (const privateValue of [contact, dateOfBirth, "XXXX XXXX", "synthetic-masked-id.png", '"guardianConsent"', '"aadhaarImage"']) {
      expect(catalog).not.toContain(privateValue);
      expect(searchResults).not.toContain(privateValue);
    }
    expect((await request.get(origin + "/api/intake/jobs/" + id + "/original")).status()).toBe(404);
  });
}
