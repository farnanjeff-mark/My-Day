// Turns a published calendar feed (.ics) into the events between two times, in Google's shape.
export function houseEvents(ICAL: any, text: string, from: Date, to: Date) {
  const root = new ICAL.Component(ICAL.parse(text));
  for (const zone of root.getAllSubcomponents("vtimezone")) ICAL.TimezoneService.register(zone);
  const all = root.getAllSubcomponents("vevent");
  const changed = all.filter((v: any) => v.hasProperty("recurrence-id"));
  const masters = all.filter((v: any) => !v.hasProperty("recurrence-id"));
  const uidOf = (v: any) => v.getFirstPropertyValue("uid");
  const known = new Set(masters.map(uidOf));
  const out: any[] = [];
  const stamp = (t: any) => t.isDate ? { date: t.toString() } : { dateTime: t.toJSDate().toISOString() };
  const add = (item: any, start: any, end: any) => {
    if (String(item.component.getFirstPropertyValue("status")).toUpperCase() === "CANCELLED") return;
    const s = start.toJSDate(), e = end.toJSDate();
    if (s >= to || (e <= from && s < from)) return;
    out.push({ id: item.uid + "/" + start.toString(), summary: item.summary || "", location: item.location || "", start: stamp(start), end: stamp(end) });
  };
  // Changed single dates of a series that the feed no longer includes are shown on their own.
  for (const v of masters.concat(changed.filter((v: any) => !known.has(uidOf(v))))) {
    const event = new ICAL.Event(v, { exceptions: changed.filter((x: any) => x !== v && uidOf(x) === uidOf(v)) });
    if (!event.startDate) continue;
    if (!event.isRecurring() || v.hasProperty("recurrence-id")) { add(event, event.startDate, event.endDate); continue; }
    const series = event.iterator();
    const stop = to.getTime() + 90 * 86400000;
    for (let i = 0, next = series.next(); next && i < 20000 && next.toJSDate().getTime() < stop; i++, next = series.next()) {
      const one = event.getOccurrenceDetails(next);
      add(one.item, one.startDate, one.endDate);
    }
  }
  return out.sort((a, b) => String(a.start.dateTime || a.start.date).localeCompare(String(b.start.dateTime || b.start.date)));
}
