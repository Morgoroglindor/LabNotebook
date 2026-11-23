"""The library's known structures: what the lab says a name means, for the names OPSIN cannot read.

GET    knowledge/structures/                 the known ones (and suggestions), and the names of the library still without one
POST   knowledge/structures/                 {name, smiles, inchikey} or {name, systematic}: set by a person (accepted)
POST   knowledge/structures/pubchem/         {name}: PubChem's structure for it, as a suggestion (when turned on)
POST   knowledge/structures/figures/<doc>/   read the document's figures for its compounds without a structure (background)
POST   knowledge/structures/<id>/accept/     a suggestion accepted: every procedure naming it gets it
DELETE knowledge/structures/<id>/            forgotten (or a suggestion turned down)
"""
import re
from collections import Counter

from rest_framework.decorators import api_view
from rest_framework.exceptions import NotFound, ValidationError
from rest_framework.response import Response

from . import known
from .models import KnowledgeDoc, KnownStructure, audit
from .views_knowledge import _admin, visible_docs


def _out(k, seen=None):
    """One known structure; the document it came from only for those who can see that document (``seen``: their
    documents' ids; None: the person who just made it). The crop it was read from only while it is a suggestion."""
    shown = k.doc_id is not None and (seen is None or k.doc_id in seen)
    return dict(id=k.id, name=k.name, smiles=k.smiles, inchikey=k.inchikey, source=k.source, source_label=k.get_source_display(),
                note=k.note, accepted=k.accepted, picture='' if k.accepted else k.picture, doc=k.doc_id if shown else None,
                doc_title=k.doc.title if shown else None,
                set_by=(k.set_by.get_full_name() or k.set_by.username) if k.set_by else None, updated_at=k.updated_at)


def _missing(user):
    """The names of the library's compounds without a structure, most named first: [{name, count, docs: [{id, title}]}]."""
    count, docs, shown = Counter(), {}, {}
    for d in visible_docs(user).exclude(extracted={}).only('id', 'title', 'extracted'):
        for p in (d.extracted or {}).get('procedures', []):
            if p.get('checked') is False:
                continue
            if not known.makes_compounds(p):
                continue                                         # an assay or a measurement: its "compounds" are not made
            for c in p.get('compounds', []):
                name = (c.get('name') or '').strip()
                if not name or c.get('smiles') or not known.is_compound(name, p):
                    continue
                key = KnownStructure.key_of(name)
                count[key] += 1
                shown.setdefault(key, name)
                docs.setdefault(key, {})[d.id] = d.title
    pending = set(KnownStructure.objects.filter(key__in=list(count), accepted=False).values_list('key', flat=True))
    return [dict(name=shown[k], count=n, suggested=k in pending, docs=[dict(id=i, title=t) for i, t in docs[k].items()][:5])
            for k, n in count.most_common(200)]


def _save(request, name, smiles, inchikey, source, note='', accepted=True, doc=None, picture=''):
    if not known.INCHIKEY.fullmatch(inchikey or ''):
        raise ValidationError('This structure could not be read (no InChIKey).')
    key = KnownStructure.key_of(name)
    ks = KnownStructure.objects.filter(key=key).first()
    if ks and ks.accepted and not accepted:
        return ks                                                # a suggestion never replaces what a person accepted
    ks = ks or KnownStructure(key=key)
    ks.name, ks.smiles, ks.inchikey, ks.source, ks.note, ks.accepted = name.strip()[:200], smiles.strip(), inchikey, source, note[:300], accepted
    ks.doc, ks.picture = doc, picture
    ks.set_by = request.user if accepted else None
    ks.save()
    if accepted:
        audit(request.user, 'structure set', name=ks.name, smiles=ks.smiles, source=ks.source, documents=known.apply_everywhere(ks))
    return ks


@api_view(['GET', 'POST'])
def structures(request):
    if request.method == 'GET':
        qs = KnownStructure.objects.select_related('doc', 'set_by')
        seen = set(visible_docs(request.user).values_list('id', flat=True))
        return Response(dict(known=[_out(k, seen) for k in qs], missing=_missing(request.user), pubchem=known.pubchem_on(),
                             figures=bool(figures_url())))
    _admin(request)
    name = (request.data.get('name') or '').strip()
    if not name:
        raise ValidationError('Which name?')
    smiles, inchikey, note = (request.data.get('smiles') or '').strip(), (request.data.get('inchikey') or '').strip(), ''
    systematic = (request.data.get('systematic') or '').strip()
    if systematic and not smiles:                                # a systematic name for it: OPSIN reads it
        from .opsin import structures as opsin
        got = opsin([systematic]).get(systematic)
        if not got:
            raise ValidationError(f'OPSIN could not read "{systematic}": give its SMILES instead.')
        smiles, inchikey, note = got[0], got[1], f'From the name {systematic}'[:300]
    if not smiles:
        raise ValidationError('Give its SMILES or a systematic name.')
    return Response(_out(_save(request, name, smiles, inchikey, 'person', note or (request.data.get('note') or ''))), status=201)


@api_view(['POST'])
def lookup_pubchem(request):
    _admin(request)
    if not known.pubchem_on():
        raise ValidationError('PubChem look-ups are off on this server (PUBCHEM_LOOKUP=on in its .env turns them on).')
    name = (request.data.get('name') or '').strip()
    got = known.pubchem(name) if name else None
    if not got:
        raise NotFound(f'PubChem has no compound named "{name}".')
    note = f'PubChem CID {got["cid"]}' + (f': {got["iupac"]}' if got['iupac'] else '') + (' (one of several of that name)' if got['many'] else '')
    return Response(_out(_save(request, name, got['smiles'], got['inchikey'], 'pubchem', note, accepted=False)), status=201)


@api_view(['POST'])
def accept(request, pk):
    _admin(request)
    ks = KnownStructure.objects.filter(pk=pk).first()
    if not ks:
        raise NotFound()
    ks.accepted, ks.set_by = True, request.user
    ks.save()
    audit(request.user, 'structure accepted', name=ks.name, smiles=ks.smiles, source=ks.source, documents=known.apply_everywhere(ks))
    return Response(_out(ks))


@api_view(['DELETE'])
def forget(request, pk):
    _admin(request)
    ks = KnownStructure.objects.filter(pk=pk).first()
    if not ks:
        raise NotFound()
    if ks.accepted:
        known.apply_everywhere(ks, removed=True)
        audit(request.user, 'structure forgotten', name=ks.name, smiles=ks.smiles)
    ks.delete()
    return Response(status=204)


def figures_url():
    import os
    return os.environ.get('STRUCTURE_READER_URL', '').rstrip('/')


@api_view(['POST'])
def read_figures(request, pk):
    _admin(request)
    doc = KnowledgeDoc.objects.filter(pk=pk).first()
    if not doc or not visible_docs(request.user).filter(pk=pk).exists():
        raise NotFound()
    if not figures_url():
        raise ValidationError('No structure reader on this server (see the README: the "structures" service).')
    from .figures import read_later
    doc.extracted = {**(doc.extracted or {}), 'figures': {'reading': True}}   # shown on the document until it is done
    doc.save(update_fields=['extracted'])
    audit(request.user, 'library figures read', title=doc.title)
    read_later(doc.id, request.user.id)
    return Response({'status': 'reading'}, status=202)
