(function (root, factory) {
  "use strict";

  const api = factory();
  root.IET = root.IET || {};
  root.IET.time = api;

  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const DEFAULT_TIME_ZONE = "America/Los_Angeles";
  const MS_PER_HOUR = 60 * 60 * 1000;
  const formatterCache = new Map();

  function getFormatter(timeZone) {
    if (!formatterCache.has(timeZone)) {
      formatterCache.set(
        timeZone,
        new Intl.DateTimeFormat("en-US-u-ca-gregory-nu-latn", {
          timeZone,
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
          hourCycle: "h23"
        })
      );
    }
    return formatterCache.get(timeZone);
  }

  function isValidTimeZone(timeZone) {
    if (typeof timeZone !== "string" || !timeZone.trim()) return false;
    try {
      getFormatter(timeZone).format(new Date(0));
      return true;
    } catch (_error) {
      return false;
    }
  }

  function assertTimeZone(timeZone) {
    if (!isValidTimeZone(timeZone)) {
      throw new RangeError(`Unknown IANA time zone: ${String(timeZone)}`);
    }
  }

  function zonedParts(instant, timeZone) {
    assertTimeZone(timeZone);
    const date = instant instanceof Date ? instant : new Date(instant);
    if (!Number.isFinite(date.getTime())) throw new RangeError("Invalid instant");

    const values = {};
    for (const part of getFormatter(timeZone).formatToParts(date)) {
      if (/^(year|month|day|hour|minute|second)$/.test(part.type)) {
        values[part.type] = Number(part.value);
      }
    }
    return values;
  }

  function getTimeZoneOffsetMinutes(instant, timeZone) {
    const date = instant instanceof Date ? instant : new Date(instant);
    const instantMs = date.getTime();
    const parts = zonedParts(date, timeZone);
    const displayedAsUtc = Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second
    );
    return (displayedAsUtc - Math.floor(instantMs / 1000) * 1000) / 60000;
  }

  function validateWallParts(parts) {
    const normalized = {
      year: Number(parts.year ?? parts.y),
      month: Number(parts.month ?? parts.mo),
      day: Number(parts.day ?? parts.d),
      hour: Number(parts.hour ?? parts.h ?? 0),
      minute: Number(parts.minute ?? parts.mi ?? 0),
      second: Number(parts.second ?? parts.s ?? 0)
    };

    if (!Object.values(normalized).every(Number.isInteger)) {
      throw new RangeError("Date-time fields must be integers");
    }
    if (
      normalized.year < 1 ||
      normalized.month < 1 ||
      normalized.month > 12 ||
      normalized.day < 1 ||
      normalized.day > 31 ||
      normalized.hour < 0 ||
      normalized.hour > 23 ||
      normalized.minute < 0 ||
      normalized.minute > 59 ||
      normalized.second < 0 ||
      normalized.second > 59
    ) {
      throw new RangeError("Date-time field is out of range");
    }

    const calendarCheck = new Date(
      Date.UTC(
        normalized.year,
        normalized.month - 1,
        normalized.day,
        normalized.hour,
        normalized.minute,
        normalized.second
      )
    );
    if (
      calendarCheck.getUTCFullYear() !== normalized.year ||
      calendarCheck.getUTCMonth() + 1 !== normalized.month ||
      calendarCheck.getUTCDate() !== normalized.day
    ) {
      throw new RangeError("Invalid calendar date");
    }
    return normalized;
  }

  function sameWallTime(a, b) {
    return (
      a.year === b.year &&
      a.month === b.month &&
      a.day === b.day &&
      a.hour === b.hour &&
      a.minute === b.minute &&
      a.second === b.second
    );
  }

  /**
   * Converts a wall-clock date/time in an IANA time zone into a Date.
   * Ambiguous fall-back times select the earlier instant unless
   * options.disambiguation is "later" or "reject". Nonexistent spring-forward
   * wall times are rejected.
   */
  function zonedDateTimeToInstant(parts, timeZone, options) {
    const wall = validateWallParts(parts || {});
    assertTimeZone(timeZone);
    const disambiguation = options?.disambiguation || "earlier";
    if (!["earlier", "later", "reject"].includes(disambiguation)) {
      throw new RangeError(`Unsupported disambiguation: ${disambiguation}`);
    }

    const wallAsUtc = Date.UTC(
      wall.year,
      wall.month - 1,
      wall.day,
      wall.hour,
      wall.minute,
      wall.second
    );
    const offsets = new Set();

    // Sampling around the requested wall time captures both sides of DST
    // transitions as well as zones with half-hour or quarter-hour offsets.
    for (let deltaHours = -48; deltaHours <= 48; deltaHours += 6) {
      offsets.add(getTimeZoneOffsetMinutes(wallAsUtc + deltaHours * MS_PER_HOUR, timeZone));
    }

    const candidates = [];
    for (const offsetMinutes of offsets) {
      const candidateMs = wallAsUtc - offsetMinutes * 60000;
      if (sameWallTime(zonedParts(candidateMs, timeZone), wall)) {
        candidates.push(candidateMs);
      }
    }
    const uniqueCandidates = [...new Set(candidates)].sort((a, b) => a - b);

    if (!uniqueCandidates.length) {
      throw new RangeError(`The local time does not exist in ${timeZone}`);
    }
    if (uniqueCandidates.length > 1 && disambiguation === "reject") {
      throw new RangeError(`The local time is ambiguous in ${timeZone}`);
    }

    const chosen = disambiguation === "later"
      ? uniqueCandidates[uniqueCandidates.length - 1]
      : uniqueCandidates[0];
    return new Date(chosen);
  }

  function toEpochMilliseconds(value) {
    if (value instanceof Date) value = value.getTime();
    if (typeof value === "string" && value.trim()) value = Date.parse(value);
    const result = Number(value);
    if (!Number.isFinite(result)) throw new RangeError("Invalid project epoch");
    return result;
  }

  function instantToOffsetHours(instant, epoch) {
    const instantMs = toEpochMilliseconds(instant);
    const epochMs = toEpochMilliseconds(epoch);
    return (instantMs - epochMs) / MS_PER_HOUR;
  }

  function offsetHoursToInstant(offsetHours, epoch) {
    const offset = Number(offsetHours);
    if (!Number.isFinite(offset)) throw new RangeError("Invalid hour offset");
    return new Date(toEpochMilliseconds(epoch) + offset * MS_PER_HOUR);
  }

  return Object.freeze({
    DEFAULT_TIME_ZONE,
    MS_PER_HOUR,
    isValidTimeZone,
    getTimeZoneOffsetMinutes,
    zonedParts,
    zonedDateTimeToInstant,
    toEpochMilliseconds,
    instantToOffsetHours,
    offsetHoursToInstant
  });
});
