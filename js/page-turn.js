// Make a temporary leaf above the live reader. Keep canvas pixels and the
// horizontal chapter offset, neither of which cloneNode copies.
export function snapshotPage(viewport) {
  const copy = viewport.cloneNode(true);
  copy.removeAttribute('id');
  copy.classList.add('reader-turn');
  copy.inert = true;
  copy.setAttribute('aria-hidden', 'true');
  copy.querySelectorAll('[id]').forEach(node => node.removeAttribute('id'));
  const originals = viewport.querySelectorAll('canvas');
  copy.querySelectorAll('canvas').forEach((canvas, i) => {
    canvas.getContext('2d').drawImage(originals[i], 0, 0);
  });
  const { scrollTop, scrollLeft } = viewport;
  const offset = viewport.firstElementChild?.scrollLeft || 0;
  return () => {
    viewport.after(copy);
    copy.scrollTop = scrollTop;
    copy.scrollLeft = scrollLeft;
    if (copy.firstElementChild) copy.firstElementChild.scrollLeft = offset;
    return copy;
  };
}

export function flipPage(viewport, snapshot, direction, facing) {
  const old = snapshot();
  const forward = direction > 0;
  const sheets = [old];
  const animations = [];
  const duration = 480;
  const depth = Math.max(1200, viewport.clientWidth * 2);
  const rotate = angle => 'perspective(' + depth + 'px) rotateY(' + angle + 'deg)';
  const clip = forward ? 'inset(0 0 0 50%)' : 'inset(0 50% 0 0)';
  const opposite = forward ? 'inset(0 50% 0 0)' : 'inset(0 0 0 50%)';
  function fold(sheet, opening) {
    sheet.style.transformOrigin = facing ? 'center' : 'left center';
    if (facing) sheet.style.clipPath = opening ? opposite : clip;
    const angle = (opening ? 1 : -1) * direction * 90;
    sheet.dataset.edge = angle < 0 ? 'right' : 'left';
    const frames = [
      { transform: rotate(0), filter: 'brightness(1)' },
      { transform: rotate(angle * .45), filter: 'brightness(.88)' },
      { transform: rotate(angle), filter: 'brightness(.58)' }
    ];
    animations.push(sheet.animate(opening ? frames.reverse() : frames, {
      duration: facing ? duration / 2 : duration,
      delay: facing && opening ? duration / 2 : 0,
      easing: opening ? 'ease-out' : 'ease-in', fill: 'both'
    }));
  }
  if (facing) {
    // Retain the stationary half until the back of the leaf covers it.
    const stationary = snapshotPage(old)();
    stationary.style.clipPath = opposite;
    stationary.style.zIndex = '0';
    sheets.push(stationary);
    const back = snapshotPage(viewport)();
    sheets.push(back);
    fold(old, false);
    fold(back, true);
  } else if (forward) fold(old, false);
  else {
    const incoming = snapshotPage(viewport)();
    sheets.push(incoming);
    // A backward turn brings the previous page back from the left edge.
    fold(incoming, true);
  }
  const cancel = () => {
    for (const sheet of sheets) sheet.remove();
    for (const animation of animations) animation.cancel();
  };
  Promise.allSettled(animations.map(animation => animation.finished)).then(cancel);
  return { cancel };
}
