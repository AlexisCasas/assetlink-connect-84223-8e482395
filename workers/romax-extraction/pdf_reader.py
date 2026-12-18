"""Restricted PDF text reader for isolated synthetic QA. No rendering, OCR or actions."""
import io
import logging
import re
import unicodedata
import zlib
from pypdf import PdfReader
from pypdf.generic import DictionaryObject, ArrayObject, IndirectObject, StreamObject, NameObject, ContentStream, NullObject

MAX_FILE=10*1024*1024
MAX_PART=8*1024*1024
MAX_EXPANDED=40*1024*1024
MAX_PAGES=100
MAX_BLOCKS=1000
MAX_CHARS=200000
MAX_CANDIDATES=500
# Deliberately deny forms, scripts, annotations, links, file references and active content.
DENY={"/OpenAction","/AA","/A","/JS","/JavaScript","/Launch","/URI","/GoToR","/GoToE","/SubmitForm","/ImportData","/RichMedia","/EmbeddedFiles","/EmbeddedFile","/Filespec","/EF","/AF","/AcroForm","/XFA","/Annots","/Collection","/3D","/Movie","/Sound","/Rendition","/Action","/F","/FFilter","/FDecodeParms","/AlternatePresentations","/ObjStm","/XRefStm","/Prev","/Encrypt","/PieceInfo"}
ACTIVE_NAMES={"/JavaScript","/Launch","/URI","/GoToR","/GoToE","/SubmitForm","/ImportData","/RichMedia","/EmbeddedFile","/Filespec","/Action","/Rendition","/Movie","/Sound","/3D","/XFA","/ObjStm","/XRef","/PS"}
# A plain clickable link is tolerated and never followed. Nothing else in an annotation is.
LINK=re.compile(r"(?:https?://|mailto:)[^\x00-\x20\x7f]{1,2000}\Z",re.I)
LINK_KEYS={"/Type","/Subtype","/Rect","/Border","/BS","/C","/H","/F","/A","/Dest","/QuadPoints","/StructParent","/P","/NM","/M","/Contents"}
ACTION_KEYS={"/Type","/S","/URI","/D","/IsMap"}
# Pypdf diagnostic strings can include source data. Never emit them.
logging.disable(logging.CRITICAL)
class Reject(Exception):
    def __init__(self,reason):
        self.reason=reason
        super().__init__(reason)
def reject(reason="unsafe_structure"):
    raise Reject(reason)
def result(status,reason,evidence=None,candidates=None):
    return {"status":status,"reason":reason,"evidence":evidence or [],"candidates":candidates or []}
def norm(s):
    return " ".join("".join(c for c in unicodedata.normalize("NFKD",s.lower()) if not unicodedata.combining(c)).split())

def preflight(data):
    if not isinstance(data,bytes) or len(data)>MAX_FILE: reject("limit")
    if not re.match(rb"%PDF-(?:1\.[0-7]|2\.0)(?:\r\n|\r|\n)",data): reject("unsupported_format")
    # Pilot subset: one classic xref table, no hybrid or incremental revisions.
    end=re.search(rb"startxref\s+([0-9]{1,10})\s+%%EOF[ \t\r\n]*\Z",data)
    if not end: reject()
    off=int(end[1])
    if off>=len(data) or not re.match(rb"xref(?:\r\n|\n|\r)",data[off:]): reject("unsupported_format")
    if len(re.findall(rb"(?m)^startxref[ \t\r]*$",data))!=1: reject("unsupported_format")

def direct(value):
    return value.get_object() if isinstance(value,IndirectObject) else value

def plain(value,depth=0):
    """Only numbers, names, strings and short arrays of them: no nested dictionaries."""
    value=direct(value)
    if depth>3 or isinstance(value,DictionaryObject): return False
    if isinstance(value,ArrayObject): return len(value)<=64 and all(plain(v,depth+1) for v in value)
    return True

