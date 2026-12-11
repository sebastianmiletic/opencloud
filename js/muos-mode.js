export const muos = typeof location !== 'undefined' &&
  new URLSearchParams(location.search).get('muos') === '1';

const textField = 'input:not([type]), input:is([type="text"],[type="search"],[type="email"],[type="password"],[type="url"],[type="tel"],[type="number"]), textarea';
const alphabet = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'];
const symbols = ['1234567890', '@._-+!?%&', '/:;=#$*()'];
const moreSymbols = ['[]{}<>^~`|', '"\'\\,€£¥×÷', 'áéíóúñüç°'];

export function initMuOSKeyboard() {
  if (!muos) return;
  const dialog = document.createElement('dialog');
  dialog.className = 'muos-keyboard';
  dialog.setAttribute('aria-label', 'On-screen keyboard');
  const preview = document.createElement('output');
  const keys = document.createElement('div');
  keys.className = 'muos-keys';
  dialog.append(preview, keys);
  document.body.append(dialog);

  let field;
  let page = 0;
  let shifted = false;
  let returning = false;
  let rows = [];
  let caret = [0, 0];

  function updatePreview() {
    const value = field.type === 'password' ? '•'.repeat(field.value.length) : field.value;
    preview.textContent = value || field.placeholder || field.getAttribute('aria-label') || 'Type here';
    preview.classList.toggle('empty', !value);
    preview.scrollLeft = preview.scrollWidth;
  }

  function type(value) {
    const [start, end] = caret;
    const remove = value === null;
    const previous = Array.from(field.value.slice(0, start)).at(-1)?.length || 0;
    const from = remove && start === end ? start - previous : start;
    const insert = value ?? '';
    const result = field.value.slice(0, from) + insert + field.value.slice(end);
    if (field.maxLength >= 0 && result.length > field.maxLength) return;
    field.value = result;
    caret = [from + insert.length, from + insert.length];
    field.dispatchEvent(new Event('input', { bubbles: true }));
    updatePreview();
    if (shifted && value?.match(/^[A-Z]$/)) {
      shifted = false;
      render();
    }
  }

  function finish() {
    returning = true;
    dialog.close();
    if (field?.isConnected && field.getClientRects().length) {
      field.focus({ preventScroll: true });
      if (field.selectionStart !== null) field.setSelectionRange(...caret);
    }
    field = null;
    returning = false;
  }

  function render() {
    const active = rows.flat().indexOf(document.activeElement);
    const characters = page === 0 ? alphabet : page === 1 ? symbols : moreSymbols;
    const layout = characters.map(row => Array.from(row, char => {
      const value = shifted && page === 0 ? char.toUpperCase() : char;
      return [value, () => type(value)];
    }));
    layout.push([
      [page === 0 ? '123' : 'ABC', () => { page = page === 0 ? 1 : 0; render(); }],
      [page === 0 ? 'Shift' : page === 1 ? 'More' : '123', () => {
        if (page === 0) shifted = !shifted;
        else page = page === 1 ? 2 : 1;
        render();
      }],
      ['Space', () => type(' ')],
      ['Delete', () => type(null)],
      ['Done', finish]
    ]);
    rows = layout.map(row => row.map(([label, action]) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.addEventListener('click', action);
      return button;
    }));
    keys.replaceChildren(...rows.map(row => {
      const group = document.createElement('div');
      group.className = 'muos-key-row';
      group.append(...row);
      return group;
    }));
    (rows.flat()[active] || rows[0][0]).focus();
  }

  function open(target) {
    if (dialog.open || returning || !target?.matches(textField) ||
        target.readOnly || target.disabled || target.closest('[inert],[hidden],.hidden')) return;
    field = target;
    page = 0;
    shifted = false;
    caret = [field.selectionStart ?? field.value.length, field.selectionEnd ?? field.value.length];
    updatePreview();
    dialog.showModal();
    render();
  }

  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    finish();
  });

  document.addEventListener('focusin', event => {
    if (event.target.matches?.('input[type="search"]')) open(event.target);
  });

  window.addEventListener('keydown', event => {
    const { key, target } = event;
    if (!dialog.open) {
      if (key === 'F2' || (key === 'Enter' && target.matches?.(textField))) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (target.matches?.(textField)) open(target);
        else if (!document.querySelector('.modal:not(.hidden), .player-overlay:not(.hidden), .sports-player:not(.hidden)')) {
          const scope = document.querySelector('#espnView:not(.hidden),#providerView:not(.hidden)');
          (scope?.querySelector('#espnSearch, #providerSearch') || document.getElementById('searchToggle'))?.click();
        }
      }
      return;
    }

    if (!/^Arrow(Up|Down|Left|Right)$/.test(key) &&
        !['Escape', 'BrowserBack', 'GoBack', 'Backspace', 'F2'].includes(key)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (key === 'Backspace') { type(null); return; }
    if (['Escape', 'BrowserBack', 'GoBack', 'F2'].includes(key)) { finish(); return; }

    const y = rows.findIndex(row => row.includes(target));
    if (y < 0) { rows[0][0].focus(); return; }
    const x = rows[y].indexOf(target);
    if (key === 'ArrowLeft' || key === 'ArrowRight') {
      rows[y][x + (key === 'ArrowRight' ? 1 : -1)]?.focus();
      return;
    }
    const next = rows[y + (key === 'ArrowDown' ? 1 : -1)];
    if (!next) return;
    const { left, width } = target.getBoundingClientRect();
    const center = left + width / 2;
    const closest = next.reduce((best, button) => {
      const rect = button.getBoundingClientRect();
      const delta = Math.abs(rect.left + rect.width / 2 - center);
      return delta < best.delta ? { button, delta } : best;
    }, { delta: Infinity });
    closest.button.focus();
  }, true);
}
