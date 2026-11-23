// The words on a reaction arrow, written as a chemist would: formulas with their subscripts (H₂SO₄, Pd(PPh₃)₄,
// SnCl₂·2H₂O), temperatures as "80 °C" or "rt", times as "4 h" / "30 min", and, for conditions the library read as a
// whole sentence, just what goes on an arrow (the solvent and reagents named, the temperature, the time, the
// atmosphere) instead of the sentence cut short.

const SUB = '₀₁₂₃₄₅₆₇₈₉'
const ELEMENT = /^(?:H|He|Li|Be|B|C|N|O|F|Ne|Na|Mg|Al|Si|P|S|Cl|Ar|K|Ca|Sc|Ti|V|Cr|Mn|Fe|Co|Ni|Cu|Zn|Ga|Ge|As|Se|Br|Kr|Rb|Sr|Y|Zr|Nb|Mo|Ru|Rh|Pd|Ag|Cd|In|Sn|Sb|Te|I|Xe|Cs|Ba|La|Ce|Hf|Ta|W|Re|Os|Ir|Pt|Au|Hg|Tl|Pb|Bi|D|Me|Et|Pr|Bu|Ph|Ac|Bn|Bz|Ts|Ms|Tf|Boc|Cbz|Py|Cp|Cy|Ar|pin|dba|acac|cod|dppf|OTf|OAc)$/

/** A token's digits as subscripts when the token is a formula: every capitalised part an element or a group
 *  (Me, Et, Ph, Ac…), and a digit after a letter or a bracket. "4", "1H", "13C", "C18", "pH" stay as they are. */
function formula(token: string): string {
  if (!/[A-Za-z)\]]\d/.test(token) || !/^[([]?[A-Z]/.test(token)) return token
  const parts = token.replace(/[()[\]·.•\d+−-]/g, ' ').trim().split(/\s+/).flatMap(w => w.match(/[A-Z][a-z]*|[a-z]+/g) || [])
  if (!parts.length || parts.some(p => !ELEMENT.test(p))) return token
  if (/^[A-Z]\d{2,}$/.test(token)) return token                    // C18, S10: a column, a label
  return token.replace(/([A-Za-z)\]])(\d+)/g, (_, a: string, n: string) => a + [...n].map(d => SUB[+d]).join(''))
}

/** Subscripts in every formula of a line: "MeOH, H2SO4" -> "MeOH, H₂SO₄". */
export const subscripts = (text: string) => text.split(/(\s+|,|;|\/)/).map(formula).join('')

/** Whether a label has a formula in it, to be drawn with Kekulex's subscripts. */
export const hasFormula = (text: string) => subscripts(text) !== text

