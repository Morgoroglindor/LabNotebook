"""Structures for the library's names OPSIN cannot read: set by a person, read from a figure, or found in PubChem."""
import pytest
from django.contrib.auth import get_user_model
from django.core.files.base import ContentFile
from rest_framework.test import APIClient

from notebook import figures, known
from notebook.ai_local import amounts_named
from notebook.models import KnowledgeDoc, KnownStructure, Profile, set_category
from notebook.opsin import add_structures

User = get_user_model()
pytestmark = pytest.mark.django_db
BETALAMIC = 'O=CC=C1CC(NC(=C1)C(=O)O)C(=O)O'
BETALAMIC_KEY = 'XKRPWQCLBPUJLB-UHFFFAOYSA-N'


@pytest.fixture(autouse=True)
def media(tmp_path, settings):
    settings.MEDIA_ROOT = tmp_path / 'media'


def client(u):
    c = APIClient()
    c.force_authenticate(u)
    return c


def person(name, category):
    u = User.objects.create_user(name, password='a-long-password-1')
    set_category(u, category)
    return User.objects.get(pk=u.pk)


def oxibeet_doc(by, **kw):
    proc = {'title': '2.2. Semisynthesis of OxiBeet', 'checked': True, 'yield': '50 %',
            'text': 'N-Phenylhydroxylamine (13.5 mg, 125 μmol, 5.0 equiv) was added to betalamic acid (5.3 mg, 25 μmol, 1.0 equiv). '
                    'HRMS: calcd for C15H15N2O5+ [M+H]+ 303.0975; found 303.0970. OxiBeet (3.8 mg, 50%).',
            'compounds': [{'name': 'N-Phenylhydroxylamine', 'role': 'reagent', 'smiles': 'ONc1ccccc1', 'inchikey': 'CKRZKMFTZCFYGB-UHFFFAOYSA-N'},
                          {'name': 'betalamic acid', 'role': 'reagent'}, {'name': 'OxiBeet', 'role': 'product'}]}
    return KnowledgeDoc.objects.create(title='OxiBeet paper', kind='paper', text='…', uploaded_by=by, extracted={'procedures': [proc]}, **kw)


def test_a_person_gives_a_name_its_structure_and_every_procedure_follows():
    pi, grad = person('paula', Profile.PI), person('gil', Profile.GRADUATE)
    doc = oxibeet_doc(pi)
    s = client(grad).get('/api/knowledge/structures/').data
    assert {m['name'] for m in s['missing']} == {'betalamic acid', 'OxiBeet'} and s['pubchem'] is False
    r = client(grad).post('/api/knowledge/structures/', {'name': 'betalamic acid', 'smiles': BETALAMIC, 'inchikey': BETALAMIC_KEY}, format='json')
    assert r.status_code == 403                                  # those who keep the library set structures
    r = client(pi).post('/api/knowledge/structures/', {'name': 'Betalamic acid', 'smiles': BETALAMIC, 'inchikey': BETALAMIC_KEY}, format='json')
    assert r.status_code == 201 and r.data['accepted'] and r.data['set_by'] == 'paula'
    comp = KnowledgeDoc.objects.get(pk=doc.pk).extracted['procedures'][0]['compounds'][1]
    assert comp['smiles'] == BETALAMIC and comp['structure_from'] == 'known'
    hit = client(grad).get('/api/knowledge/procedures/?q=OxiBeet').data[0]
    assert [x['smiles'] for x in hit['structures']][:2] == ['ONc1ccccc1', BETALAMIC]       # the entry can draw it now
    # a document read later gets it too
    later = add_structures({'procedures': [{'title': 'x', 'compounds': [{'name': 'betalamic acid (1)', 'role': 'reactant'}]}]})
    assert later['procedures'][0]['compounds'][0]['smiles'] == BETALAMIC
    # forgotten: the procedures lose it
    client(pi).delete(f"/api/knowledge/structures/{r.data['id']}/")
    assert not KnowledgeDoc.objects.get(pk=doc.pk).extracted['procedures'][0]['compounds'][1]['smiles']


def test_a_systematic_name_is_read_by_opsin_or_refused():
    pi = person('paula', Profile.PI)
    r = client(pi).post('/api/knowledge/structures/', {'name': 'BeetBlue', 'systematic': 'not a real name at all'}, format='json')
    assert r.status_code == 400


