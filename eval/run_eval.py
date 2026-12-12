import json, sys, time, urllib.request
port, label = sys.argv[1], sys.argv[2]
P = json.load(open(sys.argv[3]))
def chat(msgs, n=220):
    body = json.dumps({"messages": msgs, "max_tokens": n, "temperature": 0.4, "top_p": 0.9}).encode()
    req = urllib.request.Request(f"http://127.0.0.1:{port}/v1/chat/completions", body, {"Content-Type": "application/json"})
    t = time.time()
    r = json.load(urllib.request.urlopen(req, timeout=900))
    tm = r.get("timings", {})
    return r["choices"][0]["message"]["content"], time.time()-t, tm
out = [f"## {label}\n"]
def rec(title, msgs, n=220):
    txt, dt, tm = chat(msgs, n)
    out.append(f"### {title}\n{txt.strip()}\n\n_(süre {dt:.1f} sn, istem {tm.get('prompt_n')} token @ {tm.get('prompt_per_second',0):.1f}/sn, üretim {tm.get('predicted_n')} token @ {tm.get('predicted_per_second',0):.1f}/sn)_\n")
    print(out[-1], flush=True)
sysb = P["system_bot"] + P["context"]
for q in P["questions"]:
    rec("Soru: " + q, [{"role":"system","content":sysb},{"role":"user","content":q}], 160)
rec("Bülten", [{"role":"system","content":P["system_bulletin"]},{"role":"user","content":P["bulletin"]}], 300)
for m in P["es_messages"]:
    rec("ES: " + m, [{"role":"system","content":P["system_es"]},{"role":"user","content":m}], 200)
open(f"result-{label}.md","w").write("\n".join(out))
