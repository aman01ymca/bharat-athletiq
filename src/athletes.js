const competitions = {
  pune: { name: "Pune District Athletics Meet", district: "Pune", state: "Maharashtra", type: "District meet" },
  satara: { name: "Satara District Athletics Meet", district: "Satara", state: "Maharashtra", type: "District meet" },
  mysuru: { name: "Mysuru Inter-District Meet", district: "Mysuru", state: "Karnataka", type: "Inter-district meet" },
  jaipur: { name: "Jaipur Junior Track & Field Meet", district: "Jaipur", state: "Rajasthan", type: "Junior meet" },
  nashik: { name: "Nashik Open Athletics Meet", district: "Nashik", state: "Maharashtra", type: "Open meet" },
  ludhiana: { name: "Ludhiana District Athletics Meet", district: "Ludhiana", state: "Punjab", type: "District meet" },
};

export const events = {
  "100 m": { unit: "s", lowerIsBetter: true },
  "200 m": { unit: "s", lowerIsBetter: true },
  "400 m": { unit: "s", lowerIsBetter: true },
  "800 m": { unit: "s", lowerIsBetter: true },
  "Long jump": { unit: "m", lowerIsBetter: false },
  "Javelin": { unit: "m", lowerIsBetter: false },
};

// Fictional athletes, benchmarks, and meet results for the frontend demo.
const seeds = [
  ["aanya-raut", "Aanya Raut", "pune", "100 m", "Women", "U20", 12.35, [12.76, 12.51, 12.28, 12.04], "pune", "satara"],
  ["vihaan-shinde", "Vihaan Shinde", "satara", "400 m", "Men", "U20", 49.30, [51.22, 50.62, 49.71, 48.82], "satara", "pune"],
  ["sahana-gowda", "Sahana Gowda", "mysuru", "Long jump", "Women", "U18", 5.40, [5.12, 5.30, 5.49, 5.66], "mysuru", "mysuru"],
  ["meera-rathore", "Meera Rathore", "jaipur", "800 m", "Women", "U20", 145, [151.65, 147.09, 144.14, 141.56], "jaipur", "jaipur"],
  ["arjun-jadhav", "Arjun Jadhav", "nashik", "200 m", "Men", "U18", 22.90, [23.51, 23.13, 22.98, 22.67], "nashik", "pune"],
  ["simran-dhillon", "Simran Dhillon", "ludhiana", "Javelin", "Women", "U20", 42.00, [37.40, 39.25, 40.80, 43.10], "ludhiana", "ludhiana", true],
  ["ishita-kale", "Ishita Kale", "nashik", "100 m", "Women", "U20", 12.35, [13.10, 12.88, 12.57, 12.32], "nashik", "pune"],
  ["veer-sandhu", "Veer Sandhu", "ludhiana", "100 m", "Men", "U18", 11.65, [12.05, 11.94, 11.82, 11.76], "ludhiana", "ludhiana", true],
  ["tanvi-patil", "Tanvi Patil", "satara", "100 m", "Women", "U18", 12.75, [13.36, 13.04, 12.88, 12.73], "satara", "pune"],
  ["kavya-hegde", "Kavya Hegde", "mysuru", "400 m", "Women", "U20", 58.25, [60.13, 59.26, 58.88, 57.92], "mysuru", "mysuru"],
  ["dev-bhati", "Dev Bhati", "jaipur", "Javelin", "Men", "U20", 53.00, [46.24, 48.55, 50.90, 52.34], "jaipur", "jaipur"],
  ["reyansh-more", "Reyansh More", "pune", "Long jump", "Men", "U18", 6.20, [5.84, 5.97, 6.12, 6.28], "pune", "satara"],
];

export const athletes = seeds.map(([id, name, region, event, category, age, benchmark, marks, first, second, pending], index) => {
  const records = marks.map((mark, recordIndex) => {
    const competition = recordIndex % 2 === 0 ? first : second;
    const date = new Date(Date.UTC(2026, [3, 5, 7, 9][recordIndex], 6 + index));
    return { id: id + "-" + (recordIndex + 1), competition, date, mark, verified: !pending || recordIndex < 3 };
  });
  return summarizeAthlete({
    id, name, event, category, age, benchmark, records,
    district: competitions[region].district,
    state: competitions[region].state,
  });
});

export function comparableTrend(records, event) {
  const last = records.at(-1);
  const first = last && records.find(record => record.date < last.date
    && (!events[event].lowerIsBetter || (record.timing ?? null) === (last.timing ?? null)));
  const direction = events[event].lowerIsBetter ? 1 : -1;
  return first ? { first, last, change: direction * (first.mark - last.mark) / first.mark } : null;
}

export function summarizeAthlete(athlete) {
  const records = [...athlete.records].sort((a, b) => a.date - b.date);
  const best = events[athlete.event].lowerIsBetter ? Math.min : Math.max;
  const verifiedMarks = records.filter(record => record.verified).map(record => record.mark);
  return {
    ...athlete, records,
    verified: records.every(record => record.verified),
    best: best(...records.map(record => record.mark)),
    verifiedBest: verifiedMarks.length ? best(...verifiedMarks) : null,
    improvement: comparableTrend(records, athlete.event)?.change ?? null,
  };
}

export function buildSources(competitions, athletes) {
  const results = new Map(Array.from(competitions, ([id, competition]) => [id, { ...competition, id, results: [] }]));
  for (const athlete of athletes) {
    for (const record of athlete.records) results.get(record.competition)?.results.push({ ...record, athlete });
  }
  return [...results.values()].map(source => ({ ...source, results: source.results.sort((a, b) => b.date - a.date) }));
}

export const sourceRecords = buildSources(Object.entries(competitions), athletes);

export const markFormat = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const countFormat = new Intl.NumberFormat("en-IN");
export const percentFormat = new Intl.NumberFormat("en-IN", { style: "percent", minimumFractionDigits: 1, maximumFractionDigits: 1, signDisplay: "exceptZero" });
export const dateFormat = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
export const formatMark = (mark, event) => `${markFormat.format(mark)} ${events[event].unit}`;

export const districts = [...new Set(athletes.map(athlete => athlete.district))].sort();
export const states = [...new Set(athletes.map(athlete => athlete.state))].sort();