def test_pubchem_only_when_turned_on_and_only_as_a_suggestion(monkeypatch):
    pi = person('paula', Profile.PI)
    oxibeet_doc(pi)
    assert client(pi).post('/api/knowledge/structures/pubchem/', {'name': 'betalamic acid'}, format='json').status_code == 400
    monkeypatch.setenv('PUBCHEM_LOOKUP', 'on')
    sent = []
    monkeypatch.setattr(known, 'pubchem', lambda name: sent.append(name) or dict(smiles=BETALAMIC, inchikey=BETALAMIC_KEY, formula='C9H9NO5',
                                                                                  iupac='betalamic acid', cid=6439459, many=False))
    r = client(pi).post('/api/knowledge/structures/pubchem/', {'name': 'betalamic acid'}, format='json')
    assert r.status_code == 201 and not r.data['accepted'] and 'CID 6439459' in r.data['note'] and sent == ['betalamic acid']
    assert not KnowledgeDoc.objects.get().extracted['procedures'][0]['compounds'][1].get('smiles')     # not used before it is accepted
    client(pi).post(f"/api/knowledge/structures/{r.data['id']}/accept/", {}, format='json')
    assert KnowledgeDoc.objects.get().extracted['procedures'][0]['compounds'][1]['smiles'] == BETALAMIC


def test_figures_suggest_only_what_matches_the_papers_formula(monkeypatch, settings):
    pi = person('paula', Profile.PI)
    monkeypatch.setenv('STRUCTURE_READER_URL', 'http://structures:8010')
    doc = oxibeet_doc(pi, original_name='oxibeet.pdf')
    doc.file.save('oxibeet.pdf', ContentFile(b'%PDF-1.4 fake'))
    drawings = [
        # next to "OxiBeet", the formula the HRMS says (C15H14N2O5 + H): suggested
        dict(page=2, smiles='O=C(O)C1=CC(=CC=[N+]([O-])c2ccccc2)CC(C(=O)O)N1', inchikey='AAAAAAAAAAAAAA-BBBBBBBBBB-N', formula='C15H14N2O5',
             confidence=0.93, near='Fig. 1 OxiBeet', picture='data:image/png;base64,xx'),
        # next to "betalamic acid", but the paper gives a formula only for OxiBeet in this procedure: suggested, unchecked
        dict(page=2, smiles=BETALAMIC, inchikey=BETALAMIC_KEY, formula='C9H9NO5', confidence=0.9, near='betalamic acid', picture=''),
    ]
    seen = {}
    monkeypatch.setattr(figures, '_post', lambda url, data, names: seen.update(url=url, names=names) or {'structures': drawings})
    monkeypatch.setattr(figures, '_formulas', lambda url, smiles: ['C6H7NO' for _s in smiles])
    monkeypatch.setattr(figures, 'read_later', lambda doc_id, user_id: figures.read_now(doc_id, user_id))
    r = client(pi).post(f'/api/knowledge/structures/figures/{doc.id}/', {}, format='json')
    assert r.status_code == 202 and seen['names'] == ['OxiBeet', 'betalamic acid']
    sug = {k.name: k for k in KnownStructure.objects.filter(accepted=False)}
    assert set(sug) == {'OxiBeet', 'betalamic acid'}
    assert 'matches the paper’s HRMS' in sug['OxiBeet'].note and sug['OxiBeet'].picture.startswith('data:image/png')
    # a drawing whose formula contradicts the paper is not suggested
    assert figures.pick([dict(drawings[0], formula='C15H16N2O5')], 'OxiBeet', '', oxibeet_doc(pi).extracted['procedures'][0]['text'])[0] is None


def test_without_an_hrms_a_product_is_checked_against_its_reaction():
    # betalamic acid C9H9NO5 + phenylhydroxylamine C6H7NO - H2O = OxiBeet C15H14N2O5; drawn as its N-hydroxyiminium ion
    expected = figures.from_reaction(['C9H9NO5', 'C6H7NO'])
    ion = dict(page=2, smiles='x', formula='C15H15N2O5+', drawn_formula='C15H15N2O5+', confidence=0.75, near='OxiBeet (3)')
    wrong = dict(ion, formula='C15H18N2O3', drawn_formula='C15H18N2O3', confidence=0.83)
    s, why = figures.pick([wrong, ion], 'OxiBeet', '', '', expected)
    assert s is ion and 'what its reactants make' in why
    assert figures.pick([wrong], 'OxiBeet', '', '', expected)[0] is None


def test_a_reagent_the_model_left_out_is_found_by_its_amount():
    span = ('trifluoroacetic acid (10 equiv.) and 2,4- dimethylpyrrole (5 equiv.) were added to betalamic acid in ethyl acetate '
            '(10 ml). The solvent was evaporated and the solid dissolved in water (5 ml).')
    tries = [c['from_text'] for c in amounts_named(span)]
    assert ['2,4-dimethylpyrrole'] in tries and not any('water' in t for x in tries for t in x)    # not the work-up's water
    ex = add_structures({'procedures': [{'title': 'BeetBlue', 'compounds': [], 'from_text': tries}]})
    assert '2,4-dimethylpyrrole' in [c['name'] for c in ex['procedures'][0]['compounds']] or not known  # OPSIN may be missing


