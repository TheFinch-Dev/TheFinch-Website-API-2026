export const calloutPalette = {
  info: { ribbon: "#0726ED", background: "#ECF1FF" },
  success: { ribbon: "#6FD6B3", background: "#E8FFF8" },
  warning: { ribbon: "#F6EB17", background: "#FFFEEF" },
} as const;
export function textOnColor(hex: string) {
  const rgb = [1, 3, 5]
    .map((index) => parseInt(hex.slice(index, index + 2), 16) / 255)
    .map((value) =>
      value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4,
    );
  const luminance = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
  return luminance > 0.179 ? "#141826" : "#ffffff";
}
