# Windows music packs

The two durable add-ons use Microsoft Store purchase and ownership checks. Each album contains five MP3s. The Store shows the localized price at checkout.

## Open a pack in Windows

Use the Microsoft Store edition and open **Music → Manage → Music packs**. Choose **Get album** to see Microsoft’s local price or **Restore** to download a pack owned by the signed-in Store account. Choose **Add to queue** after it downloads. Use **Manage → Save** to keep a playlist.

The local Node fixture under `Tools` can verify delivery and denial against the approved originals without charging an account.

## Configure Store delivery

1. Associate a publisher-owned Microsoft Entra application with PUvniverse in Partner Center. Configure `STORE_TENANT_ID`, `STORE_CLIENT_ID` and the Worker secret `STORE_CLIENT_SECRET`.
2. Run `node 'Tools/Prepare music packs.mjs' <music-folder> <private-output-folder>`. The script reads only the ten approved songs by file name and verifies the size and SHA-256 of every source. Choose a destination outside the repository.
3. Bind a private R2 bucket as `MUSIC_PACKS`. Keep public bucket access disabled. Upload the resulting objects under `albums/` in R2. The Worker reads the two versioned objects through its private binding.
4. Configure `MUSIC_PACK_LIMIT` as a Cloudflare rate-limiting binding for album requests. Deploy the Worker and install the normal build through an authorized Store test channel. Test purchase, cancellation, restore on a fresh install and sign-in with an account that owns neither album before making the add-ons available.

A download request carries a Microsoft Store collections key. The server verifies the exact durable product with Microsoft before opening the private object. The client verifies every track before moving files into **Music → PUvniverse albums**. Previously downloaded files play locally. If delivery has not been configured, the app cannot start checkout.

[Manage Store entitlements from a service](https://learn.microsoft.com/en-us/windows/uwp/monetize/view-and-grant-products-from-a-service) · [Microsoft Store Collections query](https://learn.microsoft.com/en-us/windows/uwp/monetize/query-for-products)
