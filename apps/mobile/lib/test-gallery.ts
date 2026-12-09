// Local synthetic media only. The server remains authoritative for approval and bytes.
export const GALLERY_TTL_MS = 30_000;
const MAX_MANIFEST = 1024;
const MAX_PNG = 4 * 1024 * 1024;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export function testGalleryEndpoint(base: string, business: string, enabled: boolean): string | null {
  if (!enabled || !uuid.test(business)) return null;
  // No hosted origin, credentials, query, or arbitrary path. Device access is via
  // an explicitly configured loopback development connection, not a LAN server.
  if (!/^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}\/?$/.test(base)) return null;
  try {
    const origin = new URL(base).origin;
    return origin + "/api/v1/businesses/" + business + "/test-gallery";
  } catch { return null; }
}
export function galleryIds(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > 6) throw new Error("Invalid gallery manifest.");
  const ids = new Set<string>();
  for (const item of value) {
    const id = item?.media_id;
    if (typeof id !== "string" || !uuid.test(id) || ids.has(id)) throw new Error("Invalid gallery entry.");
    ids.add(id);
  }
  return [...ids];
}
// Structural type shared by Expo streaming fetch and Node test Responses.
type ByteReader = {read(): Promise<{done: boolean; value?: Uint8Array}>; cancel(): Promise<void>; releaseLock(): void};
type GalleryResponse = {ok: boolean; url: string; headers: {get(name: string): string | null}; body: {getReader(): ByteReader} | null};
export type GalleryFetch = (url: string, options: {method: "GET"; credentials: "omit"; redirect: "error"; cache: "no-store"; signal: AbortSignal; headers: {Accept: string}}) => Promise<GalleryResponse>;
async function boundedBytes(response: GalleryResponse, expectedUrl: string, mime: string, ceiling: number): Promise<Uint8Array> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Streaming response unavailable.");
  const length = response.headers.get("Content-Length");
  try {
    if (!response.ok || response.url !== expectedUrl || response.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !== mime
        || (length !== null && (!/^\d+$/.test(length) || Number(length) > ceiling))) throw new Error("Invalid gallery response.");
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      if (!value) throw new Error("Invalid gallery stream.");
      total += value.byteLength;
      if (total > ceiling) throw new Error("Gallery response exceeds limit.");
      chunks.push(value);
    }
    if (!total || (length !== null && total !== Number(length))) throw new Error("Incomplete gallery response.");
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return bytes;
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
}
export function validGalleryPng(bytes: Uint8Array): boolean {
  if (bytes.length < 58 || bytes.length > MAX_PNG || ![137,80,78,71,13,10,26,10].every((b,i)=>bytes[i]===b)) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 8;
  // Accept only the three chunks emitted by the existing sanitized PNG worker.
  for (const kind of ["IHDR", "IDAT", "IEND"]) {
    if (offset + 12 > bytes.length) return false;
    const length = view.getUint32(offset), end = offset + 8 + length;
    if (end + 4 > bytes.length || !Array.from(kind).every((c,i)=>bytes[offset+4+i]===c.charCodeAt(0))) return false;
    if (kind === "IHDR") {
      if (length !== 13) return false;
      const w = view.getUint32(offset+8), h = view.getUint32(offset+12);
      if (w<1 || h<1 || w>2048 || h>2048 || w*h>2_000_000 || ![8,6,0,0,0].every((b,i)=>bytes[offset+16+i]===b)) return false;
    } else if (kind === "IDAT" ? length === 0 : length !== 0) return false;
    offset = end + 4;
  }
  return offset === bytes.length;
}
function dataUri(bytes: Uint8Array): string {
  // Only bounded, server-verified PNG bytes reach the native image component.
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const parts: string[] = [];
  let part = "";
  for (let i=0;i<bytes.length;i+=3) {
    const a=bytes[i], b=bytes[i+1]??0, c=bytes[i+2]??0;
    part += alphabet[a>>2]+alphabet[((a&3)<<4)|(b>>4)]+(i+1<bytes.length?alphabet[((b&15)<<2)|(c>>6)]:"=")+(i+2<bytes.length?alphabet[c&63]:"=");
    if (part.length >= 8192) { parts.push(part); part=""; }
  }
  parts.push(part);
  return "data:image/png;base64,"+parts.join("");
}
export type GalleryPhoto = {uri: string; id: string; index: number; count: number};
export async function loadGalleryPhoto(fetcher: GalleryFetch, endpoint: string, index: number, signal: AbortSignal): Promise<GalleryPhoto | null> {
  const options = {method:"GET", credentials:"omit", redirect:"error", cache:"no-store", signal} as const;
  const manifest = await boundedBytes(await fetcher(endpoint,{...options,headers:{Accept:"application/json"}}),endpoint,"application/json",MAX_MANIFEST);
  // The manifest contains only ASCII UUIDs and JSON syntax; no arbitrary labels or URLs.
  if (manifest.some(b=>b>127)) throw new Error("Invalid gallery manifest encoding.");
  const ids = galleryIds(JSON.parse(String.fromCharCode(...manifest)));
  if (signal.aborted || !ids.length) return null;
  const position = Math.max(0,Math.min(ids.length-1,index));
  const id = ids[position], url = endpoint+"/"+id;
  const bytes = await boundedBytes(await fetcher(url,{...options,headers:{Accept:"image/png"}}),url,"image/png",MAX_PNG);
  if (signal.aborted) return null;
  if (!validGalleryPng(bytes)) throw new Error("Invalid sanitized photo.");
  return {uri:dataUri(bytes),id,index:position,count:ids.length};
}
