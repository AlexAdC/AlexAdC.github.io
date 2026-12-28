const search = document.querySelector("#project-search");
const panels = [...document.querySelectorAll(".grid .panel")];
const noResults = document.querySelector("#no-results");
const normalize = value => value.toLowerCase().normalize("NFD").replace(/\p{Mark}/gu, "");
const count = document.querySelector("#search-status");

search.addEventListener("input", () => {
  const words = normalize(search.value).trim().split(/\s+/);
  let matches = 0;
  for (const panel of panels) {
    let panelMatches = 0;
    for (const item of panel.querySelectorAll("li")) {
      const haystack = normalize(item.textContent + " " + (item.dataset.search ?? ""));
      item.hidden = !words.every(word => haystack.includes(word));
      if (!item.hidden) panelMatches += 1;
    }
    panel.hidden = panelMatches === 0;
    matches += panelMatches;
  }
  noResults.hidden = matches !== 0;
  count.textContent = search.value.trim() ? matches + (matches === 1 ? " project found." : " projects found.") : "";
});
