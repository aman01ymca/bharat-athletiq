import { z } from "zod";
import { athletes, comparableTrend, dateFormat, events, formatMark, percentFormat, sourceRecords } from "../src/athletes.js";

const eventNames = Object.keys(events);
const sampleCatalog = { athletes, sourceRecords };
const ageGroups = ["U18", "U20"];
const categories = ["Women", "Men"];
const evidenceStatuses = ["verified", "review", "name_match", "name_unverified"];

const limitSchema = z.object({
  operator: z.enum(["lt", "lte", "gt", "gte"]),
  value: z.number().positive(),
  unit: z.enum(["s", "m"]).nullable(),
});

export const criteriaSchema = z.object({
  event: z.enum(eventNames).nullable(),
  age: z.enum(ageGroups).nullable(),
  category: z.enum(categories).nullable(),
  places: z.array(z.string().trim().min(1).max(180)).max(8),
  athlete: z.string().trim().min(1).max(180).nullable(),
  limit: limitSchema.nullable(),
  evidence: z.enum(evidenceStatuses).nullable(),
  improving: z.boolean(),
  order: z.enum(["relevance", "mark", "progress"]),
});

export const searchRequestSchema = z.strictObject({
  query: z.string().trim().max(400),
  context: z.array(z.string().trim().min(1).max(400)).max(5).optional(),
  filters: z.strictObject({
    event: z.enum(["", ...eventNames]),
    age: z.enum(["", ...ageGroups]),
    category: z.enum(["", ...categories]),
    district: z.string().trim().max(180),
    status: z.enum(["", ...evidenceStatuses]),
  }),
});

const eventPattern = /\b(\d{2,5})\s*(?:m(?:et(?:er|re)s?)?|[- ]met(?:er|re)s?)\b(?!\s*(?:\/|per)\s*s)\b/g;
const thresholdPattern = /\b(at most|no slower than|no faster than|at least|faster than|under|below|over|above|sub[- ]?)\s*(\d+(?:\.\d+)?)\s*(sec(?:ond)?s?|s|met(?:er|re)s?|m)?\b/;
const operators = new Map([
  ["at most", "lte"], ["no slower than", "lte"], ["no faster than", "gte"], ["at least", "gte"],
  ["faster than", "lt"], ["under", "lt"], ["below", "lt"], ["over", "gt"], ["above", "gt"],
]);

function includes(text, value) {
  return new RegExp("(?<![\\p{L}\\p{N}])" + RegExp.escape(value.toLowerCase()) + "(?![\\p{L}\\p{N}])", "u").test(text);
}

