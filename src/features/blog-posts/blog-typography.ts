import type { BlogTypography } from "./blog-validation.ts";

const fonts = {
  brand: "var(--font-geist-sans),Arial,sans-serif",
  serif: "Georgia,serif",
  mono: "ui-monospace,monospace",
};
const weights = { regular: 400, medium: 500, semibold: 600, bold: 700 };

export function typographyCss(value?: BlogTypography) {
  if (!value) return "";
  const styles = [
    value.font ? `font-family:${fonts[value.font]}` : undefined,
    value.size !== undefined ? `font-size:${value.size}px` : undefined,
    value.weight ? `font-weight:${weights[value.weight]}` : undefined,
    value.lineHeight !== undefined
      ? `line-height:${value.lineHeight}`
      : undefined,
    value.letterSpacing !== undefined
      ? `letter-spacing:${value.letterSpacing}px`
      : undefined,
    value.alignment ? `text-align:${value.alignment}` : undefined,
    value.textColor ? `color:${value.textColor}` : undefined,
    value.backgroundColor
      ? `background-color:${value.backgroundColor}`
      : undefined,
    value.margin !== undefined ? `margin:${value.margin}px 0` : undefined,
    value.padding !== undefined ? `padding:${value.padding}px` : undefined,
  ];
  return styles.filter((style): style is string => !!style).join(";");
}
