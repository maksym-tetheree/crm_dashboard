import assert from "node:assert/strict";
import test from "node:test";
import { readWidgetUserId } from "./widget-user.ts";

test("user_id is read from the page query string", () => {
  assert.equal(readWidgetUserId("?user_id=55406540000001110001"), "55406540000001110001");
  assert.equal(readWidgetUserId("user_id=55406540000001110001&other=1"), "55406540000001110001");
  assert.equal(readWidgetUserId("?stage=Sent"), "");
  assert.equal(readWidgetUserId(""), "");
});
