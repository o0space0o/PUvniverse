const catalogue = new Map([
  ["9PKBCDX84H88", { key: "lost-in-space-v1", offer: "puvalbum20261222", size: 21679882 }],
  ["9P8CCLTGBG29", { key: "voices-in-orbit-v1", offer: "puvalbum20261223", size: 23536685 }],
]);
const publisherUser = "PUvniverse";
const storeResource = "https://onestore.microsoft.com";
const parent = "9MZ6WTZ6CT1P";
const prefix = "/music-packs/v1/";
const maxProof = 16384;
const timeout = () => AbortSignal.timeout(10000);
const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const reply = (status, body = null) => new Response(body, { status, headers });

async function readKey(request) {
  if (!request.body) return null;
  const reader = request.body.getReader();
  const text = new TextDecoder();
  let key = "", bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxProof) return null;
      key += text.decode(value, { stream: true });
    }
    key += text.decode();
    return /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(key) ? key : null;
  } finally {
    if (bytes > maxProof) await reader.cancel();
    reader.releaseLock();
  }
}

export function createMusicPackService(upstream = fetch) {
  // Cache only publisher credentials. Never retain Store users' keys or account data.
  const tokens = new Map();
  async function grant(env, resource) {
    const data = new URLSearchParams({
      grant_type: "client_credentials",
      client_id: env.STORE_CLIENT_ID,
      client_secret: env.STORE_CLIENT_SECRET,
      resource,
    });
    const result = await upstream("https://login.microsoftonline.com/" + env.STORE_TENANT_ID + "/oauth2/token", {
      method: "POST", body: data, redirect: "error", signal: timeout(),
    });
    if (!result.ok) throw Error("Store authentication unavailable");
    const { access_token, expires_in } = await result.json();
    if (typeof access_token !== "string" || !access_token || access_token.length > maxProof)
      throw Error("Invalid Store authentication response");
    return { value: access_token, expiresAt: Date.now() + Math.max(0, Number(expires_in) - 60) * 1000 };
  }

  async function token(env, resource) {
    const saved = tokens.get(resource);
    if (saved?.expiresAt > Date.now()) return saved.value;
    const value = await grant(env, resource);
    tokens.set(resource, value);
    return value.value;
  }

  async function owns(env, product, album, key) {
    const access = await token(env, storeResource);
    let continuationToken;
    for (let page = 0; page < 5; page++) {
      const response = await upstream("https://collections.mp.microsoft.com/v6.0/collections/query", {
        method: "POST", redirect: "error", signal: timeout(),
        headers: { Authorization: "Bearer " + access, "Content-Type": "application/json" },
        body: JSON.stringify({
          beneficiaries: [{ identityType: "b2b", identityValue: key, localTicketReference: publisherUser }],
          validityType: "Valid", productTypes: ["Durable"], parentProductId: parent,
          maxPageSize: 100, continuationToken,
        }),
      });
      if ([400, 403].includes(response.status)) return false;
      if (!response.ok) throw Error("Store license service unavailable");
      const data = await response.json();
      if ((data.items ?? []).some(item => item.productId === product && item.productType === "Durable" &&
          item.status === "Active" && item.skuType === "Full" && item.ownershipType === "OwnedByBeneficiary" &&
          item.localTicketReference === publisherUser && (!item.inAppOfferToken || item.inAppOfferToken === album.offer)))
        return true;
      continuationToken = data.continuationToken;
      if (!continuationToken) return false;
    }
    throw Error("Store license query incomplete");
  }

  return async function musicPack(request, env) {
    const parts = new URL(request.url).pathname.slice(prefix.length).split("/");
    const [product, route] = parts;
    const album = catalogue.get(product);
    if (parts.length !== 2 || !album || !["ticket", album.key].includes(route)) return reply(404);
    if (request.method !== "POST") return reply(405);
    if (request.headers.has("Origin")) return reply(403);
    if (!env.MUSIC_PACKS || !env.STORE_CLIENT_ID || !env.STORE_CLIENT_SECRET ||
        !/^[0-9a-f-]{36}$/i.test(env.STORE_TENANT_ID ?? "")) return reply(503);

    try {
      const ip = request.headers.get("CF-Connecting-IP");
      if (env.MUSIC_PACK_LIMIT && !(await env.MUSIC_PACK_LIMIT.limit({ key: ip ?? "unknown" })).success)
        return reply(429);

      const keyPath = "albums/" + album.key + ".bin";
      if (route === "ticket") {
        // Ensure delivery is configured before the app can open checkout.
        if ((await env.MUSIC_PACKS.head(keyPath))?.size !== album.size) return reply(503);
        return reply(200, await token(env, storeResource + "/b2b/keys/create/collections"));
      }
      const key = await readKey(request);
      if (!key || !(await owns(env, product, album, key))) return reply(403);
      const file = await env.MUSIC_PACKS.get(keyPath);
      if (!file || file.size !== album.size) return reply(503);
      return new Response(file.body, {
        headers: { ...headers, "Content-Type": "application/octet-stream", "Content-Length": String(album.size) },
      });
    } catch {
      return reply(503);
    }
  };
}

export const musicPack = createMusicPackService();
