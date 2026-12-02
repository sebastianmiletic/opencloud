// A disclosure with a filterable list of actions, shared by fixture and standings controls.
export function createSportsPicker(root, { label, placeholder, onChange, searchable = false }) {
  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'sports-pill sports-picker-toggle';
  trigger.setAttribute('aria-expanded', 'false');
  const valueText = document.createElement('span');
  const arrow = document.createElement('i');
  arrow.className = 'fas fa-chevron-down';
  arrow.setAttribute('aria-hidden', 'true');
  trigger.append(valueText, arrow);

  const panel = document.createElement('div');
  panel.className = 'sports-picker-panel';
  panel.id = `${root.id}-options`;
  panel.hidden = true;
  trigger.setAttribute('aria-controls', panel.id);

  const search = document.createElement('input');
  search.type = 'search';
  search.placeholder = 'Find a competition';
  search.setAttribute('aria-label', search.placeholder);
  const list = document.createElement('div');
  list.className = 'sports-picker-list';
  if (searchable) panel.append(search);
  panel.append(list);
  root.append(trigger, panel);
  root.dataset.sportsPicker = '';
  let options = [];
  let value = '';
  let fallback = placeholder;

  function renderOptions() {
    const fragment = document.createDocumentFragment();
    const query = search.value.trim().toLocaleLowerCase();
    let currentGroup = '';
    for (const option of options) {
      if (query && !`${option.name} ${option.group || ''}`.toLocaleLowerCase().includes(query)) continue;
      if (option.group && currentGroup !== option.group) {
        const heading = document.createElement('div');
        heading.className = 'sports-picker-heading';
        heading.textContent = option.group;
        fragment.append(heading);
      }
      currentGroup = option.group;
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.value = option.id;
      button.setAttribute('aria-pressed', String(option.id === value));
      button.textContent = option.name;
      fragment.append(button);
    }
    if (!fragment.childNodes.length) {
      const empty = document.createElement('p');
      empty.className = 'sports-picker-heading';
      empty.textContent = 'No matching competitions';
      fragment.append(empty);
    }
    list.replaceChildren(fragment);
  }

  function setValue(id, name = placeholder) {
    value = id;
    fallback = name;
    valueText.textContent = options.find(option => option.id === value)?.name || fallback;
    trigger.setAttribute('aria-label', `${label}: ${valueText.textContent}`);
    if (!panel.hidden) renderOptions();
  }

  function close(restoreFocus = false) {
    if (panel.hidden) return;
    panel.hidden = true;
    delete root.dataset.open;
    trigger.setAttribute('aria-expanded', 'false');
    if (restoreFocus) trigger.focus();
  }

  trigger.addEventListener('click', () => {
    if (!panel.hidden) { close(); return; }
    search.value = '';
    renderOptions();
    panel.hidden = false;
    root.dataset.open = '';
    trigger.setAttribute('aria-expanded', 'true');
    const focusedOption = list.querySelector('[aria-pressed="true"]') || list.querySelector('button');
    (searchable ? search : focusedOption)?.focus();
  });
  search.addEventListener('input', renderOptions);
  root.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !panel.hidden) {
      event.preventDefault();
      event.stopPropagation();
      close(true);
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) || panel.hidden ||
        (event.target === search && ['Home', 'End'].includes(event.key))) return;
    const buttons = [...list.querySelectorAll('button')];
    if (!buttons.length) return;
    event.preventDefault();
    const index = buttons.indexOf(document.activeElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 :
      event.key === 'ArrowDown' ? (index + 1) % buttons.length : (index <= 0 ? buttons.length - 1 : index - 1);
    buttons[next].focus();
  });
  list.addEventListener('click', event => {
    const option = event.target.closest('button[data-value]');
    if (!option) return;
    close(true);
    setValue(option.dataset.value);
    onChange(value);
  });
  root.addEventListener('focusout', event => {
    if (event.relatedTarget && !root.contains(event.relatedTarget)) close();
  });
  document.addEventListener('click', event => { if (!root.contains(event.target)) close(); });

  return {
    close, setValue,
    get value() { return value; },
    setOptions(items) {
      if (items.length === options.length && items.every((item, index) =>
        item.id === options[index].id && item.name === options[index].name && item.group === options[index].group)) return;
      options = items;
      setValue(value, fallback);
    }
  };
}
