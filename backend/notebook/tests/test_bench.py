"""SI export, the lab's reactions, sample family trees, HPLC methods, the plan board and the knowledge library
(the AI is replaced by a stand-in: no request leaves the test)."""
import io
import json
import types

import docx
import pytest
from django.contrib.auth.models import User
from django.core.files.uploadedfile import SimpleUploadedFile
from django.utils import timezone
from rest_framework.test import APIClient

from notebook import views_knowledge
from notebook.models import Dataset, Experiment, KnowledgeDoc, Membership, Project, Sample

pytestmark = pytest.mark.django_db


@pytest.fixture(autouse=True)
def media(tmp_path, settings):
    settings.MEDIA_ROOT = tmp_path / 'media'


def c_for(u):
    c = APIClient()
    c.force_authenticate(u)
    return c


@pytest.fixture
def world():
    from notebook.demo import make_demo_project
    ana = User.objects.create_user('ana', password='a-long-password-1', is_staff=True)
    eve = User.objects.create_user('eve', password='a-long-password-2')
    project, _ = make_demo_project(ana)
    return ana, eve, project


def test_si_export_makes_one_word_file_from_several_entries(world):
    ana, eve, project = world
    entries = list(Experiment.objects.filter(project=project).order_by('number'))
    body = {'type': 'doc', 'content': [{'type': 'paragraph', 'content': [{'type': 'text', 'text': 'Benzoic acid was refluxed.'}]}]}
    r = c_for(ana).post('/api/si/', {'project': project.id, 'title': 'SI of the paper', 'intro': 'General methods.\n\nAll reagents …',
                                     'entries': [{'experiment': e.id, 'heading': f'Compound {i + 1}: ester', 'reagents': [{'name': 'C7H6O2', 'mw': '122.12',
                                                  'amount': '1.22 g', 'moles': '10.0 mmol', 'equiv': '1.0'}], 'body': body, 'source': e.code}
                                                 for i, e in enumerate(entries)]}, format='json')
    assert r.status_code == 200 and r['Content-Disposition'].startswith('attachment')
    text = '\n'.join(p.text for p in docx.Document(io.BytesIO(r.content)).paragraphs)
    assert 'SI of the paper' in text and 'Compound 1: ester' in text and 'Compound 2: ester' in text and 'Benzoic acid was refluxed.' in text
    assert c_for(eve).post('/api/si/', {'project': project.id, 'entries': [{'experiment': entries[0].id}]}, format='json').status_code == 400


def test_lab_reactions_list_the_visible_reactions_only(world):
    ana, eve, project = world
    rows = c_for(ana).get('/api/lab-reactions/').data
    assert rows and all(r['molecules'] for r in rows)
    assert c_for(eve).get('/api/lab-reactions/').data == []


def test_a_sample_family_and_no_loops(world):
    ana, eve, project = world
    crude = Sample.objects.filter(project=project).first()
    c = c_for(ana)
    f1 = c.post('/api/samples/', {'project': project.id, 'name': 'fraction 3', 'parent': crude.id}, format='json').data
    f2 = c.post('/api/samples/', {'project': project.id, 'name': 'recrystallised', 'parent': f1['id']}, format='json').data
    fam = c.get(f'/api/samples/{f1["id"]}/family/').data
    assert [a['id'] for a in fam['ancestors']] == [crude.id] and fam['tree']['children'][0]['id'] == f2['id']
    assert c.patch(f'/api/samples/{crude.id}/', {'parent': f2['id']}, format='json').status_code == 400        # a loop
    other = Project.objects.create(code='OT', name='Other', created_by=ana)
    Membership.objects.create(project=other, user=ana, role=Membership.OWNER)
    stranger = c.post('/api/samples/', {'project': other.id, 'name': 'x'}, format='json').data
    assert c.patch(f'/api/samples/{f1["id"]}/', {'parent': stranger['id']}, format='json').status_code == 400


