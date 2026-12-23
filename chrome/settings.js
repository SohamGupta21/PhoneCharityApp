const form = document.querySelector("form");
const today = document.querySelector("#today");
const status = document.querySelector("#status");

function render(state) {
  if (state.error) {
    status.textContent = state.error;
    return;
  }
  if (!state.configured) {
    today.textContent = "Connect your ledger to start tracking.";
    return;
  }

  form.elements.endpoint.value = state.endpoint;
  form.elements.timeZone.value = state.timeZone;
  form.elements.token.value = "";
  form.elements.token.placeholder = "Saved on this device";
  today.textContent = `${state.minutes} min today · $${state.minutes} test total · ${state.synced} min synced`;
  status.textContent = state.uploadStatus;
}

async function update(message) {
  try {
    render(await chrome.runtime.sendMessage(message));
  } catch {
    status.textContent = "Could not reach the tracker.";
  }
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const fields = Object.fromEntries(new FormData(form));
  await update({ type: "save", ...fields });
});
await update({ type: "status" });
