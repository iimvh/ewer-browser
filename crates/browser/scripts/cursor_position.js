function cursorPosition() {
  const state = globalThis.__zicCursor;
  if (state?.host.isConnected) return {x: state.x, y: state.y};
  return {x: Math.floor(innerWidth * .52), y: Math.floor(innerHeight * .54)};
}