def test_hplc_methods_and_the_run_that_used_one(world):
    ana, eve, project = world
    c = c_for(ana)
    m = c.post('/api/lc-methods/', {'project': project.id, 'name': 'C18 20 min', 'column': 'C18 150 mm', 'flow': '1.0 mL/min'}, format='json').data
    d = Dataset.objects.get(sample__project=project, technique='lc')
    r = c.patch(f'/api/datasets/{d.id}/', {'method': m['id']}, format='json')
    assert r.data['method_name'] == 'C18 20 min'
    assert c.get(f'/api/lc-methods/?sample={d.sample_id}').data[0]['runs'] == 1
    assert c_for(eve).post('/api/lc-methods/', {'project': project.id, 'name': 'x'}, format='json').status_code in (400, 403)


def test_a_plan_card_becomes_an_entry_with_the_plan(world):
    ana, eve, project = world
    c = c_for(ana)
    card = c.post('/api/plan/', {'project': project.id, 'title': 'Esterification at 5 g', 'plan': 'Benzoic acid 5.0 g\nMeOH 50 mL',
                                 'day': str(timezone.localdate())}, format='json').data
    assert c.get('/api/plan/').data[0]['title'] == 'Esterification at 5 g'
    r = c.post(f'/api/plan/{card["id"]}/start/', {}, format='json').data
    e = Experiment.objects.get(pk=r['entry'])
    assert e.title == 'Esterification at 5 g' and 'Benzoic acid 5.0 g' in e.text and e.body['content'][0]['content'][0]['text'] == 'Plan'
    assert c.post(f'/api/plan/{card["id"]}/start/', {}, format='json').data['entry'] == e.id        # once
    assert c_for(eve).get('/api/plan/?who=all').data == []


# ------------------------------------------------------------------------------------------------ knowledge library
def add_doc(c, text, **extra):
    return c.post('/api/knowledge/', {'file': SimpleUploadedFile('old.txt', text.encode(), content_type='text/plain'),
                                      'title': extra.pop('title', 'Old procedures'), **extra}, format='multipart')


def test_library_documents_are_read_searched_and_linked_to_entries(world, monkeypatch):
    ana, eve, project = world
    monkeypatch.delenv('AI_ASSISTANT', raising=False)
    c = c_for(ana)
    assert add_doc(c_for(eve), 'x').status_code == 403                       # administrators add documents
    r = add_doc(c, 'Fischer esterification of benzoic acid in methanol gave methyl benzoate in 81 % yield.', year='2019')
    assert r.status_code == 201 and r.data['status'] == 'read' and r.data['has_text']
    assert [d['title'] for d in c_for(eve).get('/api/knowledge/?q=esterification').data] == ['Old procedures']   # lab-wide
    e = Experiment.objects.filter(project=project, number=1).first()
    rel = c.get(f'/api/knowledge/related/?experiment={e.id}').data
    assert rel and rel[0]['id'] == r.data['id'] and 'mentions' in rel[0]['why']
    private = add_doc(c, 'secret route', title='Unpublished', project=project.id).data
    assert private['id'] not in [d['id'] for d in c_for(eve).get('/api/knowledge/').data]           # members of the project only
    assert c.post(f'/api/knowledge/{r.data["id"]}/analyse/', {}, format='json').status_code == 400   # the AI is off
    assert c.post('/api/knowledge/ask/', {'question': 'how did we esterify?'}, format='json').status_code == 400
    assert c.get('/api/knowledge/settings/').data['ai'] is False


def fake_client(payload, captured):
    def create(**kw):
        captured.append(kw)
        return types.SimpleNamespace(stop_reason='end_turn', model='claude-opus-5-5',
                                     content=[types.SimpleNamespace(type='text', text=json.dumps(payload), citations=None)])
    return types.SimpleNamespace(beta=types.SimpleNamespace(messages=types.SimpleNamespace(create=create)))


