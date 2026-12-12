// Customer survey exports (SurveyMonkey "expanded" xlsx/csv, or any one-header-row
// export) -> a summary Helm stores on a review card. Parsed in the browser so no
// respondent-level data (emails, IP addresses, IDs, names) ever leaves the page:
// only counts, shares, scores and scrubbed open-ended quotes are sent.

let xlsxPromise = null;
export function loadXLSX() {
  if (typeof window !== "undefined" && window.XLSX) return Promise.resolve(window.XLSX);
  if (xlsxPromise) return xlsxPromise;
  xlsxPromise = new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js";
    s.onload = () => resolve(window.XLSX);
    s.onerror = () => { xlsxPromise = null; reject(new Error("Could not load the Excel library")); };
    document.head.appendChild(s);
  });
  return xlsxPromise;
}

const META = /^(respondent ?id|collector ?id|start ?date|end ?date|ip ?address|e-?mail( address)?|first ?name|last ?name|full ?name|name|custom ?data ?\d*|rq_flag|subscription ?id|customer ?id|order ?id|phone( number)?|address|zip|postcode|postal code|timestamp|submitted at|response ?id|network ?id|token)$/i;
const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const PHONE = /(?:\+?\d[\s().-]?){9,}\d/g;
const scrub = (t) => String(t).replace(EMAIL, "[email]").replace(PHONE, "[number]").replace(/\s+/g, " ").trim();
const str = (v) => (v == null ? "" : String(v).trim());
const isBlank = (v) => v == null || (typeof v === "string" && !v.trim());
const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : null);

