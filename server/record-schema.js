import { z } from "zod";
import { events } from "../src/athletes.js";

export const inputFields = {
  athleteName: "Full athlete name, as recorded",
  athleteReference: "Persistent athlete registration ID with its issuer, never a bib number",
  event: "Track and field discipline, such as 100 m or Long jump",
  category: "Recorded competition category, such as Girls, Boys, Women or Men",
  ageGroup: "Recorded competition age group, such as Under 20. Do not infer it from a name",
  district: "Athlete's home district or represented district, never the meet venue",
  state: "Athlete's home state or represented state, never the meet venue",
  meetName: "Official name of the competition",
  date: "Date of the performance, preferably YYYY-MM-DD",
  markRaw: "Recorded time or distance and any visible unit, e.g. 12.04 s or 2:21.56",
  timing: "Timing method, such as FAT or hand timed, only when stated",
  wind: "Signed wind reading in metres per second, only when stated",
};
export const fieldKeys = Object.keys(inputFields);
export const editorSchema = z.strictObject(Object.fromEntries(fieldKeys.map(key => [key, z.string().trim().max(180)])));

export const roles = z.enum(["athlete", "organizer"]);
export const maxRows = 200;
const eventAliases = new Map([["100", "100 m"], ["200", "200 m"], ["400", "400 m"], ["800", "800 m"], ["longjump", "Long jump"], ["lj", "Long jump"], ["javelin", "Javelin"], ["javelinthrow", "Javelin"]]);

function readDate(value) {
  let date = value;
  const dmy = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(value);
  if (dmy) date = [dmy[3], dmy[2].padStart(2, "0"), dmy[1].padStart(2, "0")].join("-");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const parsed = new Date(date + "T00:00:00Z");
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date ? date : null;
}

function readMark(raw, unit) {
  const text = raw.toLowerCase().trim().replace(",", ".");
  const time = /^(\d+):([0-5]?\d(?:\.\d+)?)\s*(?:s|secs?|seconds?)?$/.exec(text);
  if (time && unit === "s") return Number(time[1]) * 60 + Number(time[2]);
  const mark = /^(\d+(?:\.\d+)?)\s*(s|secs?|seconds?|m|met(?:er|re)s?)?$/.exec(text);
  return mark && (!mark[2] || mark[2][0] === unit) ? Number(mark[1]) : null;
}

export function draftFields(row) {
  return Object.fromEntries(fieldKeys.map(key => {
    const value = row?.[key];
    return [key, (typeof value === "number" || typeof value === "string" ? String(value) : "").trim().slice(0, 180)];
  }));
}

export function validateResult(fields) {
  const event = eventAliases.get(fields.event.toLowerCase().replace(/\s|-/g, "").replace(/(?:m|met(?:er|re)s?)$/, ""));
  const age = /^u?(18|20)$/.exec(fields.ageGroup.toLowerCase().replace(/^(?:under|under-)\s*/, "u").replace(/[\s-]/g, ""));
  const categoryLabel = fields.category.toLowerCase().replace(/[’']s$/u, "");
  const category = /^(?:women|girls?|female)$/.test(categoryLabel) ? "Women" : /^(?:men|boys?|male)$/.test(categoryLabel) ? "Men" : null;
  const date = readDate(fields.date);
  const unit = event && events[event].unit;
  const mark = unit && readMark(fields.markRaw, unit);
  const timingLabel = fields.timing.toLowerCase().replace(/[^a-z]/g, "");
  const timing = ["fat", "automatictiming", "fullyautomatictiming", "electronic"].includes(timingLabel)
    ? "automatic" : ["hand", "handtimed", "handtiming", "manual"].includes(timingLabel) ? "hand" : null;
  const windText = fields.wind.toLowerCase().replace(/\s*m\/s$/, "").replace("−", "-");
  const wind = /^[+-]?\d+(?:\.\d+)?$/.test(windText) ? Number(windText) : null;
  const errors = {};
  for (const key of ["athleteName", "district", "state", "meetName"]) {
    if (!fields[key]) errors[key] = "Add this value from the source or confirm it with the submitter.";
  }
  if (!event) errors.event = "Choose 100 m, 200 m, 400 m, 800 m, Long jump or Javelin.";
  if (!age) errors.ageGroup = "Choose U18 or U20.";
  if (!category) errors.category = "Confirm the recorded Women/Girls or Men/Boys category.";
  if (!date) errors.date = "Use a valid date in YYYY-MM-DD or DD/MM/YYYY format.";
  if (!mark || !Number.isFinite(mark) || mark > 3600) errors.markRaw = "Enter a positive mark in the event's unit, e.g. 12.04 s or 5.62 m.";
  if (fields.timing && !timing) errors.timing = "Use FAT, hand timed, or leave blank when unknown.";
  if (fields.wind && (wind === null || Math.abs(wind) > 30)) errors.wind = "Use a signed wind reading in m/s or leave blank.";
  if (Object.keys(errors).length) return { errors };

  return { record: {
    sport: "track-and-field", athleteName: fields.athleteName, athleteReference: fields.athleteReference || null,
    event, category, ageGroup: "U" + age[1], district: fields.district, state: fields.state,
    meetName: fields.meetName, date, mark, unit, markRaw: fields.markRaw,
    timing, wind, verification: "reported",
  } };
}