def is_link(obj):
    """Validate one /Link annotation completely. False means: inspect it as hostile."""
    if not isinstance(obj,DictionaryObject) or isinstance(obj,StreamObject): return False
    if obj.get("/Subtype")!="/Link" or not set(map(str,obj.keys()))<=LINK_KEYS: return False
    for key in obj.keys():
        value=obj.raw_get(key)
        if key=="/A":
            action=direct(value)
            if not isinstance(action,DictionaryObject) or isinstance(action,StreamObject): return False
            if not set(map(str,action.keys()))<=ACTION_KEYS or action.get("/Type","/Action")!="/Action": return False
            kind=action.get("/S")
            if kind=="/URI":
                target=direct(action.get("/URI"))
                if not isinstance(target,(str,bytes)): return False
                if not LINK.match(target.decode("latin-1") if isinstance(target,bytes) else str(target)): return False
            elif kind!="/GoTo" or "/URI" in action or not plain(action.get("/D")): return False
        elif key=="/P": continue
        elif not plain(value): return False
    return True

VIEWS={"/XYZ","/Fit","/FitH","/FitV","/FitB","/FitBH","/FitBV","/FitR"}

def is_view(value):
    """An opening view is a page reference plus zoom numbers. It is not an action."""
    value=direct(value)
    if not isinstance(value,ArrayObject) or not 2<=len(value)<=6: return False
    if not isinstance(value[0],IndirectObject) or str(value[1]) not in VIEWS: return False
    return all(isinstance(direct(v),(int,float,NullObject)) for v in list(value)[2:])

# In the accessibility tree of a tagged PDF, /A holds layout attributes, not an action.
ATTRIBUTE_OWNERS={"/Layout","/List","/Table"}
ATTRIBUTE_KEYS={"/O","/Placement","/WritingMode","/BBox","/Width","/Height","/TextAlign","/BlockAlign","/InlineAlign","/SpaceBefore","/SpaceAfter","/StartIndent","/EndIndent","/TextIndent","/LineHeight","/TextDecorationType","/ListNumbering","/RowSpan","/ColSpan","/Headers","/Scope","/Summary"}

def is_layout(value):
    value=direct(value)
    items=value if isinstance(value,ArrayObject) else [value]
    if len(items)>16: return False
    for item in items:
        item=direct(item)
        if not isinstance(item,DictionaryObject) or isinstance(item,StreamObject): return False
        if str(item.get("/O")) not in ATTRIBUTE_OWNERS or not set(map(str,item.keys()))<=ATTRIBUTE_KEYS: return False
        if not all(plain(item.raw_get(k)) for k in item.keys()): return False
    return True