def test_a_structure_does_not_tell_the_title_of_a_document_one_cannot_see():
    from notebook.models import Project
    pi, outsider = person('paula', Profile.PI), person('otto', Profile.GRADUATE)
    project = Project.objects.create(code='SEC', name='Secret project', created_by=pi)
    doc = oxibeet_doc(pi, project=project)                       # for that project's members only
    KnownStructure.objects.create(key='oxibeet', name='OxiBeet', smiles='C', inchikey='VNWKTOKETHGBQD-UHFFFAOYSA-N', source='figure',
                                  accepted=False, doc=doc, picture='data:image/png;base64,xx')
    k = client(outsider).get('/api/knowledge/structures/').data['known'][0]
    assert k['doc'] is None and k['doc_title'] is None
    assert client(pi).get('/api/knowledge/structures/').data['known'][0]['doc_title'] == 'OxiBeet paper'


def test_a_scheme_tfa_over_the_arrow_hbt_under_the_drawing_and_a_two_molecule_crop(monkeypatch):
    """As in the BeetBlue paper's Fig. 1: "betalamic acid (HBt)" defined in the text, its drawing labelled HBt below and
    "TFA (10 equiv.)" over the arrow beside it; OxiBeet's crop also holding the phenylhydroxylamine of its scheme."""
    pi = person('paula', Profile.PI)
    monkeypatch.setenv('STRUCTURE_READER_URL', 'http://structures:8010')
    proc = {'title': 'Semisynthesis of OxiBeet', 'checked': True, 'text': 'N-Phenylhydroxylamine was added to betalamic acid. OxiBeet.',
            'compounds': [{'name': 'N-Phenylhydroxylamine', 'role': 'reagent', 'smiles': 'ONc1ccccc1', 'inchikey': 'CKRZKMFTZCFYGB-UHFFFAOYSA-N'},
                          {'name': 'betalamic acid', 'role': 'reagent'}, {'name': 'TFA', 'role': 'catalyst'},
                          {'name': 'OxiBeet', 'role': 'product'}]}
    doc = KnowledgeDoc.objects.create(title='Paper', kind='paper', uploaded_by=pi, original_name='p.pdf', extracted={'procedures': [proc]},
                                      text='We used betalamic acid (HBt) and TFA.')
    doc.file.save('p.pdf', ContentFile(b'%PDF-1.4 fake'))
    hbt = dict(page=2, smiles=BETALAMIC, inchikey=BETALAMIC_KEY, formula='C9H9NO5', drawn_formula='C9H9NO5', confidence=0.87,
               labels={'HBt': 0.139}, picture='')
    oxi = dict(page=2, smiles='O=C(O)C1=CC(=CC=[N+]([O-])c2ccccc2)CC(C(=O)O)N1', inchikey='XBCMBEAYMAANLP-XUJVUHAZSA-N',
               formula='C15H14N2O5', drawn_formula='C15H15N2O5+', confidence=0.75, labels={'OxiBeet': 0.0}, picture='')
    phnhoh = dict(oxi, smiles='ONc1ccccc1', inchikey='CKRZKMFTZCFYGB-UHFFFAOYSA-N', formula='C6H7NO', drawn_formula='C6H7NO')
    sent = {}
    monkeypatch.setattr(figures, '_post', lambda url, data, names: sent.update(names=names) or {'structures': [hbt, phnhoh, oxi]})
    monkeypatch.setattr(figures, '_formulas', lambda url, smiles: ['C6H7NO' if s == 'ONc1ccccc1' else 'C9H9NO5' for s in smiles])
    figures.read_now(doc.id, pi.id)
    assert 'TFA' not in sent['names'] and 'HBt' in sent['names']          # a catalyst is not looked for; the abbreviation is
    sug = {k.name: k for k in KnownStructure.objects.filter(accepted=False)}
    assert sug['betalamic acid'].smiles == BETALAMIC and '“HBt”' in sug['betalamic acid'].note
    assert sug['OxiBeet'].smiles == oxi['smiles']                         # the larger molecule of the crop
    assert 'what its reactants make' in sug['OxiBeet'].note               # checked with the betalamic acid found first


def test_what_counts_as_a_compound_to_find_a_structure_for():
    yes = ['Ala-Bx', 'betalamic acid', 'OxiBeet', 'pBeet', 'HBt', 'L-DOPA', 'DPPH', 'ABTS']
    no = ['N2', 'HCl concentrado', 'NH4OH', 'FeSO4⸱7H2O', 'tampão fosfato', 'suco de beterraba', 'TFA', 'H2O2', 'CH2Cl2',
          'KCl', 'HepaRG cells', 'E2 media', 'phosphate-buffered saline (PBS)']
    assert [n for n in yes if not known.is_compound(n, {})] == []
    assert [n for n in no if known.is_compound(n, {})] == []
    assert not known.is_compound('MTT assay', {'title': 'MTT assay'})                 # the section's title as its product
    assert not known.makes_compounds({'title': 'Cell viability Flow cytometry'})
    assert known.makes_compounds({'title': 'Semisynthesis of BeetBlue'})