export function parseSampleQuery(query, catalog = sampleCatalog) {
  const places = [...new Set(catalog.athletes.flatMap(athlete => [athlete.district, athlete.state]))];
  const names = catalog.athletes.map(athlete => athlete.name);
  const text = query.toLowerCase().trim();
  const ageMatch = /\bu[- ]?(\d{2})\b|\bunder[- ]?(18|20)\b(?!\.\d|\s*(?:s(?:ec(?:ond)?s?)?|m(?:et(?:er|re)s?)?)\b)/.exec(text);
  const age = ageMatch ? "U" + (ageMatch[1] ?? ageMatch[2]) : null;
  const performanceText = ageMatch ? text.replace(ageMatch[0], "") : text;
  const threshold = thresholdPattern.exec(performanceText);
  const limit = threshold ? {
    operator: operators.get(threshold[1]) ?? "lt",
    value: Number(threshold[2]),
    unit: threshold[3]?.[0] ?? null,
  } : null;
  const eventText = threshold ? performanceText.replace(threshold[0], "") : performanceText;
  const mentioned = [...eventText.matchAll(eventPattern)].map(match => match[1] + " m");
  if (/\blong[- ]jump\b/.test(eventText)) mentioned.push("Long jump");
  if (/\bjavelin\b/.test(eventText)) mentioned.push("Javelin");
  const distinctEvents = [...new Set(mentioned)];
  const event = distinctEvents[0] ?? null;
  const women = /\b(?:women|girls|female)\b/.test(text);
  const men = /\b(?:men|boys|male)\b/.test(text);
  const unsupportedSport = /\b(?:cricket|swimming|hockey|football|soccer|basketball|badminton|volleyball|cycling|tennis|high jump|triple jump|shot put|discus|hammer throw|pole vault|hurdles|marathon|relay)\b/.test(text);
  const unsupportedRange = /\b(?:between|from)\s+\d+(?:\.\d+)?\s*(?:s|seconds|m|metres|meters)?\s+(?:and|to)\s+\d+/.test(performanceText);
  const requestedPlaces = /\b(?:based in|from|across|near|in)\s+([a-z][a-z-]*(?:\s+[a-z][a-z-]*)*)/.exec(eventText)?.[1];
  const geography = requestedPlaces?.split(/\s+(?:who|with|under|over|for|that|only|and (?:are|have|run))\b/)[0].trim();
  const knownPlaces = places.filter(place => includes(text, place));
  const contextWords = /^(?:the|this|sample|track|recent|all|any|india|u18|u20|women|men|verified|under|over|at|below|every)\b/;
  const unknownPlace = geography && !contextWords.test(geography)
    && geography.split(/\s+(?:and|or)\s+/).some(part => !knownPlaces.some(place => includes(part, place)));

  let clarification = null;
  if (unsupportedSport || (event && !eventNames.includes(event))) {
    clarification = "This sample covers 100 m, 200 m, 400 m, 800 m, long jump, and javelin. Choose one of these events.";
  } else if (age && !ageGroups.includes(age)) {
    clarification = "The sample contains U18 and U20 records. Which age group should I use?";
  } else if (distinctEvents.length > 1 || (women && men)) {
    clarification = "Choose one event and one competition category, or use the filters for a broader search.";
  } else if (unsupportedRange || (limit && !limit.value)) {
    clarification = "Use one positive performance cutoff, such as under 12.3 seconds.";
  } else if (unknownPlace) {
    clarification = "That location is outside the current coverage. Choose an available district or state.";
  }

  return {
    clarification,
    criteria: {
      event, age, category: women ? "Women" : men ? "Men" : null,
      places: knownPlaces,
      athlete: names.find(name => includes(text, name)) ?? null,
      limit,
      evidence: /\b(?:name match passed|names? matched|passed (?:the )?name check)\b/.test(text) ? "name_match"
        : /\b(?:name check failed|identity not verified|name not verified)\b/.test(text) ? "name_unverified"
        : /\b(?:not verified|unverified|reported|needs review|under review)\b/.test(text) ? "review"
        : /\bverified\b/.test(text) ? "verified" : null,
      improving: /\b(?:improv\w*|rising)\b/.test(text),
      order: /\b(?:fastest|furthest|farthest|top marks?|best (?:times?|marks?))\b/.test(text) ? "mark"
        : /\b(?:most improved|most improvement|biggest improvement)\b/.test(text) ? "progress" : "relevance",
    },
  };
}

function combinedCriteria(local, proposed) {
  if (!proposed) return local;
  return {
    event: local.event ?? proposed.event,
    age: local.age ?? proposed.age,
    category: local.category ?? proposed.category,
    places: local.places.length ? local.places : proposed.places,
    athlete: local.athlete ?? proposed.athlete,
    limit: local.limit ?? proposed.limit,
    evidence: local.evidence ?? proposed.evidence,
    improving: local.improving || proposed.improving,
    order: local.order !== "relevance" ? local.order : proposed.order,
  };
}

export function parseScoutRequest({ query, context, filters }, catalog) {
  const current = parseSampleQuery(query, catalog);
  if (!context?.length || current.clarification || !query) return current;
  function refine(previous, next, text) {
    if (previous.clarification || next.clarification) return next;
    const criteria = next.criteria;
    const before = previous.criteria;
    const promptedRefinement = /^(?:only|now|what about|how about|same|just)\b/i.test(text);
    const hasCriteria = criteria.event || criteria.age || criteria.category || criteria.places.length ||
      criteria.athlete || criteria.limit || criteria.evidence || criteria.improving || criteria.order !== "relevance";
    if (criteria.athlete || (!promptedRefinement && criteria.event)) return next;
    if (!hasCriteria) return { ...next, clarification: "What would you like to refine? Try an age group, district, event, or performance cutoff." };
    const merged = combinedCriteria(criteria, before);
    if ((criteria.event || filters.event) && (criteria.event || filters.event) !== before.event && !criteria.limit) merged.limit = null;
    return { clarification: null, criteria: merged };
  }

  let previous = parseSampleQuery(context[0], catalog);
  for (const message of context.slice(1)) {
    const next = refine(previous, parseSampleQuery(message, catalog), message);
    if (!next.clarification) previous = next;
  }
  return refine(previous, current, query);
}

