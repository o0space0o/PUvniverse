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

async function open() {
  if (signal.aborted) return;
  notice.hidden = true;
  await import("./Observatory.js");
  await finished;
}

async function launch() {
  if (!navigator.locks) return open();
  // A refresh may briefly wait for the previous document to finish unloading.
  const timer = setTimeout(() => {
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
  console.error(error);
  notice.textContent = "Could not open PUvniverse. Refresh the page to try again.";
  notice.hidden = false;
});
