/** Kronor från öre: "125 kr", "12,50 kr" (två decimaler när det finns ören). */
export function formatOre(ore: number): string {
  const kr = ore / 100
  return `${kr.toLocaleString('sv-SE', {
    minimumFractionDigits: Number.isInteger(kr) ? 0 : 2,
    maximumFractionDigits: 2,
  })} kr`
}
