export const MOBILE_ORIGIN = "https://onda.local";
export const MOBILE_HEADERS = "Content-Type, X-Onda-Native, X-Sp-Mode, X-Sp-User, X-Sp-Name, X-Sp-Avatar, X-Sp-Dc, X-Sp-Key";
export function isAllowedMobileOrigin(origin: string, extra = ""): boolean {
  return [MOBILE_ORIGIN, ...extra.split(",").map((value) => value.trim()).filter(Boolean)].includes(origin);
}
