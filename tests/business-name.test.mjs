import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";

// Mike, Dec 30 2026: people see and read the DBA, RoofingnearmeSTL. The legal name is only in the data search engines read.
const files = readdirSync("src", { recursive: true }).map((f) => `src/${f}`).filter((f) => /\.tsx?$/.test(f));

test("the old company name with LLC is nowhere in the site code", () => {
  for (const file of files) assert.doesNotMatch(readFileSync(file, "utf8"), /Roofing Near Me STL LLC/i, file);
});

test("the legal name is used only for search engine data and the owner's assistant", () => {
  const allowed = new Set(["src/lib/business.ts", "src/lib/site-pages.ts", "src/lib/cockpit/prompt.ts"]);
  const used = files.filter((file) => /\bLEGAL_NAME\b|RoofingnearmeSTL LLC/i.test(readFileSync(file, "utf8")));
  assert.deepEqual(used.filter((file) => !allowed.has(file)), []);
  const pages = readFileSync("src/lib/site-pages.ts", "utf8");
  assert.deepEqual(pages.match(/.*\bLEGAL_NAME\b.*/g).filter((line) => !line.startsWith("import ")).map((line) => line.trim()), ["legalName: LEGAL_NAME,"]);
});
