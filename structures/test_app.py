"""The structure reader's own checks (no model needed):  docker compose exec structures python test_app.py"""
from rdkit import Chem

import app


def smiles(m):
    return Chem.MolToSmiles(m)


def test_a_crop_with_a_salt_and_a_second_molecule():
    # OxiBeet·HCl beside the phenylhydroxylamine of its scheme: two molecules, no chloride
    got = app.molecules(r'O=C(O)C1=C/C(=C/C=[N+](\O)c2ccccc2)C[C@@H](C(=O)O)N1.ONc1ccccc1.[Cl-]')
    assert sorted(m.GetNumHeavyAtoms() for m in got) == [8, 22]


def test_atom_numbers_read_as_isotopes_are_dropped():
    assert [smiles(m) for m in app.molecules('O=C(O)C1=C/C(=[18N]/C)CC(C(=O)O)N1')] == [smiles(Chem.MolFromSmiles('O=C(O)C1=C/C(=N/C)CC(C(=O)O)N1'))]


def test_impossible_readings_are_dropped():
    assert app.molecules('*c1ccccc1CCO') == []                   # an R group
    assert app.molecules('CCOOC(=O)C1CCCCN1') == []              # "-O2C" read as a peroxide
    assert app.molecules('CC[Re]CCCC') == []                     # a label read as rhenium
    assert app.molecules('not a smiles') == []
    assert app.molecules('Cc1ccc([S@SP3](=O)(=O)O)cc1') == []      # a stereo tag no organic molecule has
    assert app.molecules('CCCCCCCCCCC') == []                       # a plot's line


def test_the_compound_as_weighed():
    # BeetBlue drawn as its iminium ion -> the neutral compound (C15H16N2O4, the HRMS's M)
    ion = Chem.MolFromSmiles('Cc1cc(C)c(/C=C/C2=CC(C(=O)O)=[NH+][C@H](C(=O)O)C2)[nH]1')
    assert app.formulas([smiles(app.uncharged(ion))]) == ['C15H16N2O4']
    # OxiBeet drawn as its N-hydroxyiminium ion -> the nitrone N+-O- (C15H14N2O5)
    ion = Chem.MolFromSmiles(r'O=C(O)C1=C/C(=C/C=[N+](\O)c2ccccc2)C[C@@H](C(=O)O)N1')
    assert app.formulas([smiles(app.uncharged(ion))]) == ['C15H14N2O5']


def test_names_and_their_distance_from_a_drawing():
    box = (100, 100, 100, 100)
    words = [('HBt', 130, 215, 170, 230), ('TFA', 205, 90, 240, 105), ('0xiBeet', 120, 300, 200, 320),
             ('betalamic', 0, 400, 60, 410), ('acid', 65, 400, 90, 410)]
    d = app.labels(box, words, ['HBt', 'TFA', 'OxiBeet', 'betalamic acid', 'BeetBlue'])
    assert d['HBt'] < d['OxiBeet'] < d['betalamic acid'] and 'BeetBlue' not in d
    assert 'OxiBeet' in d                                         # one letter misread by OCR


if __name__ == '__main__':
    n = 0
    for name, f in list(globals().items()):
        if name.startswith('test_'):
            f()
            n += 1
    print(f'{n} passed')
