"""QA image entrypoint; no network adapters."""
import sys
sys.path.insert(0,"/app")
from probe import verify,emit
from pdf_reader import extract,result,MAX_FILE
import json
def main():
    verify()
    data=sys.stdin.buffer.read(MAX_FILE+1)
    output=extract(data)
    if len(json.dumps(output,ensure_ascii=True).encode("ascii"))>2*1024*1024:
        output=result("unsupported","limit")
    emit(output)
if __name__=="__main__":
    main()
