export interface Palette {
  readonly background: string;
  readonly surface: string;
  readonly border: string;
  readonly text: string;
  readonly muted: string;
  readonly primary: string;
  readonly accent: string;
  readonly onAccent: string;
}

export const dark: Palette;
export const light: Palette;
export const status: Readonly<Record<"waiting" | "called" | "serving" | "completed" | "skipped" | "cancelled", string>>;