export function summarizeScoutSearch(result, catalog) {
  if (result.clarification) return result.clarification;
  const { matches } = result;
  if (!matches.length) return "I found no matching athletes. Try a wider location or performance cutoff.";
  const names = new Map(catalog.athletes.map(athlete => [athlete.id, athlete.name]));
  const [first] = matches;
  const count = matches.length === 1 ? "one match" : matches.length + " matches";
  return "I found " + count + ". " + names.get(first.athleteId) +
    (matches.length > 1 ? " ranks first. " : " matches your criteria. ") + first.reason + " " + first.highlight.text;
}

const cutoffFormat = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 20 });
const accepts = {
  lt: (mark, value) => mark < value,
  lte: (mark, value) => mark <= value,
  gt: (mark, value) => mark > value,
  gte: (mark, value) => mark >= value,
};

function reference(record, athlete, sources) {
  return {
    recordId: record.id,
    sourceId: record.competition,
    sourceName: sources.get(record.competition).name,
    location: record.location,
    date: dateFormat.format(record.date),
    mark: formatMark(record.mark, athlete.event),
    verified: record.verified,
    nameCheck: record.nameCheck,
  };
}

function compareMarks(a, b, event) {
  return (a.mark - b.mark) * (events[event].lowerIsBetter ? 1 : -1);
}

function buildCandidate(athlete, criteria, filters, textMatch) {
  for (const key of ["event", "age", "category"]) {
    if ((criteria[key] && athlete[key] !== criteria[key]) || (filters[key] && athlete[key] !== filters[key])) return null;
  }
  if (filters.district && athlete.district.toLowerCase() !== filters.district.toLowerCase()) return null;
  if (criteria.places.length && !criteria.places.some(place => [athlete.district, athlete.state].some(value => value.toLowerCase() === place.toLowerCase()))) return null;
  if (criteria.athlete && athlete.name.toLowerCase() !== criteria.athlete.toLowerCase()) return null;
  if (textMatch && !athlete.name.toLowerCase().includes(textMatch)) return null;

  let records = athlete.records;
  if (criteria.evidence === "verified" || filters.status === "verified") records = records.filter(record => record.verified);
  for (const selected of new Set([criteria.evidence, filters.status])) {
    if (selected === "name_match") records = records.filter(record => record.nameCheck?.status === "passed");
    if (selected === "name_unverified") records = records.filter(record => record.nameCheck?.status === "not_verified");
  }
  const reviewOnly = criteria.evidence === "review" || filters.status === "review";
  if (reviewOnly && !records.some(record => !record.verified)) return null;

  const last = records.at(-1);
  if (!last) return null;
  const trend = comparableTrend(records, athlete.event);
  const progress = trend?.change ?? null;
  const verifiedRecords = athlete.records.filter(record => record.verified);
  const verifiedTrend = comparableTrend(verifiedRecords, athlete.event)?.change ?? null;
  if (criteria.improving && !(progress > 0)) return null;

  const qualifying = records.filter(record => (!reviewOnly || !record.verified) &&
    (!criteria.limit || accepts[criteria.limit.operator](record.mark, criteria.limit.value)));
  const mark = qualifying.sort((a, b) =>
    (criteria.order === "mark" ? 0 : Number(b.verified) - Number(a.verified))
    || compareMarks(a, b, athlete.event) || b.date - a.date)[0];
  return mark ? { athlete, mark, trend, last, progress, verifiedTrend } : null;
}

export const highlightOptions = ["progress", "benchmark", "recent"];

