export const businessProfilePath = (id: string) => "/businesses/" + encodeURIComponent(id) + "/profile";
export const firstAvailabilityPath = (id: string) => "/schedule/catalog?limit=1&tenant_id=" + encodeURIComponent(id);
export const favoritePath = (id: string) => "/account/favorites/" + encodeURIComponent(id);
