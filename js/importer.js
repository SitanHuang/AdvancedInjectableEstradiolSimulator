(function (root, factory) {
  "use strict";

  const time = root.IET?.time || (
    typeof module === "object" && module.exports ? require("./time.js") : null
  );
  const api = factory(time);
  root.IET = root.IET || {};
  root.IET.importer = api;

  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function (time) {
  "use strict";

  if (!time) throw new Error("IET.time must be loaded before IET.importer");

  const DOSE_PATTERN = /(\d+(?:\.\d+)?)\s*mg\b/i;
  const TIMESTAMP_PATTERN = /(\d{1,2})\/(\d{1,2})\/(\d{2})\s+(\d{1,2}):(\d{2}):(\d{2})\s*(AM|PM)\b/gi;
  const OFFSET_TOLERANCE_HOURS = 1e-6;
  const DOSE_TOLERANCE_MG = 1e-9;

  function parseTimestamp(timestampText, timeZone, options) {
    TIMESTAMP_PATTERN.lastIndex = 0;
    const match = TIMESTAMP_PATTERN.exec(String(timestampText));
    if (!match) return null;

    let hour = Number(match[4]);
    if (hour < 1 || hour > 12) return null;
    const meridiem = match[7].toUpperCase();
    if (hour === 12) hour = 0;
    if (meridiem === "PM") hour += 12;

    const parts = {
      year: 2000 + Number(match[3]),
      month: Number(match[1]),
      day: Number(match[2]),
      hour,
      minute: Number(match[5]),
      second: Number(match[6])
    };

    try {
      return time.zonedDateTimeToInstant(parts, timeZone, options);
    } catch (_error) {
      return null;
    }
  }

  function lastTimestampMatch(line) {
    TIMESTAMP_PATTERN.lastIndex = 0;
    let last = null;
    for (const match of String(line).matchAll(TIMESTAMP_PATTERN)) last = match;
    return last;
  }

  function parseRow(line, lineNumber, timeZone, options) {
    const doseMatch = String(line).match(DOSE_PATTERN);
    if (!doseMatch) {
      return { error: { lineNumber, line, reason: "No dose in the form ‘X mg’ was found." } };
    }

    const doseMg = Number(doseMatch[1]);
    if (!Number.isFinite(doseMg) || doseMg <= 0) {
      return { error: { lineNumber, line, reason: "Dose must be greater than zero." } };
    }

    const timestampMatch = lastTimestampMatch(line);
    if (!timestampMatch) {
      return { error: { lineNumber, line, reason: "No M/D/YY h:mm:ss AM/PM timestamp was found." } };
    }

    const timestampText = timestampMatch[0];
    const date = parseTimestamp(timestampText, timeZone, options);
    if (!date) {
      return { error: { lineNumber, line, reason: `The final timestamp is invalid in ${timeZone}.` } };
    }

    return {
      row: {
        lineNumber,
        source: line,
        doseMg,
        timestampText,
        instantMs: date.getTime()
      }
    };
  }

  function isInjection(event) {
    return !event?.type || event.type === "injection";
  }

  function belongsToTarget(event, targetTrackId) {
    if (targetTrackId == null) return true;
    const eventTrackId = event?.trackId ?? event?.seriesId;
    // Events passed directly from a track generally do not repeat their track ID.
    return eventTrackId == null || eventTrackId === targetTrackId;
  }

  function isDuplicate(row, existingEvents, targetTrackId) {
    return existingEvents.some((event) => {
      if (!isInjection(event) || !belongsToTarget(event, targetTrackId)) return false;
      const eventOffset = Number(event.offsetHours);
      const eventDose = Number(event.doseMg);
      return (
        Number.isFinite(eventOffset) &&
        Number.isFinite(eventDose) &&
        Math.abs(eventOffset - row.offsetHours) <= OFFSET_TOLERANCE_HOURS &&
        Math.abs(eventDose - row.doseMg) <= DOSE_TOLERANCE_MG
      );
    });
  }

  /**
   * Parses injection-history text into project-ready injection events.
   *
   * Options:
   * - timeZone: IANA zone used to interpret source wall times.
   * - projectEpoch/epoch: Date, epoch milliseconds, or ISO timestamp. If omitted,
   *   the earliest parsed injection becomes offset zero.
   * - existingEvents: events used to mark duplicate candidates.
   * - targetTrackId/targetSeriesId: limits duplicate checks to the chosen track.
   * - disambiguation: "earlier" (default), "later", or "reject" for repeated
   *   fall-back wall times.
   */
  function parsePastedLog(textInput, options) {
    const config = options || {};
    const timeZone = config.timeZone || config.timezone || time.DEFAULT_TIME_ZONE;
    const errors = [];
    const parsedRows = [];

    if (!time.isValidTimeZone(timeZone)) {
      return {
        timeZone,
        epochMs: null,
        rows: [],
        parsedRows: [],
        importableRows: [],
        duplicates: [],
        events: [],
        errors: [{ lineNumber: null, line: "", reason: `Unknown IANA time zone: ${timeZone}` }]
      };
    }

    const lines = String(textInput ?? "").split(/\r?\n/);
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index].trim();
      if (!line) continue;
      const parsed = parseRow(line, index + 1, timeZone, {
        disambiguation: config.disambiguation || "earlier"
      });
      if (parsed.error) errors.push(parsed.error);
      else parsedRows.push(parsed.row);
    }

    parsedRows.sort((a, b) => a.instantMs - b.instantMs || a.lineNumber - b.lineNumber);

    let epochMs = null;
    const configuredEpoch = config.projectEpoch ?? config.epoch;
    if (configuredEpoch != null && configuredEpoch !== "") {
      try {
        epochMs = time.toEpochMilliseconds(configuredEpoch);
      } catch (error) {
        errors.unshift({ lineNumber: null, line: "", reason: error.message });
        return {
          timeZone,
          epochMs: null,
          rows: [],
          parsedRows: [],
          importableRows: [],
          duplicates: [],
          events: [],
          errors
        };
      }
    } else if (parsedRows.length) {
      epochMs = parsedRows[0].instantMs;
    }

    const existingEvents = Array.isArray(config.existingEvents) ? config.existingEvents : [];
    const targetTrackId = config.targetTrackId ?? config.targetSeriesId ?? null;
    const rows = parsedRows.map((row) => {
      const withOffset = {
        ...row,
        offsetHours: time.instantToOffsetHours(row.instantMs, epochMs)
      };
      return { ...withOffset, duplicate: isDuplicate(withOffset, existingEvents, targetTrackId) };
    });
    const duplicates = rows.filter((row) => row.duplicate);
    const importableRows = rows.filter((row) => !row.duplicate);
    const events = importableRows.map((row) => ({
      type: "injection",
      offsetHours: row.offsetHours,
      doseMg: row.doseMg
    }));

    return {
      timeZone,
      epochMs,
      rows,
      parsedRows: rows,
      importableRows,
      duplicates,
      events,
      errors
    };
  }

  return Object.freeze({
    OFFSET_TOLERANCE_HOURS,
    DOSE_TOLERANCE_MG,
    parseTimestamp,
    parseRow,
    parsePastedLog,
    parseInjectionHistory: parsePastedLog
  });
});