/** PDF leftovers tidied: "4 ◦ C" -> "4 °C", "μ" lost as a private glyph -> "µ", "10 equiv." -> "10 equiv". */
export function tidy(text: string): string {
  return text.replace(//g, 'µ').replace(/\s*[◦º˚]\s*C\b/g, ' °C').replace(/\s*°\s*C\b/g, ' °C').replace(/(\d)\s+°C/g, '$1 °C')
    .replace(/\bequiv\.(?=\W|$)/g, 'equiv').replace(/\s{2,}/g, ' ').trim()
}

const TEMP = /(?:[−-]?\d+(?:[.,]\d+)?\s*(?:±\s*\d+\s*)?°C(?:\s*(?:to|→|–)\s*(?:[−-]?\d+\s*°C|rt\b|room temperature))?|\b(?:room temperature|r\.?t\.?|ambient temperature|reflux(?:ing)?|under reflux)\b)/gi
const TIME = /\b\d+(?:[.,]\d+)?(?:\s*[–-]\s*\d+(?:[.,]\d+)?)?\s*(?:h|hours?|hrs?|min|minutes?|d|days?|s)\b(?!\s*(?:[-–]?1|\/|per))/g          // case kept: "1H" is a nucleus
const TEMP_OR_TIME = /°C|\b(?:[Rr]oom temperature|r\.?t\.?|[Rr]eflux)\b|\b\d+\s*(?:h|min|hours?)\b/
const ATMOSPHERE = /\b(?:under\s+)?(?:an?\s+)?(argon|nitrogen|N2|Ar)\s*(?:atmosphere)?\b/i

const short = (m: string) => {
  const t = m.trim().replace(/\s+/g, ' ')
  if (/^(?:room temperature|r\.?t\.?|ambient temperature)$/i.test(t)) return 'rt'
  if (/reflux/i.test(t)) return 'reflux'
  if (/°C\s*(?:to|→|–)/.test(t)) return t.replace(/\s*(?:to|→|–)\s*(?:room temperature|rt)$/i, ' → rt').replace(/\s*(?:to|–)\s*/, ' → ')
  return t.replace(/\s*(hours?|hrs?)$/i, ' h').replace(/\s*(minutes?)$/i, ' min').replace(/\s*(days?)$/i, ' d').replace(/(\d)(h|min|d|s)$/, '$1 $2')
}

/** The lines under the arrow for a procedure's conditions. Short ones ("MeOH, H2SO4, reflux, 4 h") are kept whole;
 *  a sentence becomes its temperature, time and atmosphere ("rt, 24 h, N₂"). */
/** The reaction part of a passage: up to its first evaporation, chromatography, freeze-drying, NMR… */
function reactionPart(c: string) {
  const workup = c.search(/\b(?:evaporat|concentrat|lyophili|freeze-dr|chromatograph|purifi|filtere?d?\b|extract|washed|dried over|NMR|spectr|recrystalli|quench)/i)
  return workup > 0 && TEMP_OR_TIME.test(c.slice(0, workup)) ? c.slice(0, workup) : c
}

/** Temperature, time and atmosphere of a passage, as they go on an arrow: ["0 °C → rt", "24 h", "N2"]. */
function essentials(c: string): string[] {
  const reaction = reactionPart(c)
  const seen = new Set<string>(), out: string[] = []
  const add = (s: string) => { const k = s.toLowerCase(); if (s && !seen.has(k)) { seen.add(k); out.push(s) } }
  for (const m of reaction.match(TEMP) || []) add(short(m))
  for (const m of reaction.match(TIME) || []) add(short(m))
  const atm = reaction.match(ATMOSPHERE)
  if (atm) add(/^(argon|ar)$/i.test(atm[1]) ? 'Ar' : 'N2')
  return out
}

const isTime = (s: string) => /^\d.*\b(?:h|min|d|s)$/.test(s)
const isTemp = (s: string) => /°C|^rt$|^reflux$/.test(s)

/** The lines under the arrow for a procedure's conditions. Short ones ("MeOH, H2SO4, reflux, 4 h") are kept whole;
 *  a sentence becomes its temperature, time and atmosphere ("rt, 24 h, N2"). What the conditions leave out (the
 *  time, the temperature) is taken from the procedure's own text when it gives it ("ca. 30 min"). */
export function arrowConditions(conditions: string, text = ''): string[] {
  const c = tidy(conditions || '')
  const sentence = c.length > 60 || /\.\s+[A-Z]/.test(c) || /\b(was|were|is|are)\b/.test(c)
  const got = !c ? [] : sentence ? essentials(c) : [c]
  const have = got.join(', ')
  const fromText = text ? essentials(tidy(text)) : []
  const more = [...(have && /\d\s*(?:h|min)\b/.test(have) ? [] : fromText.filter(isTime).slice(0, 1)),
                ...(have && /°C|\brt\b|reflux/i.test(have) ? [] : fromText.filter(isTemp).slice(0, 1))]
  const all = [...(sentence ? got.slice(0, 5) : got), ...more]
  return all.length ? [all.join(', ')] : []
}