def test_the_ai_reads_a_document_into_procedures_and_compounds(world, monkeypatch):
    ana, eve, project = world
    monkeypatch.setenv('AI_ASSISTANT', 'on')
    monkeypatch.setenv('AI_PROVIDER', 'anthropic')
    monkeypatch.setenv('ANTHROPIC_API_KEY', 'test-not-a-key')
    captured = []
    payload = {'summary': 'Esters of benzoic acid.', 'keywords': ['esterification'], 'procedures': [
        {'title': 'Methyl benzoate', 'text': 'Benzoic acid (1.22 g) in MeOH …', 'conditions': 'MeOH, H2SO4, reflux 3 h', 'yield': '81 %',
         'compounds': [{'name': 'methyl benzoate', 'role': 'product', 'smiles': 'COC(=O)c1ccccc1'}]}]}
    monkeypatch.setattr(views_knowledge, '_client', lambda: fake_client(payload, captured))
    monkeypatch.setattr(views_knowledge, '_analyse_later', lambda doc_id, user_id: _run_now(doc_id))
    c = c_for(ana)
    d = add_doc(c, 'Benzoic acid was esterified …', analyse='true').data
    doc = KnowledgeDoc.objects.get(pk=d['id'])
    assert doc.status == 'analysed' and doc.extracted['procedures'][0]['title'] == 'Methyl benzoate'
    kw = captured[0]
    assert kw['model'] == 'claude-opus-5-5' and kw['fallbacks'] == 'default' and kw['output_config']['format']['type'] == 'json_schema'
    # the browser adds the InChIKey; then an entry making methyl benzoate is linked by structure
    key = 'QPJVMBTYPHYUOC-UHFFFAOYSA-N'
    c.post(f'/api/knowledge/{doc.id}/compounds/', {'keys': {'0.0': key, '9.9': key, '0.1': 'not-a-key'}}, format='json')
    e = Experiment.objects.filter(project=project, number=1).first()
    e.molecules = [{'inchikey': key, 'role': 'product', 'smiles': 'COC(=O)c1ccccc1', 'formula': 'C8H8O2'}]
    e.save()
    rel = c.get(f'/api/knowledge/related/?experiment={e.id}').data
    assert rel[0]['id'] == doc.id and rel[0]['why'].startswith('same compound: methyl benzoate')
    # a question: answered from the documents, with them listed
    captured.clear()
    monkeypatch.setattr(views_knowledge, '_client', lambda: fake_client('The group used H2SO4 in methanol [1].', captured))
    a = c.post('/api/knowledge/ask/', {'question': 'Which acid did we use for the esterification?'}, format='json').data
    assert a['sources'][0]['id'] == doc.id and captured[0]['messages'][0]['content'][0]['type'] == 'document'


def _run_now(doc_id):
    doc = KnowledgeDoc.objects.get(pk=doc_id)
    data, model = views_knowledge.analyse(doc)
    doc.summary, doc.extracted, doc.status, doc.analysed_by = data['summary'], {'procedures': data['procedures'], 'keywords': data['keywords']}, 'analysed', model
    doc.save()


