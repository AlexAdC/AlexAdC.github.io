const navigation = document.getElementById("nav");
const toggle = navigation.querySelector(".koala-nav-toggle");
const panel = document.getElementById(toggle.getAttribute("aria-controls"));
const mobile = matchMedia("(max-width: 820px)");

function setMenu(open) {
  if (open && !mobile.matches) return;
  const wasOpen = navigation.hasAttribute("data-open");
  if (!open && wasOpen && mobile.matches && panel.contains(document.activeElement)) {
    toggle.focus({ preventScroll: true });
  }
  navigation.toggleAttribute("data-open", open);
  toggle.setAttribute("aria-expanded", String(open));

  if (open) {
    const active = panel.querySelector('[aria-current="page"]');
    panel.scrollTop = active
      ? panel.scrollTop + active.getBoundingClientRect().top - panel.getBoundingClientRect().top - 48
      : 0;
  }
}

toggle.addEventListener("click", () => setMenu(!navigation.hasAttribute("data-open")));
navigation.addEventListener("click", event => {
  if (event.target.closest("a")) setMenu(false);
});
document.addEventListener("click", event => {
  if (!navigation.contains(event.target)) setMenu(false);
});
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && navigation.hasAttribute("data-open")) {
    setMenu(false);
    toggle.focus({ preventScroll: true });
  }
});
addEventListener("hashchange", () => setMenu(false));
mobile.addEventListener("change", () => setMenu(false));
