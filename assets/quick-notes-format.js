function installQuickNotesFormatting(editor) {
  const dialog = document.querySelector("#markdown-link");
  const menu = document.querySelector("#note-menu");
  const linkForm = document.querySelector("#markdown-link-form");
  const linkText = document.querySelector("#link-text");
  const linkUrl = document.querySelector("#link-url");
  const escapeMarkup = text => text.replace(/[\\[\]]/g, "\\$&");
  const listMarker = /^(\s*)([-+*]|\d+[.)])\s+(\[[ xX]\]\s+)?/;
  const blockMarker = /^(\s*)(?:#{1,6}\s+|>\s*|(?:[-+*]|\d+[.)])\s+(?:\[[ xX]\]\s+)?)/;
  let linkSelection;
  let imageLink = false;
  let releaseTab = false;

  function selection() {
    const start = editor.selectionStart;
    const end = editor.selectionEnd;
    return { start, end, text: editor.value.slice(start, end) };
  }

  function replace(start, end, text, from = text.length, to = from) {
    editor.focus({ preventScroll: true });
    editor.setSelectionRange(start, end);
    // Use the browser's edit transaction so formatting can be undone with typing.
    if (!document.execCommand("insertText", false, text)) {
      editor.setRangeText(text, start, end);
      editor.dispatchEvent(new Event("input", { bubbles: true }));
    }
    editor.setSelectionRange(start + from, start + to);
  }

  function inline(marker, placeholder) {
    const { start, end, text } = selection();
    const size = marker.length;
    if (text.startsWith(marker) && text.endsWith(marker) && text.length > size * 2) {
      const clean = text.slice(size, -size);
      replace(start, end, clean, 0, clean.length);
    } else if (editor.value.slice(start - size, start) === marker && editor.value.slice(end, end + size) === marker) {
      replace(start - size, end + size, text, 0, text.length);
    } else {
      const content = text || placeholder;
      replace(start, end, marker + content + marker, size, size + content.length);
    }
  }

  function lines() {
    const { start, end } = selection();
    const begin = start ? editor.value.lastIndexOf("\n", start - 1) + 1 : 0;
    const last = editor.value.indexOf("\n", end > start && editor.value[end - 1] === "\n" ? end - 1 : end);
    const finish = last < 0 ? editor.value.length : last;
    return { start: begin, end: finish, items: editor.value.slice(begin, finish).split("\n") };
  }

  function prefixLines(prefix) {
    const range = lines();
    const matches = range.items.every((line, index) => line.trimStart().startsWith(prefix(index)));
    const updated = range.items.map((line, index) => {
      const marker = prefix(index);
      const clean = line.replace(blockMarker, "$1");
      if (matches || (!line.trim() && range.items.length > 1)) return clean;
      return clean.replace(/^(\s*)/, "$1" + marker);
    }).join("\n");
    const selectAll = range.items.length > 1;
    const first = updated.trimStart();
    const from = selectAll ? 0 : (first.match(blockMarker)?.[0].length ?? 0);
    replace(range.start, range.end, updated, updated.length > from ? from : updated.length, updated.length);
  }

  function block(text, find = "") {
    const { start, end } = selection();
    const before = editor.value.slice(0, start);
    const after = editor.value.slice(end);
    const padding = (part, pattern) => part ? "\n".repeat(Math.max(0, 2 - part.match(pattern)[0].length)) : "";
    const left = padding(before, /\n*$/);
    const right = padding(after, /^\n*/);
    const caret = left.length + (find ? text.indexOf(find) : text.length);
    replace(start, end, left + text + right, caret, caret + find.length);
  }

  function openLink(image) {
    linkSelection = selection();
    imageLink = image;
    document.querySelector("#link-heading").textContent = image ? "Insert image" : "Insert link";
    document.querySelector("#link-text-label").textContent = image ? "Alt text" : "Link text";
    linkText.value = linkSelection.text.trim();
    linkUrl.value = "";
    linkUrl.setCustomValidity("");
    dialog.showModal();
    (linkSelection.text ? linkUrl : linkText).focus();
  }

  const commands = {
    heading: () => prefixLines(() => "## "),
    "heading-one": () => prefixLines(() => "# "),
    "heading-three": () => prefixLines(() => "### "),
    bold: () => inline("**", "bold text"),
    italic: () => inline("_", "italic text"),
    strike: () => inline("~~", "text"),
    quote: () => prefixLines(() => "> "),
    bullet: () => prefixLines(() => "- "),
    ordered: () => prefixLines(index => (index + 1) + ". "),
    task: () => prefixLines(() => "- [ ] "),
    "inline-code": () => {
      const text = selection().text;
      let size = 1;
      for (const match of text.matchAll(/`+/g)) size = Math.max(size, match[0].length + 1);
      const marker = "`".repeat(size);
      inline(marker, "code");
    },
    "code-block": () => {
      const text = selection().text || "code";
      let size = 3;
      for (const match of text.matchAll(/^`{3,}/gm)) size = Math.max(size, match[0].length + 1);
      const fence = "`".repeat(size);
      block(fence + "\n" + text + "\n" + fence, text);
    },
    link: () => openLink(false),
    image: () => openLink(true),
    table: () => block("| Column 1 | Column 2 |\n| --- | --- |\n|  |  |", "Column 1"),
    divider: () => block("---"),
    "line-break": () => {
      const { start, end } = selection();
      replace(start, end, "\n");
    },
    undo: () => { editor.focus(); document.execCommand("undo"); },
    redo: () => { editor.focus(); document.execCommand("redo"); },
  };

  function apply(command) {
    menu.open = false;
    commands[command]?.();
  }

  for (const button of document.querySelectorAll("[data-format]")) {
    button.addEventListener("click", () => apply(button.dataset.format));
  }
  document.querySelector("#link-cancel").addEventListener("click", () => dialog.close());
  linkUrl.addEventListener("input", () => linkUrl.setCustomValidity(""));
  linkForm.addEventListener("submit", event => {
    event.preventDefault();
    const value = linkUrl.value.trim();
    let url;
    try { url = new URL(value, document.baseURI); } catch { /* Invalid destination. */ }
    const allowed = imageLink ? ["http:", "https:"] : ["http:", "https:", "mailto:"];
    if (!url || !allowed.includes(url.protocol)) {
      linkUrl.setCustomValidity(imageLink ? "Enter an HTTP or HTTPS image URL." : "Enter a web address or email link.");
      linkUrl.reportValidity();
      return;
    }
    const destination = value.replace(/[\s<>]/g, char => encodeURIComponent(char));
    const label = escapeMarkup(linkText.value.trim().replace(/\s+/g, " ") || (imageLink ? "Image" : value));
    dialog.close();
    replace(linkSelection.start, linkSelection.end, (imageLink ? "!" : "") + "[" + label + "](<" + destination + ">)");
  });

  function inFence(before) {
    let fence = "";
    for (const line of before.split("\n").slice(0, -1)) {
      const marker = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
      if (!marker) continue;
      if (!fence) fence = marker[1];
      else if (marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = "";
    }
    return Boolean(fence);
  }

  editor.addEventListener("beforeinput", event => {
    if (!event.cancelable || event.isComposing || !["insertLineBreak", "insertParagraph"].includes(event.inputType)) return;
    const { start, end } = selection();
    const before = editor.value.slice(0, start);
    const begin = before.lastIndexOf("\n") + 1;
    const tail = editor.value.indexOf("\n", end);
    const rest = editor.value.slice(end, tail < 0 ? undefined : tail);
    const line = before.slice(begin);
    const marker = line.match(listMarker);
    if (!marker || inFence(before)) return;
    event.preventDefault();
    if (!line.slice(marker[0].length).trim() && !rest.trim()) {
      replace(begin, end + rest.length, "");
      return;
    }
    const number = marker[2].match(/^(\d+)([.)])$/);
    const bullet = number ? (Number(number[1]) + 1) + number[2] : marker[2];
    replace(start, end, "\n" + marker[1] + bullet + " " + (marker[3] ? "[ ] " : ""));
  });

  editor.addEventListener("keydown", event => {
    if (event.isComposing) return;
    const key = event.key.toLowerCase();
    const allowTab = releaseTab;
    releaseTab = key === "escape";
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey) {
      const command = { b: "bold", i: "italic", k: "link" }[key];
      if (command) {
        event.preventDefault();
        apply(command);
      }
    } else if (key === "enter" && event.shiftKey) {
      event.preventDefault();
      apply("line-break");
    } else if (key === "tab" && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const range = lines();
      if (allowTab || !range.items.every(line => listMarker.test(line))) return;
      const updated = range.items.map(line => event.shiftKey ? line.replace(/^(?: {1,2}|\t)/, "") : "  " + line);
      if (event.shiftKey && updated.every((line, index) => line === range.items[index])) return;
      event.preventDefault();
      const { start, end } = selection();
      const offset = updated[0].length - range.items[0].length;
      if (start === end) replace(range.start, range.end, updated[0], Math.max(0, start - range.start + offset));
      else replace(range.start, range.end, updated.join("\n"), 0, updated.join("\n").length);
    }
  });
}
