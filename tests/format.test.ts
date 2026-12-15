import test from "node:test";
import assert from "node:assert/strict";
import { collectActiveSessionIds, responseData, summarizeMessage } from "../src/format.js";

test("collectActiveSessionIds accepts array response", () => {
  assert.deepEqual([...collectActiveSessionIds([{ id: "ses_1" }, { sessionID: "ses_2" }])].sort(), ["ses_1", "ses_2"]);
});

test("collectActiveSessionIds accepts ID-keyed active map", () => {
  assert.deepEqual([...collectActiveSessionIds({ ses_1: { type: "running" }, ses_2: { type: "idle" } })], ["ses_1"]);
});

test("responseData unwraps API data arrays", () => {
  assert.deepEqual(responseData({ data: [{ id: "a" }] }), [{ id: "a" }]);
});

test("summarizeMessage extracts assistant text parts", () => {
  const summary = summarizeMessage({ info: { id: "msg_1", role: "assistant" }, parts: [{ type: "text", text: "WORKER_OK" }] });
  assert.equal(summary.id, "msg_1");
  assert.equal(summary.role, "assistant");
  assert.equal(summary.text, "WORKER_OK");
});
