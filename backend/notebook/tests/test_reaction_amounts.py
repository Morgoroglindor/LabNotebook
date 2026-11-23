"""What a library procedure gives an entry to draw its reaction and fill its table: each compound's amounts."""
from notebook.views_knowledge import amounts_of, product_amount


def test_amounts_of_a_compound():
    text = ('To a solution of 2-bromoaniline (860 mg, 5.00 mmol) in acetone (4.60 mL, 62.6 mmol) was added\n'
            'NH4OH (5 equiv). After 2 h at 60 °C the mixture gave 3a (218 mg, 78%).')
    a = amounts_of(text, '2-bromoaniline')
    assert abs(a['mass'] - 0.86) < 1e-9 and abs(a['moles'] - 0.005) < 1e-9
    b = amounts_of(text, 'acetone')
    assert abs(b['volume'] - 4.6) < 1e-9 and abs(b['moles'] - 0.0626) < 1e-9
    assert amounts_of(text, 'NH4OH') == {'equiv': 5.0}
    assert amounts_of(text, 'toluene') == {}
    assert abs(product_amount(text)['measured'] - 0.218) < 1e-9
    assert abs(product_amount('Isolated yield: 0.027 g (0.11 mmol, 38%)')['measured'] - 0.027) < 1e-9
    assert product_amount('No yield was recorded.') == {}


def test_a_lost_micro_sign_is_not_litres():
    # "11 µL" whose µ the PDF lost reads "11 L": not an amount anyone weighed out on a bench
    assert 'volume' not in amounts_of('pyridine (11 L, 0.14 mmol)', 'pyridine')
