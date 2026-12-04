import { isDeepStrictEqual } from "node:util";
import { readFileSync } from "node:fs";
import { createScoutSearch } from "../server/agent.js";
import { athletes, dateFormat, formatMark, sourceRecords } from "../src/athletes.js";

const suite = JSON.parse(readFileSync(new URL("./scout-golden.json", import.meta.url), "utf8"));
const filters = { event: "", age: "", category: "", district: "", status: "" };
const search = createScoutSearch({});
const catalog = new Map(athletes.map(athlete => [athlete.id, athlete]));
const sources = new Map(sourceRecords.map(source => [source.id, source]));
const results = [];

function resolve(citation, athleteId) {
  const source = sources.get(citation?.sourceId);
  const record = source?.results.find(row => row.id === citation.recordId && row.athlete.id === athleteId);
  if (!record || citation.sourceName !== source.name || citation.date !== dateFormat.format(record.date) ||
      citation.mark !== formatMark(record.mark, record.athlete.event) ||
      citation.verified !== record.verified || citation.location !== record.location ||
      !isDeepStrictEqual(citation.nameCheck, record.nameCheck)) return null;
  return record;
}

function fraction(passed, total) {
  return total ? passed / total : null;
}

for (const fixture of suite.cases) {
  const response = await search({ query: fixture.query, filters: { ...filters, ...fixture.filters } });
  const { matches, clarification } = response;
  const actual = matches.map(match => [match.athleteId, match.mark, match.evidence?.recordId]);
  const expectedIds = new Set(fixture.expected.map(tuple => tuple[0]));
  const top = matches.slice(0, suite.topK);
  const relevant = new Set(top.filter(match => expectedIds.has(match.athleteId)).map(match => match.athleteId)).size;
  const correctOutcome = fixture.clarification ? matches.length === 0 && Boolean(clarification?.includes(fixture.clarification))
    : clarification === null && Boolean(matches.length) === Boolean(fixture.expected.length);
  const accurate = isDeepStrictEqual(actual, fixture.expected) && correctOutcome &&
    matches.every((match, index) => match.rank === index + 1 &&
      match.evidence?.verified === !fixture.unverified?.includes(match.evidence?.recordId));
  const informative = matches.every(match => {
    const athlete = catalog.get(match.athleteId);
    return athlete && match.reason?.includes(formatMark(match.mark, athlete.event)) &&
      [athlete.district, athlete.state, athlete.age, athlete.event, athlete.category.toLowerCase()]
        .every(term => match.reason.includes(term)) &&
      match.highlight?.text?.trim() && match.highlight.evidence?.length;
  });
  const helpful = Boolean(correctOutcome && informative &&
    (!fixture.reason || matches[0]?.reason?.includes(fixture.reason)) &&
    (!fixture.highlight || matches[0]?.highlight?.text?.includes(fixture.highlight)) &&
    (!fixture.highlightRecords ||
      isDeepStrictEqual(matches[0]?.highlight?.evidence.map(item => item.recordId), fixture.highlightRecords)));

  let citations = 0;
  let grounded = 0;
  for (const match of matches) {
    citations++;
    if (resolve(match.evidence, match.athleteId)?.mark === match.mark) grounded++;
    for (const citation of match.highlight?.evidence ?? []) {
      citations++;
      if (resolve(citation, match.athleteId)) grounded++;
    }
  }
  const metrics = {
    precisionAtK: expectedIds.size || top.length ? (fraction(relevant, top.length) ?? 0) : null,
    recallAtK: fraction(relevant, expectedIds.size),
    accuracy: Number(accurate),
    helpfulness: Number(helpful),
    groundedness: fraction(grounded, citations),
    unsupportedCitationRate: fraction(citations - grounded, citations),
  };
  const pass = response.mode === "sample" && accurate && helpful && grounded === citations &&
    (metrics.precisionAtK === null || metrics.precisionAtK === 1) &&
    (metrics.recallAtK === null || metrics.recallAtK === Math.min(suite.topK, expectedIds.size) / expectedIds.size);
  results.push({ id: fixture.id, query: fixture.query, pass, metrics, citations, grounded, expected: fixture.expected,
    actual, clarification, mode: response.mode, evidenceStatus: matches.map(match => match.evidence?.verified) });
}

const macro = key => {
  const scores = results.map(result => result.metrics[key]).filter(score => score !== null);
  return fraction(scores.reduce((sum, score) => sum + score, 0), scores.length);
};
const citations = results.reduce((sum, result) => sum + result.citations, 0);
const grounded = results.reduce((sum, result) => sum + result.grounded, 0);
const summary = {
  version: suite.version, topK: suite.topK, passed: results.filter(result => result.pass).length, total: results.length,
  precisionAtK: macro("precisionAtK"), recallAtK: macro("recallAtK"),
  accuracy: macro("accuracy"), helpfulness: macro("helpfulness"),
  groundedness: fraction(grounded, citations), unsupportedCitationRate: fraction(citations - grounded, citations), citations,
};
const details = process.argv.includes("--summary") ? results.filter(result => !result.pass) : results;
console.log(JSON.stringify({ summary, results: details }, null, 2));
if (summary.passed !== summary.total) process.exitCode = 1;
