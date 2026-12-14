import pymupdf, re, json, glob
D="/mnt/project-files/מבחני פסיכומטרי/"
def parse_raw(d):
    for p in d:
        t=p.get_text()
        i=t.find("טבלת מעבר מציוני גלם")
        if i<0: continue
        j=t.find("חישוב אומדני",i)
        seg=t[i:j if j>0 else None]
        toks=[int(x) for x in re.findall(r"(?<![\d.])(\d{1,3})(?![\d.])",seg)]
        table={}; k=0
        while k+1<len(toks):
            r=toks[k]
            if r>60: k+=1; continue
            V=toks[k+1]
            if V<50: k+=1; continue
            Q=None
            if k+2<len(toks) and toks[k+2]>=50:
                Q=toks[k+2]; k+=3
            else: k+=2
            table[r]={"V":V,"Q":Q}
        return table
def parse_gen(d):
    for p in d:
        t=p.get_text()
        if "אומדן ציון כללי" not in t: continue
        rows=[]
        ws=p.get_text("words")
        # each row: a weighted range (has .5) and a general range, on same y
        lines={}
        for w in ws:
            if re.fullmatch(r"[\d.]+-[\d.]+|\d+",w[4]) and 230<w[1]<520:
                lines.setdefault(round((w[1]+w[3])/2/4),[]).append(w)
        for y,r in sorted(lines.items()):
            r=sorted(r,key=lambda w:w[0])
            # pairs left-to-right: (general, weighted) for left table then right table
            for a,b in zip(r[0::2],r[1::2]):
                def rng(s):
                    if "-" in s:
                        x,y_=s.split("-"); x,y_=float(x),float(y_); return [min(x,y_),max(x,y_)]
                    return [float(s),float(s)]
                rows.append({"general":rng(a[4]),"weighted":rng(b[4])})
        rows.sort(key=lambda r:r["weighted"][0])
        return rows
out={}
for f in sorted(glob.glob(D+"*.pdf")):
    e=f.split("psychometric_")[1].replace("_acc","").replace(".pdf","")
    d=pymupdf.open(f)
    r=parse_raw(d); g=parse_gen(d)
    v=[r[k]["V"] for k in sorted(r)]; q=[r[k]["Q"] for k in sorted(r) if r[k]["Q"] is not None]
    ok = sorted(r)==list(range(len(r))) and v==sorted(v) and q==sorted(q)
    gok = len(g)>0 and g[0]["weighted"][0]==50 and g[-1]["weighted"][1]==150
    print(e,len(r),len(q),ok,len(g),gok, g[:2] if not gok else "")
    out[e]={"raw":r,"general":g}
json.dump(out,open("out/score_tables.json","w"))
