// Applies the saved theme before first paint (light unless switched). A plain script in <head>.
document.documentElement.dataset.theme = localStorage.getItem("theme") === "dark" ? "dark" : "light";