def safe_graph(reader):
    """Bound inspection of all classic xref entries and direct descendants before extraction."""
    seen=set(); nodes=0; decoded=0; object_count=0
    def visit(obj,depth=0):
        nonlocal nodes,decoded
        if depth>64: reject("limit")
        if isinstance(obj,IndirectObject):
            key=(obj.idnum,obj.generation)
            if key in seen: return
            seen.add(key)
            obj=obj.get_object()
        nodes+=1
        if nodes>120000: reject("limit")
        if isinstance(obj,NameObject) and str(obj) in ACTIVE_NAMES: reject()
        if isinstance(obj,DictionaryObject):
            if is_link(obj): return
            keys=set(map(str,obj.keys()))
            if "/Annots" in keys:
                annots=direct(obj.raw_get("/Annots"))
                if not isinstance(annots,ArrayObject) or len(annots)>500 or not all(is_link(direct(a)) for a in annots): reject()
                keys.discard("/Annots")
            if "/OpenAction" in keys and obj.get("/Type")=="/Catalog" and is_view(obj.raw_get("/OpenAction")):
                keys.discard("/OpenAction")
            if "/A" in keys and obj.get("/Type")=="/StructElem" and is_layout(obj.raw_get("/A")):
                keys.discard("/A")
            if "/Metadata" in keys:
                # XMP is bounded like any stream and never parsed.
                meta=direct(obj.raw_get("/Metadata"))
                if not isinstance(meta,StreamObject) or meta.get("/Type")!="/Metadata" or meta.get("/Subtype")!="/XML": reject()
            if keys & DENY: reject()
            if isinstance(obj,StreamObject):
                # Only plain or single Flate for non-image data. Bounded independent
                # inflation before pypdf's own decoding; no external stream reference.
                raw=obj._data
                if not isinstance(raw,bytes) or len(raw)>MAX_PART: reject("limit")
                filt=obj.get("/Filter")
                if isinstance(filt,IndirectObject): filt=filt.get_object()
                if isinstance(filt,ArrayObject):
                    if len(filt)!=1: reject("unsupported_format")
                    filt=filt[0]
                if isinstance(filt,IndirectObject): filt=filt.get_object()
                if filt is not None and not isinstance(filt,(NameObject,NullObject)): reject()
                filt=None if filt is None or isinstance(filt,NullObject) else str(filt)
                image=obj.get("/Subtype")=="/Image"
                if image:
                    # Never inflate image data or render it. Bound dimensions for later inspection.
                    w,h=obj.get("/Width"),obj.get("/Height")
                    if type(w).__name__!="NumberObject" or type(h).__name__!="NumberObject" or not 1<=int(w)<=10000 or not 1<=int(h)<=10000 or int(w)*int(h)>40000000: reject("limit")
                    if filt not in (None,"/FlateDecode","/DCTDecode"): reject("unsupported_format")
                else:
                    if obj.get("/DecodeParms") is not None: reject("unsupported_format")
                    if filt not in (None,"/FlateDecode"): reject("unsupported_format")
                    n=len(raw)
                    if filt=="/FlateDecode":
                        d=zlib.decompressobj()
                        try:
                            expanded=d.decompress(raw,MAX_PART+1)
                        except zlib.error: reject()
                        n=len(expanded)
                        if n>MAX_PART or n>100*max(1,len(raw)) or d.unconsumed_tail: reject("limit")
                        if not d.eof or d.unused_data: reject()
                    decoded+=n
                    if decoded>MAX_EXPANDED: reject("limit")
            for k,v in obj.items():
                if k!="/Annots": visit(v,depth+1)
        elif isinstance(obj,ArrayObject):
            for v in obj: visit(v,depth+1)
    if getattr(reader,"xref_objStm",{}): reject("unsupported_format")
    # Actions stored as separate objects are cleared only when a valid link owns them.
    for generation,entries in reader.xref.items():
        if generation==65535: continue
        for num in list(entries)[:5001]:
            if num==0: continue
            candidate=IndirectObject(num,generation,reader).get_object()
            links=[candidate]
            if isinstance(candidate,DictionaryObject) and "/Annots" in candidate:
                annots=direct(candidate.raw_get("/Annots"))
                if isinstance(annots,ArrayObject) and len(annots)<=500: links+=[direct(a) for a in annots]
            for link in links:
                if is_link(link) and "/A" in link:
                    action=link.raw_get("/A")
                    if isinstance(action,IndirectObject): seen.add((action.idnum,action.generation))
    visit(reader.trailer)
    for generation,entries in reader.xref.items():
        if generation==65535: continue
        for num in entries:
            if num==0: continue
            object_count+=1
            if object_count>5000: reject("limit")
            visit(IndirectObject(num,generation,reader))
    # Root must be a conventional document with a Pages tree.
    if reader.trailer["/Root"].get("/Type")!="/Catalog": reject()

CATEGORIES=[
 ("exclusion",r"exclusiones?|no incluye|fuera de alcance|no se considera"),
 ("risk",r"riesgos?|seguridad(?: y salud)?|seguridad industrial|prevencion"),
 ("missing_information",r"consultas?|informacion faltante|pendientes|aclaraciones"),
 ("deliverable",r"entregables?|productos a entregar|documentacion a entregar"),
 ("requested_service",r"objeto(?: del servicio)?|servicio solicitado|objetivo(?: del servicio)?"),
 ("scope",r"alcance(?: del servicio| de los trabajos)?|trabajos incluidos|actividades"),
 ("technical_requirement",r"requisitos(?: tecnicos)?|especificaciones(?: tecnicas)?|consideraciones(?: tecnicas)?|condiciones(?: tecnicas)?|normativa"),
]
def classify_heading(line):
    # Explicit headings only; no semantic guesses or invented quantities.
    normalized=norm(line)
    normalized=re.sub(r"^\d+(?:\.\d+)*[.)]?\s+","",normalized)
    for kind,pattern in CATEGORIES:
        m=re.match(r"^(?:"+pattern+r")(?=\s*:|$)",normalized)
        if m:
            return kind
    return None
