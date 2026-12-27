import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { clearDraftCopies, clearDraftCopy, hasDraftCopies, openDraft, readDraftCopy, writeDraftCopy } from "./draft-copy.ts";

// Like the browser's localStorage, stored keys are the object's own enumerable properties.
function createStorage() {
  return Object.create({
    getItem(key) { return Object.hasOwn(this, key) ? this[key] : null; },
    setItem(key, value) { this[key] = String(value); },
    removeItem(key) { delete this[key]; },
  });
}

const copy = { body: "書きかけの続き", baseBody: "書きかけ", savedAt: 1_766_620_800_000 };

beforeEach(() => {
  globalThis.window = { localStorage: createStorage() };
});

test("keeps one copy per account and group", () => {
  assert.equal(writeDraftCopy("aoi", "weekend", copy), true);
  assert.deepEqual(readDraftCopy("aoi", "weekend"), copy);
  assert.equal(readDraftCopy("aoi", "school"), null);
  assert.equal(readDraftCopy("haru", "weekend"), null);

  clearDraftCopy("aoi", "school");
  assert.deepEqual(readDraftCopy("aoi", "weekend"), copy);
  clearDraftCopy("aoi", "weekend");
  assert.equal(readDraftCopy("aoi", "weekend"), null);
});

test("clears every copy of one account and nothing else", () => {
  window.localStorage.setItem("sb-session", "another value");
  writeDraftCopy("aoi", "weekend", copy);
  writeDraftCopy("aoi", "school", copy);
  writeDraftCopy("haru", "weekend", copy);
  assert.equal(hasDraftCopies("aoi"), true);

  clearDraftCopies("aoi");
  assert.equal(hasDraftCopies("aoi"), false);
  assert.deepEqual(readDraftCopy("haru", "weekend"), copy);
  assert.equal(window.localStorage.getItem("sb-session"), "another value");
});

test("treats a damaged copy as missing", () => {
  for (const damaged of ["", "{", "null", "[]", '{"body":"x"}', '{"body":1,"baseBody":"","savedAt":1}', '{"body":"x","baseBody":"","savedAt":"soon"}']) {
    window.localStorage.setItem("tsuzuria-draft:aoi:weekend", damaged);
    assert.equal(readDraftCopy("aoi", "weekend"), null, damaged);
  }
});

test("reports that nothing was kept when the browser refuses to store", () => {
  window.localStorage.setItem = () => { throw new DOMException("full", "QuotaExceededError"); };
  assert.equal(writeDraftCopy("aoi", "weekend", copy), false);

  Object.defineProperty(window, "localStorage", { get() { throw new DOMException("blocked", "SecurityError"); } });
  assert.equal(writeDraftCopy("aoi", "weekend", copy), false);
  assert.equal(readDraftCopy("aoi", "weekend"), null);
  assert.equal(hasDraftCopies("aoi"), false);
  assert.doesNotThrow(() => { clearDraftCopy("aoi", "weekend"); clearDraftCopies("aoi"); });
});

test("opens the saved draft when there is no other text", () => {
  assert.deepEqual(openDraft(null, ""), { body: "" });
  assert.deepEqual(openDraft(null, "保存済み"), { body: "保存済み" });
  assert.deepEqual(openDraft({ ...copy, body: "保存済み" }, "保存済み"), { body: "保存済み" });
});

test("restores text written on top of the saved draft", () => {
  assert.deepEqual(openDraft(copy, "書きかけ"), { body: "書きかけの続き", restoredAt: copy.savedAt });
  assert.deepEqual(openDraft({ ...copy, baseBody: "" }, ""), { body: "書きかけの続き", restoredAt: copy.savedAt });
});

test("restores the copy when no draft is saved any more", () => {
  assert.deepEqual(openDraft(copy, ""), { body: "書きかけの続き", restoredAt: copy.savedAt });
});

test("lets the writer choose when the draft was saved elsewhere in the meantime", () => {
  assert.deepEqual(openDraft(copy, "別の端末で保存した文章"), { body: "別の端末で保存した文章", conflict: copy });
});
