"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const time = require("../js/time.js");
const importer = require("../js/importer.js");

test("converts Pacific local timestamps correctly across spring DST", () => {
  const before = importer.parseTimestamp("3/8/26 1:30:00 AM", "America/Los_Angeles");
  const after = importer.parseTimestamp("3/8/26 3:30:00 AM", "America/Los_Angeles");

  assert.equal(before.toISOString(), "2026-03-08T09:30:00.000Z");
  assert.equal(after.toISOString(), "2026-03-08T10:30:00.000Z");
  assert.equal((after - before) / time.MS_PER_HOUR, 1);
  assert.equal(importer.parseTimestamp("3/8/26 2:30:00 AM", "America/Los_Angeles"), null);
});

test("handles ambiguous fall DST timestamps deterministically", () => {
  const earlier = importer.parseTimestamp("11/1/26 1:30:00 AM", "America/Los_Angeles");
  const later = importer.parseTimestamp(
    "11/1/26 1:30:00 AM",
    "America/Los_Angeles",
    { disambiguation: "later" }
  );

  assert.equal(earlier.toISOString(), "2026-11-01T08:30:00.000Z");
  assert.equal(later.toISOString(), "2026-11-01T09:30:00.000Z");
});

test("supports selectable IANA zones", () => {
  const newYork = importer.parseTimestamp("7/1/26 12:00:00 PM", "America/New_York");
  const losAngeles = importer.parseTimestamp("7/1/26 12:00:00 PM", "America/Los_Angeles");

  assert.equal(newYork.toISOString(), "2026-07-01T16:00:00.000Z");
  assert.equal(losAngeles.toISOString(), "2026-07-01T19:00:00.000Z");
});

test("takes the first mg value and final timestamp on each row", () => {
  const text = [
    "6/4/26 12:45:33 AM Thu\t1.4 mg / 0.07 ml\t6/4/26 2:39:03 AM Thu",
    "6/7/26 2:39:03 PM Sun\t1.2 mg / 99 mg\t6/7/26 5:12:39 PM Sun"
  ].join("\n");
  const result = importer.parsePastedLog(text, {
    timeZone: "America/Los_Angeles",
    projectEpoch: "2026-06-04T09:39:03.000Z"
  });

  assert.equal(result.errors.length, 0);
  assert.deepEqual(result.rows.map((row) => row.doseMg), [1.4, 1.2]);
  assert.deepEqual(result.rows.map((row) => row.timestampText), [
    "6/4/26 2:39:03 AM",
    "6/7/26 5:12:39 PM"
  ]);
  assert.deepEqual(result.events, [
    { type: "injection", offsetHours: 0, doseMg: 1.4 },
    { type: "injection", offsetHours: 86.56, doseMg: 1.2 }
  ]);
});

test("reports malformed nonempty rows without discarding valid rows", () => {
  const result = importer.parsePastedLog([
    "Scheduled Time\tDose\tReference Time",
    "1.0 mg but no timestamp",
    "7/1/26 9:00:00 AM Wed\t1 mg\t7/1/26 10:00:00 AM Wed"
  ].join("\n"));

  assert.equal(result.rows.length, 1);
  assert.equal(result.errors.length, 2);
  assert.deepEqual(result.errors.map((error) => error.lineNumber), [1, 2]);
  assert.equal(result.events[0].offsetHours, 0);
});

test("sorts parsed rows and derives an epoch from the earliest when omitted", () => {
  const result = importer.parsePastedLog([
    "1 mg\t7/2/26 10:00:00 AM",
    "2 mg\t7/1/26 10:00:00 AM"
  ].join("\n"));

  assert.deepEqual(result.rows.map((row) => row.doseMg), [2, 1]);
  assert.deepEqual(result.rows.map((row) => row.offsetHours), [0, 24]);
});

test("marks exact target-track injection duplicates and skips them from events", () => {
  const input = "1 mg\t7/1/26 10:00:00 AM";
  const projectEpoch = "2026-07-01T17:00:00.000Z";
  const existingEvents = [
    { type: "forceSteadyState", offsetHours: 0, doseMg: 1, trackId: "target" },
    { type: "injection", offsetHours: 0, doseMg: 1, trackId: "other" },
    { type: "injection", offsetHours: 0.0000005, doseMg: 1, trackId: "target" }
  ];
  const result = importer.parsePastedLog(input, {
    projectEpoch,
    targetTrackId: "target",
    existingEvents
  });

  assert.equal(result.rows[0].duplicate, true);
  assert.equal(result.duplicates.length, 1);
  assert.deepEqual(result.events, []);
});

test("does not mark different doses or out-of-tolerance times as duplicates", () => {
  const input = "1 mg\t7/1/26 10:00:00 AM";
  const projectEpoch = "2026-07-01T17:00:00.000Z";
  const result = importer.parsePastedLog(input, {
    projectEpoch,
    existingEvents: [
      { type: "injection", offsetHours: 0, doseMg: 1.1 },
      { type: "injection", offsetHours: 0.000002, doseMg: 1 }
    ]
  });

  assert.equal(result.rows[0].duplicate, false);
  assert.equal(result.events.length, 1);
});

test("returns preview errors for invalid zones and invalid project epochs", () => {
  const invalidZone = importer.parsePastedLog("1 mg\t7/1/26 10:00:00 AM", {
    timeZone: "Mars/Olympus_Mons"
  });
  const invalidEpoch = importer.parsePastedLog("1 mg\t7/1/26 10:00:00 AM", {
    projectEpoch: "not-a-date"
  });

  assert.match(invalidZone.errors[0].reason, /Unknown IANA time zone/);
  assert.match(invalidEpoch.errors[0].reason, /Invalid project epoch/);
  assert.deepEqual(invalidEpoch.events, []);
});
