import assert from "node:assert/strict";
import test from "node:test";
import { describeError, parseConnectionResponse, readConnectionRecord } from "./zoho-response.ts";

test("unwraps a connection payload whose COQL body is a JSON string", () => {
  const payload = parseConnectionResponse({
    code: "SUCCESS",
    status: "success",
    message: "Connection invoked successfully",
    details: {
      CODE: 200,
      statusMessage: JSON.stringify({
        data: [{ id: "1", Deal_Name: "Claim" }],
        info: { more_records: false },
      }),
    },
  });
  assert.equal(payload.data?.[0] && (payload.data[0] as { id: string }).id, "1");
  assert.equal(payload.info?.more_records, false);
});

test("accepts a direct CRM.API.coql response", () => {
  const payload = parseConnectionResponse({
    data: [{ id: "9" }],
    info: { more_records: true },
  });
  assert.equal(payload.data?.length, 1);
  assert.equal(payload.info?.more_records, true);
});

test("treats an empty COQL page as no rows", () => {
  assert.deepEqual(parseConnectionResponse({ code: "SUCCESS", details: { CODE: 204 } }), { data: [] });
  assert.deepEqual(parseConnectionResponse({ code: "NO_DATA", message: "no records" }), { data: [] });
});

test("does not treat a success acknowledgement with no rows as an empty claim list", () => {
  assert.throws(
    () =>
      parseConnectionResponse({
        code: "SUCCESS",
        status: "success",
        message: "Connection invoked successfully",
        details: { CODE: 200, message: "action completed successfully" },
      }),
    /no data array/,
  );
});

test("reads Authentication failed nested inside a successful connection reply", () => {
  assert.throws(
    () =>
      parseConnectionResponse({
        code: "SUCCESS",
        status: "success",
        message: "Connection invoked successfully",
        details: {
          statusMessage: {
            code: "AUTHENTICATION_FAILURE",
            details: {},
            message: "Authentication failed",
            status: "error",
          },
          status: "true",
        },
      }),
    /Authentication failed/,
  );
});

test("does not print an object error as [object Object]", () => {
  assert.throws(
    () =>
      parseConnectionResponse({
        code: "INVALID_DATA",
        status: "error",
        message: { message: "Unsupported field No_of_Resubmissions" },
      }),
    (error: unknown) => {
      assert.match(error instanceof Error ? error.message : "", /Unsupported field No_of_Resubmissions/);
      assert.doesNotMatch(error instanceof Error ? error.message : "", /\[object Object\]/);
      return true;
    },
  );
});

test("describes a thrown Zoho object instead of [object Object]", () => {
  const message = describeError({
    code: "AUTHENTICATION_FAILURE",
    message: "Authentication failed",
    status: "error",
  });
  assert.equal(message, "Authentication failed");
  assert.doesNotMatch(message, /\[object Object\]/);
});

test("surfaces Authentication failed from the connection", () => {
  assert.throws(
    () =>
      parseConnectionResponse({
        code: "AUTHENTICATION_FAILURE",
        status: "error",
        message: "Authentication failed",
      }),
    /Authentication failed/,
  );
});

test("reads related lists nested inside a successful connection reply", () => {
  const record = readConnectionRecord({
    code: "SUCCESS",
    message: "Connection invoked successfully",
    details: {
      statusMessage: JSON.stringify({
        related_lists: [{ api_name: "Claim_Stage_History" }],
      }),
    },
  });
  assert.equal((record.related_lists as { api_name: string }[])[0].api_name, "Claim_Stage_History");
});

test("reads Authentication failed from a settings reply", () => {
  assert.throws(
    () =>
      readConnectionRecord({
        code: "SUCCESS",
        details: { statusMessage: { code: "AUTHENTICATION_FAILURE", message: "Authentication failed" } },
      }),
    /Authentication failed/,
  );
});
