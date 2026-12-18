"""Index local, authorized target editions. No network or credentials."""
from pathlib import Path
import hashlib, json, gzip, zipfile, sys, re

root = Path(__file__).resolve().parents[1]
folder = Path(sys.argv[1])
books = json.loads((root / 'packages/contracts/books.json').read_text())
spanish = """genesis exodo levitico numeros deuteronomio josue jueces rut 1-samuel 2-samuel 1-reyes 2-reyes 1-cronicas 2-cronicas esdras nehemias ester job salmos proverbios eclesiastes cantares isaias jeremias lamentaciones ezequiel daniel oseas joel amos abdias jonas miqueas nahum habacuc sofonias hageo zacarias malaquias mateo marcos lucas juan hechos romanos 1-corintios 2-corintios galatas efesios filipenses colosenses 1-tesalonicenses 2-tesalonicenses 1-timoteo 2-timoteo tito filemon hebreos santiago 1-pedro 2-pedro 1-juan 2-juan 3-juan judas apocalipsis""".split()
assert len(spanish)==len(books)
codes = dict(zip(spanish, [b[0] for b in books]))
names = {'es': {}, 'uk': {}}
data = {'es': {}, 'uk': {}}
def add(lang, code, name, ch, verse, text):
    if lang == 'es':
        name = name.replace('-', ' ')
        for plain, accented in zip('Genesis Exodo Levitico Numeros Deuteronomio Josue Cronicas Nehemias Eclesiastes Isaias Jeremias Ezequiel Oseas Abdias Jonas Miqueas Nahum Sofonias Zacarias Malaquias Galatas Filemon'.split(), 'Génesis Éxodo Levítico Números Deuteronomio Josué Crónicas Nehemías Eclesiastés Isaías Jeremías Ezequiel Oseas Abdías Jonás Miqueas Nahúm Sofonías Zacarías Malaquías Gálatas Filemón'.split()):
            name = name.replace(plain, accented)
    names[lang][code] = name
    key = f'{code} {int(ch)}:{int(verse)}'
    if key in data[lang]: raise ValueError(key)
    text = re.sub(r'\s+', ' ', text).strip()
    if text and not re.search('[<>]',text): data[lang][key] = text
archive = zipfile.ZipFile(folder / 'rvr.zip')
if archive.comment != b'23388584109b9d75b271e54525d3c57b07d27d82': raise ValueError('Review RVR60 source')
for path in archive.namelist():
    if not path.endswith('.json'): continue
    row = json.loads(archive.read(path))
    code = codes[path.split('/')[1]]
    for v in row['vers']:
        add('es',code,row['name'],row['chapter'],v['number'],v['verse'])
source = (folder / 'uk.json').read_bytes()
if hashlib.sha256(source).hexdigest() != '054b99a706f57bdecbd41c56ab82ef7520bf243ad2a94330dfb92d38089305e4': raise ValueError('Review Ohienko source')
for book in json.loads(source)['books']:
    code = books[book['nr']-1][0]
    for chapter in book['chapters']:
        for v in chapter['verses']:
            add('uk',code,book['name'],v['chapter'],v['verse'],v['text'].replace('\u0301',''))
for code in data:
    print(code,len(names[code]),len(data[code]),names[code]['JOH'])
    assert len(names[code]) == 66 and len(data[code]) > 30000
assert 'amó Dios' in data['es']['JOH 3:16'] and 'Бог полюбив' in data['uk']['JOH 3:16']
assert 'Пастир' in data['uk']['PSA 22:1']
dest = root/'.local/bibles'
dest.mkdir(parents=True,exist_ok=True)
def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(',',':')).encode()
(root/'packages/sermon/book-names.json').write_bytes(encode(names))
(dest/'rvr60.json.gz').write_bytes(gzip.compress(encode(data['es']),mtime=0))
(root/'packages/sermon/ohienko.json.gz').write_bytes(gzip.compress(encode(data['uk']),mtime=0))
