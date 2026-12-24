const minTitleSize = 13;

// Landscape uses a fixed grid slot with no info box (display: contents).
// In the other layouts the caption can be shorter than its height limit.
export function observeVideoTitle(lines: HTMLElement, landscape = false) {
  const box = lines.parentElement!;
  const region = landscape ? box : box.parentElement!;
  function fit() {
    const style = getComputedStyle(box);
    const height = landscape ? box.clientHeight : parseFloat(style.maxHeight);
    if (!height || !region.clientWidth) return;
    const max = parseFloat(style.fontSize);
    // Clamped scrollHeight differs between engines. Measure the full text,
    // including inline tags, then let CSS ellipsize at the smallest size.
    lines.style.webkitLineClamp = 'unset';
    for (let size = Math.floor(max); size >= minTitleSize; size--) {
      lines.style.fontSize = size + 'px';
      if (size === minTitleSize || lines.scrollHeight <= height + 1) break;
    }
    lines.style.removeProperty('-webkit-line-clamp');
  }
  const observer = new ResizeObserver(fit);
  observer.observe(region);
  document.fonts.addEventListener('loadingdone', fit);
  return () => {
    observer.disconnect();
    document.fonts.removeEventListener('loadingdone', fit);
  };
}
