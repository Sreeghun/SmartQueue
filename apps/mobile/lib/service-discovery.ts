export const SERVICE_SEARCH_MAX_LENGTH = 80;
export const serviceFilterText = (value: string) =>
  Array.from(value.replace(/[\uD800-\uDFFF]/gu, "\uFFFD")).slice(0, SERVICE_SEARCH_MAX_LENGTH).join("").trim();

export function withServiceFilter(path: string, value: string) {
  const query = serviceFilterText(value);
  return query ? path + (path.includes("?") ? "&" : "?") + "service=" + encodeURIComponent(query) : path;
}