def unknown_heading(line):
    # Conservative boundary: unknown short label or uppercase heading, never inherit
    # the last section across a likely new section.
    prefix=line.split(":",1)[0].strip()
    return (":" in line and 1<=len(prefix)<=80 and bool(re.search(r"[A-Za-zÀ-ÿ]",prefix))) or (
        len(line)<=100 and any(c.isalpha() for c in line) and line.isupper())

def looks_table(line):
    # Spacing, pipe or tab separators; multiple numeric columns are ambiguous.
    return bool(re.search(r"\t|\|[^\n]*\|| {3,}|\b\d+(?:[.,]\d+)?\s+(?:und|glb|m2|m3|kg|m)\s+\d",line,re.I))

def extract(data):
    try:
        preflight(data)
        reader=PdfReader(io.BytesIO(data),strict=True)
        if reader.is_encrypted: reject("encrypted")
        safe_graph(reader)
        page_count=len(reader.pages)
        if not 1<=page_count<=MAX_PAGES: reject("limit" if page_count>MAX_PAGES else "no_text")
        evidence=[];candidates=[];chars=0;partial=False;reason="unsupported_format"
        def add(page,block,line):
            nonlocal chars,partial,reason
            if len(line)>4000 or len(evidence)>=MAX_BLOCKS or chars+len(line)>MAX_CHARS:
                partial=True;reason="limit";return None
            evidence.append({"location":{"page":page,"block":block},"excerpt":line})
            chars+=len(line)
            return len(evidence)
        for pn,page in enumerate(reader.pages,1):
            if page.get("/Type")!="/Page": reject()
            resources=page.get("/Resources") or {}
            if hasattr(resources,"get_object"): resources=resources.get_object()
            xobjects=resources.get("/XObject") or {}
            if hasattr(xobjects,"get_object"): xobjects=xobjects.get_object()
            # No form recursion; preserve text-only pages; mixed/image pages require review.
            if xobjects:
                for xo in xobjects.values():
                    if xo.get_object().get("/Subtype")!="/Image": reject("unsupported_format")
                partial=True
            contents=page.get_contents()
            if contents is not None:
                for operands,op in contents.operations:
                    if op==b"INLINE IMAGE": reject("unsupported_format")
                    if op==b"Tr" and operands and int(operands[0]) not in (0,1,2): reject("unsupported_format")
            text=page.extract_text() or ""
            if not text.strip():
                partial=True
                if reason!="limit": reason="no_text"
                continue
            category=None; block=0
            for original in text.splitlines():
                line=original.strip()
                if not line: continue
                block+=1
                if "\ufffd" in line or any(ord(c)<32 and c!="\t" for c in line):
                    partial=True
                    continue
                ordinal=add(pn,block,line)
                if ordinal is None: continue
                heading=classify_heading(line)
                if heading is not None: category=heading
                # Unknown sections and tables stay literal; no fabricated table structure.
                if looks_table(line):
                    category=None
                    partial=True
                    continue
                if heading is None and unknown_heading(line):
                    category=None
                    partial=True
                    continue
                if category is None:
                    partial=True
                    continue
                if heading and ":" not in line: continue
                if heading and not line.split(":",1)[1].strip(): continue
                if len(line)>2000 or len(candidates)>=MAX_CANDIDATES:
                    partial=True;reason="limit";continue
                # Description is exact evidence, not a generated summary. Unknown units/quantities omitted.
                candidates.append({"kind":category,"evidence_ordinal":ordinal,"proposal":{"description":line,"flags":[]}})
        # No fabricated evidence for wholly scanned docs.
        if not evidence:
            return result("unsupported","no_text")
        if not candidates: partial=True
        return result("partial" if partial else "succeeded",reason if partial else None,evidence,candidates)
    except Reject as e:
        return result("unsupported",e.reason)
    except Exception:
        # No raw exception strings, object contents, paths or source text in logs.
        return result("unsupported","unsafe_structure")
