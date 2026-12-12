const projects = new Map([
  [
    "ligapadel.html",
    "Liga de Pádel"
  ],
  [
    "Archive/PadelStats.html",
    "Padel Tracker"
  ],
  [
    "Notes/london_trip.html",
    "London Winter Itinerary"
  ],
  [
    "Archive/2026-04-14-business-app-course-pitch.html",
    "Build Your Own Business App"
  ],
  [
    "Archive/ie2026-IA-RE.html",
    "La Revolución de la Inteligencia"
  ],
  [
    "Archive/ie2026-IA-RE_Hosp.html",
    "La Revolución de la Inteligencia · Hospitality"
  ],
  [
    "Archive/ai-masterclass-es.html",
    "La Revolución de la Inteligencia · Masterclass"
  ],
  [
    "Archive/gestionar-fuentes-excel-edicion-ejecutiva.html",
    "Cómo gestionar tus fuentes con Excel"
  ],
  [
    "Notes/claude-filmcraft-setup-guide.html",
    "Let Claude Edit in FilmCraft"
  ],
  [
    "projects/games/cyberpunk-2077-stealth-netrunner-checklist.html",
    "Cyberpunk 2077 Stealth Netrunner Checklist"
  ],
  [
    "Apps/markdown-tts-reader.html",
    "Markdown TTS Reader"
  ],
  [
    "projects/do-it-yourself/lego-mosaic-planner.html",
    "LEGO Mosaic Planner"
  ],
  ["projects/do-it-yourself/slim-arcade-cabinet.html", "Slim Arcade Cabinet Build Plan"],
  [
    "Archive/moneypenny.html",
    "Moneypenny"
  ],
  [
    "Archive/crm.html",
    "People CRM"
  ],
  [
    "Archive/crm_task_scheduler.html",
    "CRM Task Scheduler"
  ],
  [
    "Archive/token_price_calc.html",
    "AI Token Price Calculator"
  ],
  [
    "Archive/vacation-rental-ia-reunion.html",
    "Alquiler Vacacional"
  ],
  [
    "Notes/ChickpeaCookieDough.html",
    "Frozen Protein Chickpea Cookie Dough"
  ],
  [
    "Archive/index.html",
    "Original archive"
  ],
  [
    "Notes/index.html",
    "Reference notes"
  ]
]);
const project = new URLSearchParams(location.search).get("project");
const label = projects.get(project);
if (label) {
  const frame = document.querySelector("#project-frame");
  document.title = label + " · Alex OS";
  frame.title = label;
  frame.src = "./" + project;
  frame.hidden = false;
} else {
  document.querySelector("#project-missing").hidden = false;
}
