// Acquire the tab's turn before importing anything that can allocate a
// renderer or start music. The browser also releases this lock on a crash.
const name = "PUvniverse observatory";
const notice = document.getElementById("error");
const lifetime = new AbortController();
const { signal } = lifetime;
const finished = new Promise(resolve => {
  window.addEventListener("pagehide", () => {
    lifetime.abort();
    resolve();
  }, { once: true });
});
window.addEventListener("pageshow", event => {
  if (event.persisted) location.reload();
});

// The compositor can move this tiny particle layer even while the main
// thread parses modules or the driver is linking the first scene programs.
function charge() {
  const core = document.createElement("canvas");
  core.id = "singularity";
  core.width = core.height = 96;
  core.setAttribute("aria-hidden", "true");
  const ctx = core.getContext("2d");
  ctx.translate(48, 48);
  for (let i = 0; i < 540; ++i) {
    const angle = 2.4 * i;
    const r = i < 12 ? 9 + 5 * Math.sin(i) : 26 * (i / 540) ** 3;
    ctx.fillStyle = i < 12 ? "#c8e7ff" : r < 3 ? "#ebfaff" : "#7fafff66";
    ctx.fillRect(Math.cos(angle)*r-.65, Math.sin(angle)*r*.8-.65, 1.3, 1.3);
  }
  document.getElementById("observatory").append(core);
}

async function open() {
  if (signal.aborted) return;
  document.documentElement.toggleAttribute("data-busy", true);
  notice.hidden = true;
  if (!globalThis.puvDesktop) charge();
  await import("./Observatory.js");
  await finished;
}

async function launch() {
  // Windows already owns a single-instance lock for the entire application.
  if (globalThis.puvDesktop || !navigator.locks) return open();
  // A refresh may briefly wait for the previous document to finish unloading.
  const timer = setTimeout(() => {
    document.documentElement.removeAttribute("data-busy");
    notice.textContent = "PUvniverse is open in another tab. Close that tab to start here.";
    notice.hidden = false;
  }, 500);
  try {
    await navigator.locks.request(name, { signal }, () => {
      clearTimeout(timer);
      return open();
    });
  } finally {
    clearTimeout(timer);
  }
}

launch().catch(error => {
  if (signal.aborted) return;
  document.documentElement.removeAttribute("data-busy");
  document.getElementById("singularity")?.remove();
  console.error(error);
  if (globalThis.puvDesktop) window.chrome.webview.postMessage(JSON.stringify({ type: "failed" }));
  notice.textContent = "Could not open PUvniverse. Refresh the page to try again.";
  notice.hidden = false;
});
