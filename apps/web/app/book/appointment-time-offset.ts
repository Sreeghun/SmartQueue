// Local clock labels can repeat when daylight saving ends. Include the
// offset of the actual slot instant so both choices remain identifiable.
export function appointmentTimeOffset(value: string, timezone: string): string {
  const name = new Intl.DateTimeFormat("en-IN", {timeZone: timezone, timeZoneName: "longOffset"})
    .formatToParts(new Date(value)).find(part => part.type === "timeZoneName")?.value;
  return name?.replace(/^GMT/, "UTC") ?? "";
}