def test_the_local_model_reads_a_long_document_in_parts_and_answers(world, monkeypatch):
    from notebook import ai_local
    ana, eve, project = world
    monkeypatch.setenv('AI_ASSISTANT', 'on')
    monkeypatch.delenv('AI_PROVIDER', raising=False)                 # local is the default
    monkeypatch.delenv('ANTHROPIC_API_KEY', raising=False)
    calls = []

    def chat(system, user, schema=None, **kw):
        calls.append((user[:80], schema is not None, user))
        if schema is ai_local.SUMMARY:
            return {'summary': 'Esters.'}
        if schema is ai_local.PROCEDURES:
            assert 'title' not in schema['properties']['procedures']['items']['properties']   # not asked: copied
            return {'keywords': ['esterification'], 'procedures': [
                {'heading': 'Methyl benzoate (2a).', 'conditions': 'reflux',
                 'compounds': [{'name': 'benzoic acid', 'role': 'reactant'}]},
                {'heading': 'Ethyl benzoate (9z).', 'conditions': '', 'compounds': []}]}
        return 'Sulfuric acid in methanol [1].'
    monkeypatch.setattr(ai_local, 'chat', chat)
    monkeypatch.setattr(views_knowledge, '_analyse_later', lambda doc_id, user_id: _run_now(doc_id))
    c = c_for(ana)
    assert c.get('/api/knowledge/settings/').data['provider'] == 'local'
    long_text = ('Benzoic acid was esterified with methanol and sulfuric acid under reflux.' + chr(10) * 2) * 800   # ~60,000 characters
    nmr = '1H NMR (400 MHz, CDCl3) δ 8.04 (d, J = 7.6 Hz, 2H), 3.91 (s, 3H).'
    long_text = (long_text[:20000] + chr(10) * 2 + 'Methyl benzoate (2a). Benzoic acid (1.22 g) in MeOH was heated; 1.09 g, 81% yield.'
                 + chr(10) * 2 + nmr + chr(10) * 2 + long_text[20000:])
    d = add_doc(c, long_text, analyse='true').data
    doc = KnowledgeDoc.objects.get(pk=d['id'])
    parts = [u for u, _s, _all in calls if 'Part' in u]
    every = ai_local.parts(ai_local.procedure_text(doc.text))
    assert len(every) > 3 and doc.status == 'analysed'
    assert len(parts) == len([c for c in every if ai_local.has_procedure(c)]) < len(every)   # parts without one are not read
    assert not any('1H NMR' in whole for _u, schema, whole in calls if schema)       # data paragraphs are not read for procedures
    procs = doc.extracted['procedures']
    found = [p for p in procs if p['checked']]
    assert len(found) == 1 and found[0]['title'] == 'Methyl benzoate (2a)'             # the heading as written, once
    assert found[0]['yield'] == '81 %' and found[0]['text'].startswith('Methyl benzoate (2a). Benzoic acid (1.22 g)')  # from the text
    assert [(c['name'], c['role']) for c in found[0]['compounds']] == [('benzoic acid', 'reactant'), ('Methyl benzoate', 'product')]
    assert [p['title'] for p in procs if not p['checked']] == ['Ethyl benzoate (9z).']  # not in the text: kept, marked
    a = c.post('/api/knowledge/ask/', {'question': 'Which acid catalysed the esterification with methanol?'}, format='json').data
    assert a['answer'].startswith('Sulfuric acid') and a['sources'][0]['cited'] is True
    asked = calls[-1][2]
    assert len(asked) / ai_local.CHARS_PER_TOKEN + ai_local.ANSWER_LIMIT < ai_local.CONTEXT       # fits the model's window


def test_compounds_match_samples_by_name():
    from notebook.views_knowledge import _named, _norm
    samples = [_norm('Methyl benzoate, after work-up'), _norm('DEMO2-001-1 crude')]
    assert _named('methyl benzoate (2a)', samples)
    assert not _named('benzoate', samples)                 # too short to be sure
    assert not _named('methanol', [_norm('methanol, dry')])   # common solvents never link
    assert not _named('ethyl benzoate', samples)


def test_names_become_structures_with_opsin():
    import shutil
    from notebook import opsin
    assert opsin.clean('Benzyl-2-(4-fluorophenyl)-9-azapentacyclo[4.3.0.02,5.03,8.04,7]nonane-9- carboxylate (9c).') == \
        'Benzyl-2-(4-fluorophenyl)-9-azapentacyclo[4.3.0.02,5.03,8.04,7]nonane-9-carboxylate'
    assert opsin.clean('2n: 3-benzyl-6-fluorobenzo[d][1,2,3]triazin-4(3H)-one') == '3-benzyl-6-fluorobenzo[d][1,2,3]triazin-4(3H)-one'
    if not shutil.which('java'):
        pytest.skip('no Java here (the Docker image has it)')
    ex = opsin.add_structures({'procedures': [{'title': '2n: 3-benzyl-6-fluorobenzo[d][1,2,3]triazin-4(3H)-one',
                                               'compounds': [{'name': 'methyl 4-nitrobenzoate (2a)', 'role': 'reactant'},
                                                             {'name': 'Pd/C', 'role': 'catalyst'}]}]})
    comps = ex['procedures'][0]['compounds']
    assert comps[0]['inchikey'] == 'YOJAHJGBFDPSDI-UHFFFAOYSA-N'          # methyl 4-nitrobenzoate
    assert 'inchikey' not in comps[1]                                     # "Pd/C": no structure, no guess
    assert comps[2]['role'] == 'product' and comps[2]['inchikey'] == 'ITPZASTVSIDOPK-UHFFFAOYSA-N'
