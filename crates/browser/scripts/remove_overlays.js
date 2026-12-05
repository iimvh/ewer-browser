function removeOverlays() {
  for (const state of [globalThis.__zicControlIndicator, globalThis.__zicCursor]) {
    clearTimeout(state?.timeout);
    state?.host.remove();
  }
}