// 1–5 for the usual agreement scales; null when a label isn't on one. Tolerant of the
// misspellings surveys ship with ("Disatisfied", "Very unliekly").
const DIS = "dis+s?atisf\\w*|disappoint\\w*"; const UNL = "unli\\w*ly";
const LIKERT = [
  [new RegExp(`^(very|extremely) (${DIS}|${UNL}|poor|bad)|^much worse|^strongly disagree|^definitely (not|would not)`, "i"), 1],
  [new RegExp(`^(${DIS}|${UNL}|poor|somewhat (${DIS}|${UNL}))|^not (very )?(satisf\\w*|likely)|^worse$|^disagree|^probably not`, "i"), 2],
  [/^(neutral|neither|about the same|ok(ay)?|average|unsure|not sure|maybe)/i, 3],
  [/^(satisf\w*|likely|good|somewhat (satisf\w*|likely)|better|agree|probably( would)?$)/i, 4],
  [/^((very|extremely) (satisf\w*|likely|good)|excellent|much better|strongly agree|definitely( would)?$)/i, 5],
];
export const likert = (label) => { const l = str(label); for (const [re, v] of LIKERT) if (re.test(l)) return v; return null; };
// Answers that aren't an opinion, left out of the base ("N/A", "Haven't used it yet").
const NOT_AN_ANSWER = /^(n\/?a|not applicable|does ?n[o']t apply|have ?n[o']t (used|tried)|did ?n[o']t (use|try)|not (used|tried)|prefer not|don'?t know|no opinion)/i;

// Top-2 / bottom-2 shares out of everyone who gave an opinion. A label we can't place on
// the scale still counts in the base (so a misspelt "Disatisfied" can't inflate the
// top-2 share) and is listed in `unscored`.
function scaleStats(options) {
  const scored = options.map((o) => ({ ...o, v: likert(o.label) })).filter((o) => o.v != null);
  if (scored.length < 3) return {};
  const base = options.filter((o) => !NOT_AN_ANSWER.test(str(o.label)));
  const n = base.reduce((a, o) => a + (o.count || 0), 0); const ns = scored.reduce((a, o) => a + o.count, 0);
  if (!n || !ns) return {};
  const top2 = scored.filter((o) => o.v >= 4).reduce((a, o) => a + o.count, 0);
  const bot2 = scored.filter((o) => o.v <= 2).reduce((a, o) => a + o.count, 0);
  const unscored = base.filter((o) => likert(o.label) == null && o.count).map((o) => o.label);
  return { mean: Math.round((scored.reduce((a, o) => a + o.v * o.count, 0) / ns) * 100) / 100, top2: pct(top2, n), bottom2: pct(bot2, n), ...(unscored.length ? { unscored } : {}) };
}

// Headline figures from the questions (overall satisfaction, repurchase, NPS, vs previous).
function headlineOf(questions) {
  const find = (re, types) => questions.find((q) => re.test(q.q) && (!types || types.includes(q.type)));
  const sat = find(/overall.*satisf|how satisfied/i, ["single"]); const rep = find(/re-?purchase|buy (it )?again|order again/i, ["single"]); const rec = find(/recommend/i, ["nps"]);
  const cmp = find(/compared (to|with)|versus|vs\.? (the|your)/i, ["single"]);
  const better = cmp ? cmp.options.filter((o) => (likert(o.label) || 0) >= 4).reduce((a, o) => a + o.count, 0) : null;
  const worse = cmp ? cmp.options.filter((o) => { const v = likert(o.label); return v != null && v <= 2; }).reduce((a, o) => a + o.count, 0) : null;
  return {
    satisfied: sat?.top2 ?? null, repurchase: rep?.top2 ?? null, nps: rec?.nps ?? null, nps_n: rec?.answered ?? null,
    better_than_previous: cmp ? pct(better, cmp.answered) : null, worse_than_previous: cmp ? pct(worse, cmp.answered) : null,
  };
}

// Re-score a stored survey summary with the current rules (it keeps every option's count).
export function rescoreSurvey(s) {
  if (!s || !Array.isArray(s.questions)) return s;
  const strip = (o) => { const { mean, top2, bottom2, unscored, ...rest } = o; return rest; }; // eslint-disable-line no-unused-vars
  const questions = s.questions.map((q) => {
    if (q.type === "single" && Array.isArray(q.options)) return { ...strip(q), ...scaleStats(q.options) };
    if (q.type === "matrix" && Array.isArray(q.rows)) return { ...q, rows: q.rows.map((r) => (r.yes != null ? r : { ...strip(r), ...scaleStats(r.options || []) })) };
    return q;
  });
  return { ...s, questions, headline: { ...(s.headline || {}), ...headlineOf(questions) } };
}

// grid: array of rows (arrays of cell values) from the export's first sheet.
export function parseSurveyGrid(grid, { fileName = "" } = {}) {
  const rows = (grid || []).filter((r) => Array.isArray(r) && r.some((c) => !isBlank(c)));
  if (rows.length < 2) throw new Error("That file has no responses.");
  const width = Math.max(...rows.map((r) => r.length));
  const h0 = rows[0];
  // SurveyMonkey puts the question in row 1 and the answer choice in row 2.
  const two = !isBlank(rows[1]?.find((c) => /^(response|open-ended response)$/i.test(str(c)))) || rows[1].filter((c) => !isBlank(c)).length >= Math.min(4, width / 3) && rows[1].some((c) => /^(response|open-ended response|yes|no)$/i.test(str(c)) || / - /.test(str(c)));
  const qHead = []; let last = "";
  for (let i = 0; i < width; i++) { const v = str(h0[i]); if (v) last = v; qHead.push(two ? last : v); }
  const sub = two ? Array.from({ length: width }, (_, i) => str(rows[1][i])) : Array(width).fill("");
  const body = rows.slice(two ? 2 : 1);

  const col = (re) => qHead.findIndex((h, i) => re.test(h) && (!two || !sub[i] || /response/i.test(sub[i])));
  const rqI = col(/^rq_flag$/i); const startI = col(/^start ?date$|^timestamp$|^submitted at$/i); const endI = col(/^end ?date$/i);
  const keep = body.filter((r) => !(rqI >= 0 && Number(r[rqI]) === 1));
  const dates = keep.flatMap((r) => [r[startI], r[endI]]).filter((d) => d != null).map((d) => (d instanceof Date ? d : new Date(typeof d === "number" ? Math.round((d - 25569) * 86400000) : d))).filter((d) => !isNaN(d));
  const day = (d) => d.toISOString().slice(0, 10);

  // Group columns into questions, leaving out respondent details.
  const groups = [];
  for (let i = 0; i < width; i++) {
    const q = qHead[i]; if (!q || META.test(q)) continue;
    const vals = keep.map((r) => r[i]).filter((v) => !isBlank(v));
    if (vals.length && vals.filter((v) => EMAIL.test(String(v))).length > vals.length / 2) { EMAIL.lastIndex = 0; continue; } // an email column by another name
    EMAIL.lastIndex = 0;
    const g = groups.length && groups[groups.length - 1].q === q ? groups[groups.length - 1] : (groups.push({ q, cols: [] }), groups[groups.length - 1]);
    g.cols.push(i);
  }

  const answeredBy = (cols) => keep.map((r) => cols.some((i) => !isBlank(r[i])));
  const questions = [];
  for (const g of groups) {
    const ans = answeredBy(g.cols); const answered = ans.filter(Boolean).length;
    const subs = g.cols.map((i) => sub[i]);
    const base = { q: scrub(g.q).slice(0, 300), answered };
    // Open text
    if (subs.every((s) => /open-ended/i.test(s)) || (!two && keep.some((r) => String(r[g.cols[0]] || "").length > 60))) {
      const quotes = keep.map((r) => str(r[g.cols[0]])).filter((t) => t.length > 2).map((t) => scrub(t).slice(0, 400)).slice(0, 150);
      if (!quotes.length && !answered) { questions.push({ ...base, type: "text", quotes: [] }); continue; }
      questions.push({ ...base, type: "text", quotes }); continue;
    }
    // A number per respondent (0–10 recommend, 1–5 rating, …)
    if (subs.length === 1 && (/^response$/i.test(subs[0]) || !two)) {
      const nums = keep.map((r) => r[g.cols[0]]).filter((v) => !isBlank(v)).map(Number);
      if (nums.length && nums.every((x) => Number.isFinite(x))) {
        const dist = {}; for (const x of nums) dist[x] = (dist[x] || 0) + 1;
        const out = { ...base, type: "scale", answered: nums.length, mean: Math.round((nums.reduce((a, x) => a + x, 0) / nums.length) * 100) / 100, min: Math.min(...nums), max: Math.max(...nums), dist };
        if (out.max <= 10 && out.min >= 0 && (/recommend/i.test(g.q) || out.max > 5)) {
          const pro = nums.filter((x) => x >= 9).length, det = nums.filter((x) => x <= 6).length;
          Object.assign(out, { type: "nps", nps: Math.round(((pro - det) / nums.length) * 100), promoters: pct(pro, nums.length), passives: pct(nums.length - pro - det, nums.length), detractors: pct(det, nums.length) });
        }
        questions.push(out); continue;
      }
      if (!two) { // one column of choices
        const counts = new Map(); for (const v of keep.map((r) => str(r[g.cols[0]])).filter(Boolean)) counts.set(v, (counts.get(v) || 0) + 1);
        if (counts.size > 25) { questions.push({ ...base, type: "text", quotes: [...counts.keys()].map((t) => scrub(t).slice(0, 400)).slice(0, 150) }); continue; }
        const options = [...counts].map(([label, count]) => ({ label: scrub(label).slice(0, 160), count, share: pct(count, answered) }));
        questions.push({ ...base, type: "single", options, ...scaleStats(options) }); continue;
      }
    }
    // Matrix: "Row - Choice" sub-headers where rows repeat.
    const split = subs.map((s) => { const k = s.lastIndexOf(" - "); return k > 0 ? [s.slice(0, k).trim(), s.slice(k + 3).trim()] : null; });
    const rowNames = [...new Set(split.filter(Boolean).map((x) => x[0]))];
    if (split.every(Boolean) && rowNames.length >= 2 && rowNames.length < split.length) {
      const mrows = rowNames.map((rn) => {
        const cs = g.cols.filter((_, k) => split[k][0] === rn);
        const a = keep.filter((r) => cs.some((i) => !isBlank(r[i]))).length;
        const options = cs.map((i) => ({ label: scrub(split[g.cols.indexOf(i)][1]).slice(0, 160), count: keep.filter((r) => !isBlank(r[i])).length })).map((o) => ({ ...o, share: pct(o.count, a) }));
        const yes = options.find((o) => /^yes$/i.test(o.label)); const isYesNo = options.length === 2 && yes && options.some((o) => /^no$/i.test(o.label));
        return { row: scrub(rn).slice(0, 200), answered: a, options, ...(isYesNo ? { yes: yes.share } : scaleStats(options)) };
      });
      questions.push({ ...base, type: "matrix", rows: mrows }); continue;
    }
    // Choice question: one column per option (SurveyMonkey) – single or select-all.
    const other = g.cols.filter((i, k) => /other|please specify/i.test(subs[k]));
    const options = g.cols.filter((i) => !other.includes(i) || keep.every((r) => isBlank(r[i]) || str(r[i]) === sub[i])).map((i) => ({ label: scrub(sub[i] || qHead[i]).slice(0, 160), count: keep.filter((r) => !isBlank(r[i])).length }));
    const total = options.reduce((a, o) => a + o.count, 0);
    const multi = total > answered * 1.02 || /select all|all that apply|check all/i.test(g.q);
    const q = { ...base, type: multi ? "multi" : "single", options: options.map((o) => ({ ...o, share: pct(o.count, answered) })) };
    if (!multi) Object.assign(q, scaleStats(q.options));
    const otherText = other.flatMap((i) => keep.map((r) => str(r[i])).filter((t) => t && t !== sub[i])).map((t) => scrub(t).slice(0, 400)).slice(0, 60);
    if (otherText.length) q.other = otherText;
    questions.push(q);
  }
  if (!questions.length) throw new Error("No survey questions found in that file.");

  // Completed = answered the last closed question anyone was asked.
  const closed = groups.map((g, k) => [g, questions[k]]).filter(([, q]) => q.type !== "text" && q.answered > 0);
  const lastCols = closed.length ? closed[closed.length - 1][0].cols : [];
  const done = answeredBy(lastCols);
  const completed = done.filter(Boolean).length;
  // Screeners: an answer nobody who gave it went on to finish (e.g. "No" to "used a scented detergent?").
  closed.forEach(([g, q]) => {
    if (q.type !== "single" || completed === 0) return;
    const out = g.cols.filter((i) => { const who = keep.map((r, k) => !isBlank(r[i]) && k); const n = who.filter((x) => x !== false).length; return n >= Math.max(5, q.answered * 0.05) && who.every((x) => x === false || !done[x]); }).map((i) => sub[i] || str(keep.find((r) => !isBlank(r[i]))?.[i]));
    if (out.length && out.length < q.options.length) q.screened_out = out.map((x) => scrub(x).slice(0, 160));
  });

  const title = fileName.replace(/\.(xlsx|xls|csv)$/i, "").replace(/[_-]+/g, " ").replace(/^\w{8} /, "").trim();
  return {
    source: two ? "surveymonkey" : "export", title: title.slice(0, 140) || "Customer survey", file: fileName.slice(0, 200),
    fielded_from: dates.length ? day(new Date(Math.min(...dates))) : null, fielded_to: dates.length ? day(new Date(Math.max(...dates))) : null,
    respondents: body.length, excluded_low_quality: body.length - keep.length, qualified: keep.length, completed,
    headline: headlineOf(questions),
    questions: questions.slice(0, 80),
  };
}

export async function parseSurveyFile(file) {
  const X = await loadXLSX();
  let wb;
  try { wb = X.read(await file.arrayBuffer(), { type: "array", cellDates: true }); }
  catch { throw new Error("Couldn't open that file. Open it in Excel and save it again as .xlsx, or export the survey as CSV, then try again."); }
  const ws = wb.Sheets[wb.SheetNames[0]];
  const grid = X.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null });
  return parseSurveyGrid(grid, { fileName: file.name });
}

// The product a survey is about, from its questions ("…the Fragrance Free Pure Clean Dishwasher Tablets?").
export function surveyProductHint(s) {
  const t = (s.questions || []).map((q) => q.q).join(" ");
  const m = t.match(/(?:with|of|use[ds]?|the) (?:the |your )?([A-Z][\w'-]*(?: [A-Z][\w'-]*){1,7})/);
  return m ? m[1] : null;
}
