"""Independent host-side PDF result boundary; no PDF parsing here."""
import json
from broker import Failure,MAX_OUTPUT
from xlsx_contract import unique
KINDS={"requested_service","scope","technical_requirement","exclusion","risk","missing_information","deliverable"}
def checked(raw):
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
        total=0;last=(0,0)
        for b in e:
            if type(b)!=dict or set(b)!={"location","excerpt"}: raise ValueError()
            loc=b["location"]; text=b["excerpt"]
            if type(text)!=str or not 1<=len(text)<=4000 or "\ufffd" in text: raise ValueError()
            total+=len(text)
            if type(loc)!=dict or set(loc)!={"page","block"} or type(loc["page"])!=int or not 1<=loc["page"]<=100 or type(loc["block"])!=int or not 1<=loc["block"]<=999999: raise ValueError()
            current=(loc["page"],loc["block"])
            if current<=last: raise ValueError()
            last=current
        if total>200000: raise ValueError()
        used=set()
        for a in c:
            if type(a)!=dict or set(a)!={"kind","evidence_ordinal","proposal"} or a["kind"] not in KINDS or type(a["evidence_ordinal"])!=int or not 1<=a["evidence_ordinal"]<=len(e) or a["evidence_ordinal"] in used: raise ValueError()
            used.add(a["evidence_ordinal"])
            q=a["proposal"]
            if type(q)!=dict or set(q)!={"description","flags"} or type(q["description"])!=str or not 1<=len(q["description"].strip())<=2000 or q["flags"]!=[]: raise ValueError()
            if q["description"]!=e[a["evidence_ordinal"]-1]["excerpt"]: raise ValueError()
        return x
    except (ValueError,TypeError,KeyError,AttributeError,RecursionError,UnicodeError):
        raise Failure("worker_error") from None
