function sample() {
  if (document.visibilityState === "visible") {
    chrome.runtime.sendMessage({ type: "sample" }).catch(() => {});
  }
}

sample();
document.addEventListener("visibilitychange", sample);
setInterval(sample, 5_000);
