"""Independent host-side DOCX/TXT result boundary; no document parsing here."""
import json
from broker import Failure,MAX_OUTPUT
from xlsx_contract import unique
KINDS={"requested_service","scope","technical_requirement","exclusion","risk","missing_information","deliverable"}
def checked(raw,mime):
    try:
        if not isinstance(raw,bytes) or len(raw)>MAX_OUTPUT: raise ValueError()
        x=json.loads(raw.decode("utf-8"),object_pairs_hook=unique,parse_constant=lambda _: (_ for _ in ()).throw(ValueError()))
        if type(x)!=dict or set(x)!={"status","reason","evidence","candidates"}: raise ValueError()
        s,r,e,c=(x[k] for k in ("status","reason","evidence","candidates"))
        if type(e)!=list or type(c)!=list or len(e)>1000 or len(c)>500: raise ValueError()
        if s=="unsupported":
            if r not in ("limit","no_text","unsafe_structure","encrypted","unsupported_format") or e or c: raise ValueError()
        elif s=="succeeded":
            if r is not None or not e or not c: raise ValueError()
        elif s=="partial":
            if r not in ("limit","unsupported_format","no_text") or not e: raise ValueError()
        else: raise ValueError()
        total=0;seen=set()
        for b in e:
            if type(b)!=dict or set(b)!={"location","excerpt"}: raise ValueError()
            loc=b["location"]; text=b["excerpt"]
            if type(text)!=str or not 1<=len(text)<=4000 or "\ufffd" in text: raise ValueError()
            total+=len(text)
            if type(loc)!=dict: raise ValueError()
            keys=set(loc)
            if mime=="text/plain":
                if keys!={"line"}: raise ValueError()
            elif mime=="application/vnd.openxmlformats-officedocument.wordprocessingml.document":
                if keys not in ({"paragraph"},{"table","row","cell","paragraph"}): raise ValueError()
            else: raise ValueError()
            if any(type(v)!=int or not 1<=v<=999999 for v in loc.values()): raise ValueError()
            key=tuple(sorted(loc.items()))
            if key in seen: raise ValueError()
            seen.add(key)
        if total>200000: raise ValueError()
        used=set()
        for a in c:
            if type(a)!=dict or set(a)!={"kind","evidence_ordinal","proposal"} or a["kind"] not in KINDS or type(a["evidence_ordinal"])!=int or not 1<=a["evidence_ordinal"]<=len(e) or a["evidence_ordinal"] in used: raise ValueError()
            used.add(a["evidence_ordinal"])
            q=a["proposal"]
            if type(q)!=dict or set(q)!={"description","flags"} or type(q["description"])!=str or not 1<=len(q["description"].strip())<=2000 or q["flags"]!=[]: raise ValueError()
            if q["description"]!=e[a["evidence_ordinal"]-1]["excerpt"] or "table" in e[a["evidence_ordinal"]-1]["location"]: raise ValueError()
        return x
    except (ValueError,TypeError,KeyError,AttributeError,RecursionError,UnicodeError):
        raise Failure("worker_error") from None
