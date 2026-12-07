// Shared art direction and timing for the browser and native brand intro.
export const intro = {
  reveal: 900,
  hold: 2900,
  exit: 700,
  markWidth: 112,
  markHeight: 103,
  orbitWidth: 620,
  orbitHeight: 270,
  particleDuration: 3800,
  sessionKey: "winterfell-intro-v2",
  particles: Array.from({length:12}, (_, i) => ({
    x: (i * 37 + 11) % 97,
    y: (i * 23 + 18) % 92,
    delay: i * 90,
  })),
  name: "WINTERFELL",
  subtitle: "INTELLIGENT BOOKING",
  tagline: "Your time. Your kingdom.",
} as const;
