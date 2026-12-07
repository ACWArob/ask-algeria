/**
 * Print CSS for one card (components/PrintCardButton.tsx sets `data-print-only="<id>"` on <html> around window.print()).
 * Everything that is neither the card, inside it, nor an ancestor of it is removed from the layout (display:none).
 * `visibility:hidden` is not enough: hidden content still takes its height, so the page printed the card on
 * page 1 followed by blank pages for the rest of the site (4 pages on a guide, 7 on /glossary).
 */
export function printOnlyCss(id: string): string {
  const root = `html[data-print-only="${id}"]`;
  return `
@media print {
  ${root} body *:not(#${id}):not(#${id} *):not(:has(#${id})) { display: none !important; }
  ${root} body { background: #fff !important; }
  ${root} #${id} { position: absolute; inset-inline: 0; top: 0; margin: 0 !important; border: 1px solid #000 !important; background: #fff !important; color: #000 !important; }
  ${root} #${id} a { color: #000 !important; }
}
`;
}
