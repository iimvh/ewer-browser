function removeOverlays() {
  for (const state of [globalThis.__ewerControlIndicator, globalThis.__ewerCursor]) {
    clearTimeout(state?.timeout);
    state?.host.remove();
  }
}
