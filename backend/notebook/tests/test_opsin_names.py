"""Portuguese and Spanish chemical names put into English for OPSIN (which reads only English names)."""
import pytest

from notebook.opsin import english


@pytest.mark.parametrize('name, en', [
    ('anilina', 'aniline'), ('ácido p-toluenosulfônico', 'p-toluenesulfonic acid'), ('acetato de etila', 'ethyl acetate'),
    ('p-fenilenodiamina', 'p-phenylenediamine'), ('ácido acético', 'acetic acid'), ('ácido gálico', 'gallic acid'),
    ('L-prolina', 'L-proline'), ('cisteína', 'cysteine'), ('ácido glutâmico', 'glutamic acid'), ('pirrolidina', 'pyrrolidine'),
    ('cloreto de sódio', 'sodium chloride'), ('hidrogenofosfato de potássio', 'potassium hydrogen phosphate'),
    ('p-aminofenol', 'p-aminophenol'), ('ácido betalâmico', 'betalamic acid'),
])
def test_into_english(name, en):
    assert english(name) == en


def test_english_names_are_left_alone():
    assert english('2,4-dimethylpyrrole') == '' and english('BeetBlue') == '' and english('isopropanol') == ''
