// RDKit in the browser: the same RDKit.js build Kekulex ships (public/kekulex/rdkit), loaded on first use.
let rdkit: Promise<any> | null = null

export function loadRDKit(): Promise<any> {
  return (rdkit ??= new Promise((resolve, reject) => {
    const start = () => (window as any).initRDKitModule({ locateFile: () => '/kekulex/rdkit/RDKit_minimal.wasm' }).then(resolve, reject)
    if ((window as any).initRDKitModule) return start()
    const s = document.createElement('script')
    s.src = '/kekulex/rdkit/RDKit_minimal.js'
    s.onload = start
    s.onerror = () => reject(new Error('RDKit did not load'))
    document.head.append(s)
  }))
}

/** A small SVG drawing of a molecule (RDKit's depiction), or '' when the SMILES does not parse. */
export function depict(RD: any, smiles: string, width = 180, height = 120, highlight?: any) {
  const mol = RD.get_mol(smiles)
  if (!mol) return ''
  try {
    const opts: any = { width, height, bondLineWidth: 1.2, backgroundColour: [1, 1, 1, 0] }
    if (highlight) Object.assign(opts, highlight)
    return mol.get_svg_with_highlights(JSON.stringify(opts))
  } finally { mol.delete() }
}
