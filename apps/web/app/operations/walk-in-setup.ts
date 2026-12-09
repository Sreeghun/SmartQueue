const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export function walkInSetupHref(tenant: string, service: string) {
  if (!uuid.test(tenant) || !uuid.test(service)) return null;
  const query = new URLSearchParams({tab: "configuration", reserve_business: tenant, reserve_service: service});
  return "/operations?" + query.toString();
}

export function requestedWalkInSetup(search: string) {
  const query = new URLSearchParams(search);
  if (query.get("tab") !== "configuration") return null;
  const tenant = query.get("reserve_business");
  const service = query.get("reserve_service");
  if (!tenant || !service || !uuid.test(tenant) || !uuid.test(service)) return null;
  return {tenant, service};
}
