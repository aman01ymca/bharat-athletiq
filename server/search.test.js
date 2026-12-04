import assert from "node:assert/strict";
import { test } from "node:test";
import { createScoutSearch } from "./agent.js";
import { sourceRecords } from "../src/athletes.js";

const filters = { event: "", age: "", category: "", district: "", status: "" };
const sample = createScoutSearch();
const search = (query, overrides) => sample({ query, filters: { ...filters, ...overrides } });
const sprintQuery = "Find improving U20 women’s 100 m runners from Maharashtra under 12.3 seconds";
const athleteIds = result => result.matches.map(match => match.athleteId);

test("sample ranking uses exact thresholds and cites the qualifying record", async () => {
  const result = await search(sprintQuery);
  assert.equal(result.mode, "sample");
  assert.deepEqual(athleteIds(result), ["aanya-raut"]);
  const match = result.matches[0];
  assert.equal(match.mark, 12.04);
  assert.equal(match.evidence.recordId, "aanya-raut-4");
  assert.match(match.highlight.text, /12.76 s to 12.04 s/);
  for (const citation of [match.evidence, ...match.highlight.evidence]) {
    assert.ok(sourceRecords.find(source => source.id === citation.sourceId)
      .results.some(record => record.id === citation.recordId && record.athlete.id === match.athleteId));
  }

  assert.deepEqual(athleteIds(await search("Women’s 100 m in Maharashtra")), ["aanya-raut", "ishita-kale", "tanvi-patil"]);
  assert.deepEqual(athleteIds(await search("Women’s 100 m under 12.04 seconds")), []);
  assert.deepEqual(athleteIds(await search("Women’s 100 m at most 12.04 seconds")), ["aanya-raut"]);
  assert.deepEqual(athleteIds(await search("400 m under 50")), ["vihaan-shinde"]);
});

test("review status and geographic constraints are enforced", async () => {
  assert.deepEqual(athleteIds(await search("Verified women’s javelin over 42 m")), []);
  assert.equal((await search("Women’s javelin over 42 m")).matches[0].evidence.verified, false);
  assert.ok((await search("100 m runners from Pune or Delhi")).clarification);
  assert.ok((await search("400 m over 4 metres")).clarification);
  assert.ok((await search("1500 m runners")).clarification);
  assert.deepEqual(athleteIds(await search("100 m", { district: "Ludhiana", status: "review", category: "Men" })), ["veer-sandhu"]);
});

const toolResponse = {
  id: "resp_1",
  status: "completed",
  output: [{
    type: "function_call", id: "fc_1", call_id: "call_1", name: "search_athletes", status: "completed",
    arguments: JSON.stringify({
      event: "100 m", age: "U20", category: "Women", places: ["Maharashtra"],
      athlete: null, limit: null, evidence: null, improving: true, order: "relevance",
    }),
  }],
};
const summaryResponse = {
  id: "resp_2",
  status: "completed",
  output: [{
    type: "message", id: "msg_1", role: "assistant", status: "completed", content: [{
      type: "output_text", annotations: [], text: JSON.stringify({ selections: [
        { athleteId: "aanya-raut", highlight: "benchmark" },
        { athleteId: "fake-id", highlight: "progress" },
      ] }),
    }],
  }],
};

function mockResponses(testContext) {
  const calls = [];
  testContext.mock.method(globalThis, "fetch", async (input, init) => {
    const request = new Request(input, init);
    calls.push({
      url: request.url,
      authorization: request.headers.get("Authorization"),
      body: await request.json(),
    });
    return Response.json(calls.length === 1 ? toolResponse : summaryResponse);
  });
  return calls;
}

function assertGroundedResult(result, provider) {
  assert.equal(result.mode, "agent");
  assert.equal(result.provider, provider);
  assert.deepEqual(athleteIds(result), ["aanya-raut"]);
  assert.match(result.matches[0].highlight.text, /sample benchmark/);
  assert.equal(result.matches[0].highlight.evidence[0].recordId, "aanya-raut-4");
}

test("Sarvam runs the SDK tool and replays the complete input without server-side state", async t => {
  const calls = mockResponses(t);
  const configured = createScoutSearch({ SARVAM_API_KEY: "sarvam-fixture", OPENAI_API_KEY: "openai-fixture" });
  const result = await configured({ query: sprintQuery, filters });
  assertGroundedResult(result, "sarvam");
  assert.equal(calls.length, 2);

  for (const call of calls) {
    assert.equal(call.url, "https://api.sarvam.ai/v2/responses");
    assert.equal(call.authorization, "Bearer sarvam-fixture");
    assert.equal(call.body.model, "deepseekv4.1-flash-1017");
    assert.equal(call.body.store, false);
    assert.equal(call.body.max_output_tokens, 2048);
    assert.equal(call.body.reasoning.effort, "low");
    assert.equal(call.body.previous_response_id, undefined);
    assert.equal(call.body.conversation, undefined);
    assert.equal(call.body.text.format.type, "json_schema");
  }

  const [first, second] = calls.map(call => call.body);
  assert.deepEqual(first.tool_choice, { type: "function", name: "search_athletes" });
  assert.equal(first.parallel_tool_calls, false);
  assert.ok(second.input.some(item => item.role === "user" && JSON.stringify(item).includes("12.3 seconds")));
  assert.ok(second.input.some(item => item.type === "function_call" && item.call_id === "call_1"));
  const toolOutput = second.input.find(item => item.type === "function_call_output");
  assert.equal(toolOutput.call_id, "call_1");
  assert.match(toolOutput.output, /aanya-raut/);
});

test("a configured OpenAI key still works when the Sarvam key is absent", async t => {
  const calls = mockResponses(t);
  const configured = createScoutSearch({ OPENAI_API_KEY: "openai-fixture" });
  const result = await configured({ query: sprintQuery, filters });
  assertGroundedResult(result, "openai");
  assert.equal(calls[0].authorization, "Bearer openai-fixture");
});

test("a provider failure returns the offline ranking and the same citations", async t => {
  const fetch = t.mock.method(globalThis, "fetch", async () => Response.json({
    error: { message: "Synthetic provider authentication failure" },
  }, { status: 401 }));
  const warning = t.mock.method(console, "warn", () => {});
  const configured = createScoutSearch({ SARVAM_API_KEY: "sarvam-fixture" });
  const result = await configured({ query: sprintQuery, filters });
  const offline = await search(sprintQuery);
  assert.deepEqual(result, { ...offline, mode: "fallback" });
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(warning.mock.callCount(), 1);
});
