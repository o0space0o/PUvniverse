import { createServer } from "node:http";
import { Readable } from "node:stream";
import { albumSources } from "./Prepare music packs.mjs";
import { createMusicPackService } from "../Web/Modules/Music packs.mjs";

const source = process.argv[2];
if (!source) throw Error("Pass the Music folder with the dated albums.");
const albums = await albumSources(source);
const blobs = new Map(albums.map(({ version, data }) => ["albums/" + version + ".bin", data]));
const allowed = new Set(albums.map(({ id }) => id));
const env = {
  STORE_TENANT_ID: "00000000-0000-0000-0000-000000000000",
  STORE_CLIENT_ID: "local-preview",
  STORE_CLIENT_SECRET: "local-preview",
  MUSIC_PACKS: {
    head(key) {
      const data = blobs.get(key);
      return data ? { size: data.length } : null;
    },
    get(key) {
      const data = blobs.get(key);
      return data ? { size: data.length, body: data } : null;
    },
  },
};

const serve = createMusicPackService(async (url, options) => {
  if (new URL(url).hostname === "login.microsoftonline.com")
    return Response.json({ access_token: "local.test.ticket", expires_in: 3600 });
  if (url !== "https://collections.mp.microsoft.com/v6.0/collections/query")
    throw Error("Unexpected preview upstream");
  const query = JSON.parse(options.body);
  const proof = query.beneficiaries[0];
  const id = /^local-test\.([A-Z0-9]+)\.owned$/.exec(proof.identityValue)?.[1];
  if (query.validityType !== "Valid" || query.parentProductId !== "9MZ6WTZ6CT1P")
    throw Error("Unexpected license filter");
  const items = !process.argv.includes("--deny") && allowed.has(id) ? [{
    productId: id, productType: "Durable", status: "Active", skuType: "Full",
    ownershipType: "OwnedByBeneficiary", localTicketReference: proof.localTicketReference,
  }] : [];
  return Response.json({ items });
});

createServer(async (req, res) => {
  try {
    const body = req.method === "POST" ? Readable.toWeb(req) : null;
    const request = new Request("http://127.0.0.1:8852" + req.url, {
      method: req.method, headers: req.headers, body, duplex: "half",
    });
    const answer = await serve(request, env);
    res.writeHead(answer.status, Object.fromEntries(answer.headers));
    if (answer.body) Readable.fromWeb(answer.body).on("error", () => res.destroy()).pipe(res);
    else res.end();
  } catch {
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }
}).listen(8852, "127.0.0.1", () => console.log("PUvniverse music pack preview on 127.0.0.1:8852"));
