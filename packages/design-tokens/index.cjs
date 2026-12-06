const dark = Object.freeze({
  background: "#08080D",
  surface: "#12101C",
  border: "#352C48",
  text: "#F7F6FB",
  muted: "#BEB7D0",
  primary: "#A78BFA",
  accent: "#8B5CF6",
  onAccent: "#08080D",
});

const light = Object.freeze({
  background: "#F7F6FB",
  surface: "#FFFFFF",
  border: "#DCD5EB",
  text: "#171321",
  muted: "#625D70",
  primary: "#7042C5",
  accent: "#7042C5",
  onAccent: "#FFFFFF",
});

const status = Object.freeze({
  waiting: "#8B5CF6",
  called: "#A78BFA",
  serving: "#3B82F6",
  completed: "#22C55E",
  skipped: "#F59E0B",
  cancelled: "#EF4444",
});

exports.dark = dark;
exports.light = light;
exports.status = status;
Object.freeze(module.exports);
