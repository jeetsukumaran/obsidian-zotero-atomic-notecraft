  function boundary(year: number, month = 1, day = 1) {
    const date = new Date(0);
    date.setFullYear(year, month - 1, day);
    date.setHours(0, 0, 0, 0);
    return date.getTime();
  }
  export function dateInterval(value: string): [number, number] | null {
    const text = String(value).trim();
    // Actual timestamps have a known instant; never guess the timezone.
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(text)) {
      const time = Date.parse(text);
      return Number.isFinite(time) ? [time, time] : null;
    }
    const match = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(text);
    if (!match) return null;
    const year = Number(match[1]), month = Number(match[2] || 0), day = Number(match[3] || 0);
    if (!year || month > 12 || day > 31 || (!month && day)) return null;
    const start = boundary(year, month || 1, day || 1);
    const check = new Date(start);
    if (check.getFullYear() !== year || (month && check.getMonth() + 1 !== month)
      || (day && check.getDate() !== day)) return null;
    const end = !month ? boundary(year + 1) : !day ? boundary(year, month + 1) : boundary(year, month, day + 1);
    return [start, end - 1];
  }
  export function compareDates(value: string, operator: string, target: string, isYear = false): boolean {
    if (isYear) {
      if (!/^\d{4}$/.test(String(value)) || !/^\d{4}$/.test(String(target))) return false;
      const a = Number(value), b = Number(target);
      return operator === "<" ? a < b : operator === ">" ? a > b
        : operator === "<=" ? a <= b : operator === ">=" ? a >= b : a === b;
    }
    const a = dateInterval(value), b = dateInterval(target);
    if (!a || !b) return false;
    if (operator === "<") return a[1] < b[0];
    if (operator === ">") return a[0] > b[1];
    if (operator === "<=") return a[1] <= b[1];
    if (operator === ">=") return a[0] >= b[0];
    return a[0] >= b[0] && a[1] <= b[1];
  }
