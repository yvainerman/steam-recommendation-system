// Searchable multi-select for tags: type to filter, pick with a click or Enter,
// remove with a chip's x (or Backspace on an empty search). Follows the ARIA
// combobox pattern so the arrow keys and screen readers work like a <select>

export function createTagPicker(root, { inputId, placeholder = "Search tags...", onChange }) {
  const listId = `${inputId}-list`;
  let options = [];
  // Tags the other picker already holds, so one tag can't be on both sides
  let taken = new Set();
  let selected = [];
  let disabled = false;
  let matches = [];
  let active = -1;

  const box = document.createElement("div");
  box.className = "tag-picker-box";

  const input = document.createElement("input");
  input.type = "text";
  input.id = inputId;
  input.className = "field-input tag-picker-input";
  input.placeholder = placeholder;
  input.autocomplete = "off";
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("aria-expanded", "false");
  input.setAttribute("aria-controls", listId);

  const list = document.createElement("ul");
  list.id = listId;
  list.className = "tag-picker-list";
  list.setAttribute("role", "listbox");
  list.hidden = true;

  const chips = document.createElement("ul");
  chips.className = "tag-picker-chips";

  box.append(input, list);
  root.append(box, chips);

  function change(next) {
    selected = next;
    renderChips();
    onChange([...next]);
  }

  function renderChips() {
    chips.replaceChildren(
      ...selected.map((tag) => {
        const li = document.createElement("li");
        li.className = "tag-picker-chip";

        const text = document.createElement("span");
        text.textContent = tag;

        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "tag-picker-remove";
        remove.textContent = "×";
        remove.setAttribute("aria-label", `Remove ${tag}`);
        remove.disabled = disabled;
        remove.addEventListener("click", () => change(selected.filter((t) => t !== tag)));

        li.append(text, remove);
        return li;
      })
    );
  }

  function renderList() {
    const query = input.value.trim().toLowerCase();
    matches = options.filter(
      (tag) => !selected.includes(tag) && !taken.has(tag) && tag.toLowerCase().includes(query)
    );
    if (active >= matches.length) active = matches.length - 1;

    if (matches.length === 0) {
      const empty = document.createElement("li");
      empty.className = "tag-picker-empty";
      empty.textContent = query ? "No matching tags" : "No tags left to add";
      list.replaceChildren(empty);
      input.removeAttribute("aria-activedescendant");
      return;
    }

    list.replaceChildren(
      ...matches.map((tag, i) => {
        const li = document.createElement("li");
        li.id = `${listId}-${i}`;
        li.className = "tag-picker-option";
        li.setAttribute("role", "option");
        li.setAttribute("aria-selected", String(i === active));
        li.textContent = tag;
        // mousedown would blur the input and close the list before the click lands
        li.addEventListener("mousedown", (event) => event.preventDefault());
        li.addEventListener("click", () => pick(tag));
        return li;
      })
    );

    if (active >= 0) {
      input.setAttribute("aria-activedescendant", `${listId}-${active}`);
      list.children[active].scrollIntoView({ block: "nearest" });
    } else {
      input.removeAttribute("aria-activedescendant");
    }
  }

  function open() {
    if (disabled) return;
    list.hidden = false;
    input.setAttribute("aria-expanded", "true");
    renderList();
  }

  function close() {
    list.hidden = true;
    active = -1;
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
  }

  function pick(tag) {
    input.value = "";
    active = -1;
    change([...selected, tag]);
    renderList();
  }

  input.addEventListener("focus", open);
  input.addEventListener("blur", close);
  input.addEventListener("input", () => {
    active = 0;
    open();
  });

  input.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (list.hidden) open();
      active = Math.min(active + 1, matches.length - 1);
      renderList();
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      active = Math.max(active - 1, 0);
      renderList();
    } else if (event.key === "Enter") {
      if (!list.hidden && active >= 0 && matches[active]) {
        event.preventDefault();
        pick(matches[active]);
      }
    } else if (event.key === "Escape") {
      close();
    } else if (event.key === "Backspace" && input.value === "" && selected.length > 0) {
      change(selected.slice(0, -1));
      if (!list.hidden) renderList();
    }
  });

  return {
    setOptions(tags) {
      options = [...tags];
      if (!list.hidden) renderList();
    },

    // Called on every lobby poll, so it skips the redraw when nothing changed
    // to keep focus on a chip's remove button from being thrown away
    setSelected(tags, takenTags = []) {
      const same =
        tags.length === selected.length && tags.every((t, i) => t === selected[i]);
      taken = new Set(takenTags);
      if (!same) {
        selected = [...tags];
        renderChips();
      }
      if (!list.hidden) renderList();
    },

    setDisabled(value) {
      if (value === disabled) return;
      disabled = value;
      input.disabled = value;
      if (value) close();
      renderChips();
    },
  };
}
