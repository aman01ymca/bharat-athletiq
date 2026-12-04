import { createHash } from "node:crypto";

export function digest(value) {
  return createHash("sha256").update(value).digest("hex");
}

export function resultId(jobId, index, record, athleteSubmission) {
  const reference = record.athleteReference?.toLowerCase();
  const identity = reference
    ? ["registered", reference, record.athleteName.toLowerCase(), record.state.toLowerCase(), record.district.toLowerCase()]
    : ["unlinked", jobId, index];
  return digest(JSON.stringify([
    identity, record.event, record.category, record.ageGroup, record.meetName.toLowerCase(),
    record.date, record.mark, record.timing, record.wind, ...(athleteSubmission ? [jobId] : []),
  ]));
}
