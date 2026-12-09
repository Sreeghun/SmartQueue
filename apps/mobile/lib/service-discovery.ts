export const SERVICE_SEARCH_MAX_LENGTH = 80;
export const serviceFilterText = (value: string) =>
  Array.from(value.replace(/[\uD800-\uDFFF]/gu, "\uFFFD")).slice(0, SERVICE_SEARCH_MAX_LENGTH).join("").trim();

export function withServiceFilter(path: string, value: string) {
  const query = serviceFilterText(value);
  return query ? path + (path.includes("?") ? "&" : "?") + "service=" + encodeURIComponent(query) : path;
}


export const LOCALITY_SEARCH_MAX_LENGTH = 200;
export const localityFilterText = (value: string) =>
  Array.from(value.replace(/\u0000/g, "").replace(/[\uD800-\uDFFF]/gu, "\uFFFD"))
    .slice(0, LOCALITY_SEARCH_MAX_LENGTH).join("").trim();

export function withDiscoveryFilters(path: string, service: string, locality: string) {
  const route = withServiceFilter(path, service);
  const text = localityFilterText(locality);
  return text ? route + (route.includes("?") ? "&" : "?") + "locality=" + encodeURIComponent(text) : route;
}