function present(candidate, rank, limit, sources) {
  const { athlete, mark, trend, last, progress } = candidate;
  const evidence = reference(mark, athlete, sources);
  const label = athlete.category.toLowerCase() + "’s " + athlete.age + " " + athlete.event;
  const comparator = { lt: "under", lte: "at most", gt: "over", gte: "at least" };
  const cutoff = limit ? " meets your cutoff of " + comparator[limit.operator] + " "
    + cutoffFormat.format(limit.value) + " " + events[athlete.event].unit + "." : ".";
  const reason = evidence.mark + " in the " + label + cutoff + " Based in " + athlete.district + ", " + athlete.state + ". "
    + (mark.verified ? "The result is verified." : "The result is reported and awaits independent meet verification.");
  const highlights = {};
  if (trend && progress !== 0) {
    const { first, last } = trend;
    highlights.progress = {
      text: "Mark " + (progress > 0 ? "improved" : "declined") + " by " + percentFormat.format(Math.abs(progress)).replace("+", "")
        + " from " + formatMark(first.mark, athlete.event) + " to " + formatMark(last.mark, athlete.event) + "."
        + (first.verified && last.verified ? "" : " The trend includes a result under review."),
      evidence: [reference(first, athlete, sources), reference(last, athlete, sources)],
    };
  }
  const meetsBenchmark = athlete.benchmark != null
    && (events[athlete.event].lowerIsBetter ? mark.mark <= athlete.benchmark : mark.mark >= athlete.benchmark);
  if (meetsBenchmark) {
    highlights.benchmark = {
      text: "Met the " + formatMark(athlete.benchmark, athlete.event) + " sample benchmark" + (mark.verified ? "." : " with a result under review."),
      evidence: [evidence],
    };
  }
  highlights.recent = {
    text: "Most recent result in the selected evidence set: " + formatMark(last.mark, athlete.event) + " on " + dateFormat.format(last.date) + ".",
    evidence: [reference(last, athlete, sources)],
  };
  return { athleteId: athlete.id, rank, mark: mark.mark, progress, reason, evidence, highlights };
}

export function retrieveAthletes(request, parsed, proposed = null, catalog = sampleCatalog) {
  const { filters, query } = request;
  if (parsed.clarification) return { clarification: parsed.clarification, hits: [] };
  const criteria = combinedCriteria(parsed.criteria, proposed);
  const event = criteria.event ?? (filters.event || null);
  if ((criteria.limit || criteria.order === "mark") && !event) {
    return { clarification: "Choose an event so the search can compare marks on the same scale.", hits: [] };
  }
  if (criteria.limit?.unit && event && criteria.limit.unit !== events[event].unit) {
    return { clarification: "Use a cutoff in " + (events[event].unit === "s" ? "seconds" : "metres") + " for " + event + ".", hits: [] };
  }
  const understood = event || criteria.age || criteria.category || criteria.places.length || criteria.athlete
    || criteria.limit || criteria.evidence || criteria.improving || criteria.order !== "relevance";
  const generic = /^(?:please\s+)?(?:(?:show me|show|find|list|discover)\s+)?(?:(?:all|track and field)\s+)?(?:athletes|runners|track and field|athletics)[.!?]?$/i.test(query);
  const textMatch = !understood && !generic ? query.toLowerCase() : "";

  const sources = new Map(catalog.sourceRecords.map(source => [source.id, source]));
  const candidates = catalog.athletes.map(athlete => buildCandidate(athlete, criteria, filters, textMatch)).filter(Boolean);
  candidates.sort((a, b) => {
    const sameEvent = a.athlete.event === b.athlete.event;
    const markOrder = sameEvent ? compareMarks(a.mark, b.mark, a.athlete.event) : 0;
    const evidenceOrder = Number(b.mark.verified) - Number(a.mark.verified);
    const progressOrder = (b.verifiedTrend ?? b.progress ?? -Infinity) - (a.verifiedTrend ?? a.progress ?? -Infinity) || 0;
    if (criteria.order === "mark" && markOrder) return markOrder;
    if (criteria.order === "progress" && progressOrder) return progressOrder;
    return evidenceOrder || (event && !criteria.improving ? markOrder : progressOrder)
      || b.mark.date - a.mark.date || a.athlete.name.localeCompare(b.athlete.name, "en-IN");
  });
  return { clarification: null, hits: candidates.map((candidate, index) => present(candidate, index + 1, criteria.limit, sources)) };
}

export function presentSearch(result, mode, selections = []) {
  const choices = new Map(selections.map(item => [item.athleteId, item.highlight]));
  return {
    mode,
    clarification: result.clarification,
    matches: result.hits.map(({ highlights, ...hit }) => ({
      ...hit,
      highlight: Object.hasOwn(highlights, choices.get(hit.athleteId))
        ? highlights[choices.get(hit.athleteId)]
        : highlights.progress ?? highlights.benchmark ?? highlights.recent,
    })),
  };
}
