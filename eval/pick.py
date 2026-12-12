import json, sys, urllib.request
repo = sys.argv[1]
info = json.load(urllib.request.urlopen(f"https://huggingface.co/api/models/{repo}"))
names = [s["rfilename"] for s in info.get("siblings", [])]
for want in ["Q4_0.gguf", "Q4_K_M.gguf"]:
    for n in names:
        if n.endswith(want) and "/" not in n:
            print(n); sys.exit(0)
print("NONE"); sys.exit(1)
