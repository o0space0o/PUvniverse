# PUvniverse for browsers

The observatory mirrors the Windows app’s initial universe, palettes, quality profiles, Flight deck, universe controls, and telemetry. The WebGL 2 renderer ports the desktop particle shaders, including their cloud seeding, cloud-current merging, blackbody starlight, dust extinction, bloom, and grading. Frame rate and individual pixels can vary by graphics driver and display.

Drag to look around. Use **W**, **A**, **S**, **D** or the arrow keys to travel, **E** and **Q** to rise and descend, and **Shift** to boost. Use **F** for auto flight, **P** to pause motion, and **R** to reset the view. **Tab** hides or reveals the panels while the field has focus. Use **F12** or the **Generate 4K image** button to download the scene as a 3840 × 2160 PNG. The observatory starts paused when the browser requests reduced motion.

The window controls operate within the page. Minimize hides the panels, maximize toggles browser full screen, and close suspends flight until you resume. On narrow displays the menus stack and scroll.

Enable **Experimental orbits** in the right-hand menu to see particle animations when you change a slider, switch, or button. The option starts off on every launch.

The [Windows builds](../README.md) and this browser edition are free. The optional Microsoft Store donation purchase is pending. [Email support](mailto:o0webspace0o@gmail.com).

## Preview and deployment

Run the following from the `Web` folder with Node.js and npm available.

```powershell
npx wrangler dev
```

The site uses static HTML, CSS, and JavaScript. Wrangler serves the `Public` folder directly. The production Worker serves [o0space0o.app](https://o0space0o.app/) through the `o0space0o.app/*` route. Verify changes in the local preview before deploying them.

On refresh the browser revalidates the page and its assets against Cloudflare’s ETags. Matching content returns `304 Not Modified`, so the browser can reuse the saved copy. Changed content is downloaded with its new ETag.

```powershell
npx wrangler deploy
```

The Worker route overlays the previous origin. Its DNS record still points to that origin. [Cloudflare Workers routes](https://developers.cloudflare.com/workers/configuration/routing/routes/)
