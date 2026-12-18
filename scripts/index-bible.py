"""Build the verse lookup from eBible VPL exports and SIL English/Russian Protestant mappings."""
import collections, gzip, hashlib, json, pathlib, re, sys
folder = pathlib.Path(sys.argv[1])
out = pathlib.Path(__file__).resolve().parents[1]/'packages'/'sermon'
pins = {
 "russyn_vpl.txt":"40b3e2c17769439b4743f94c0cf7ec18c02dbc68a6967c5bf096874fbee6a872",
 "eng-web_vpl.txt":"05db275e551244872b303d0dc03bb7ff2a8242f6fb3b44b3daf3ad71199bddb2",
 "eng.vrs":"003981c7f43c69b73b60d40a3f35f72e7ee017a686a6fb206f19a1b721157541",
 "rsc.vrs":"10beba712a98f9175268b770c24193897a1e6cdc0e5f2bb413423a839781471a",
}
def read(name):
 b=(folder/name).read_bytes()
 if hashlib.sha256(b).hexdigest()!=pins[name]: raise ValueError(name+" needs review")
 return b.decode('utf-8-sig').splitlines()
def verses(name):
 result={}
 for line in read(name):
  if not line.strip():continue
  book,ref,text=line.split(" ",2)
  if text.strip():result[book+" "+ref]=text.strip()
 return result
def expand(ref):
 code,ch,start,end = re.fullmatch(r"(\w+) (\d+):(\d+)(?:-(\d+))?",ref.strip()).groups()
 code = dict(SNG="SOL",EZK="EZE",JOL="JOE",NAM="NAH",MRK="MAR",JHN="JOH",PHP="PHI",JAS="JAM",**{"1JN":"1JO","2JN":"2JO","3JN":"3JO"}).get(code,code)
 return [f'{code} {int(ch)}:{v}' for v in range(int(start),int(end or start)+1)]
def maps(name):
 result=collections.defaultdict(list)
 for line in read(name):
  line=line.split("#")[0].strip()
  if "=" not in line:continue
  left,right=line.split("=")
  if not re.fullmatch(r"\w+ \d+:\d+(-\d+)?",right.strip()): continue
  a,b=expand(left),expand(right)
  for i,key in enumerate(a):
   result[key].extend(b if len(a)==1 else b[i:i+1] or b[-1:])
 return result
en,ru=verses('eng-web_vpl.txt'),verses('russyn_vpl.txt')
books={v.split()[0] for v in ru}
em,rm=maps('eng.vrs'),maps('rsc.vrs')
inverse=collections.defaultdict(list)
for key in ru:
 for base in rm.get(key,[key]):inverse[base].append(key)
index={}
for key,text in en.items():
 if key.split()[0] not in books: continue
 matches=list(dict.fromkeys(r for base in em.get(key,[key]) for r in inverse[base]))
 index[key]=[text,matches]
assert index["PSA 23:1"][1]==["PSA 22:1"]
assert index["PSA 51:1"][1]==["PSA 50:3"]
print("books",len(books),"Russian",len(ru),"English",len(index),"unmapped",sum(not row[1] for row in index.values()))
data=json.dumps([ru,index],ensure_ascii=False,separators=(',',':')).encode()
(out/"verses.json.gz").write_bytes(gzip.compress(data,mtime=0))
