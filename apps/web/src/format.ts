/**
 * Date and time formatting in the active interface language. The language
 * provider calls setLocale() before its children render.
 */
let locale = "lv-LV";
const formatters = new Map<string, { dateTime: Intl.DateTimeFormat; time: Intl.DateTimeFormat }>();

export function setLocale(next: string): void {
  locale = next;
}

function current() {
  let entry = formatters.get(locale);
  if (!entry) {
    entry = {
      dateTime: new Intl.DateTimeFormat(locale, {
        year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
      }),
      time: new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
    };
    formatters.set(locale, entry);
  }
  return entry;
}

export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : current().dateTime.format(date);
}

export function formatTime(date: Date): string {
  return current().time.format(date);
}

/** 0x1234…cdef for long hex values; the full value stays in the title. */
export function shortHex(value: string, keep = 6): string {
  return value.length > keep * 2 + 3 ? `${value.slice(0, keep + 2)}…${value.slice(-keep)}` : value;
}
