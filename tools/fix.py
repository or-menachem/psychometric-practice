import sys, json, pymupdf
sys.argv=['x']; import extract
D="/mnt/project-files/מבחני פסיכומטרי/"
d=pymupdf.open(D+"psychometric_autumn_2023_acc.pdf")
for p in d: extract.strip_watermark(p)
p=d[14]
extract.render(p,pymupdf.Rect(66,54,530,390),"out/autumn_2023_verbal2_g10-12_0.webp")
extract.render(p,pymupdf.Rect(66,389,530,487),"out/autumn_2023_verbal2_q10.webp")
m=json.load(open("out/autumn_2023.json"))
if not any(g["range"]==[10,12] and g["chapter"]=="verbal2" for g in m["groups"]): m["groups"].append({"exam":"autumn_2023","chapter":"verbal2","kind":"instructions","range":[10,12],"images":["autumn_2023_verbal2_g10-12_0.webp"]})
json.dump(m,open("out/autumn_2023.json","w"),ensure_ascii=False,indent=1)
