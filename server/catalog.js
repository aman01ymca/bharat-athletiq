import { athletes, buildSources, sourceRecords, summarizeAthlete } from "../src/athletes.js";
import { digest } from "./result-id.js";

const key = value => digest(JSON.stringify(value)).slice(0, 24);

export function buildCatalog(rows = []) {
  const people = new Map();
  const meets = new Map();
  for (const row of rows) {
    const identity = row.athleteReference
      ? [row.athleteReference, row.athleteName, row.district, row.state].map(value => value.toLowerCase()) : [row.id];
    const athleteId = "import-" + key([identity, row.event, row.ageGroup, row.category]);
    const meetId = "meet-" + key([row.job_id, row.meetName.toLowerCase()]);
    if (!meets.has(meetId)) meets.set(meetId, {
      name: row.meetName, type: "Reported result",
      filename: row.kind === "manual" || row.role === "athlete_portal" ? null : row.filename,
    });
    if (!people.has(athleteId)) people.set(athleteId, {
      id: athleteId, name: row.athleteName, district: row.district, state: row.state, event: row.event,
      category: row.category, age: row.ageGroup, benchmark: null, records: [],
    });
    people.get(athleteId).records.push({
      id: "result-" + row.id,
      competition: meetId,
      date: new Date(row.date + "T00:00:00Z"),
      mark: row.mark,
      verified: false,
      nameCheck: row.nameCheck ?? null,
      location: row.location,
      timing: row.timing,
      wind: row.wind,
      markRaw: row.markRaw,
    });
  }
  const imported = [...people.values()].map(summarizeAthlete);
  return { athletes: [...athletes, ...imported], sourceRecords: [...sourceRecords, ...buildSources(meets, imported)] };
}
