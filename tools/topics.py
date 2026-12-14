import json,glob,re,collections
RULES=[
 ("probability","הסתברות|באקראי|אקראית|סיכוי"),
 ("combinatorics","אפשרויות|סידורים|בכמה דרכים|כמה דרכים|לסדר|צירופים|זוגות שונים"),
 ("percent","%|אחוז"),
 ("speed_work","מהירות|קמ\"ש|קמ״ש|הספק|קצב|דקות|שעות|נסע|רכב|רכבת|צינור|ממלא"),
 ("average","ממוצע"),
 ("geometry","משולש|מעגל|עיגול|זווית|צלע|שטח|היקף|ריבוע|מלבן|קובייה|תיבה|גליל|טרפז|מקבילית|מצולע|רדיוס|קוטר|אלכסון|סרטוט|ניצב|מקביל|נפח|מעוין|°"),
 ("coordinates","מערכת צירים|ציר ה|נקודה \\(|שיפוע|הישר"),
 ("number_theory","ספרה|ספרות|זוגי|ראשוני|מתחלק|שארית|מחלק|כפולה|שלם|שלמים|עשרות|אחדות"),
 ("operations","הפעולה|מוגדרת|\\$|#|פעולה"),
 ("powers_roots","חזקה|שורש|\\^|²|√"),
 ("inequalities","אי-שוויון|אי שוויון|גדול מ|קטן מ|<|>"),
 ("ratio","יחס|פי "),
 ("word_problems","גיל|מחיר|שקלים|₪|קנה|עלה|תלמידים|ילדים|כיתה"),
]
LABEL={"probability":"הסתברות","combinatorics":"קומבינטוריקה","percent":"אחוזים","speed_work":"תנועה והספק","average":"ממוצעים",
"geometry":"גאומטריה","coordinates":"מערכת צירים","number_theory":"תורת המספרים","operations":"פעולות מוגדרות","powers_roots":"חזקות ושורשים",
"inequalities":"אי-שוויונים","ratio":"יחסים","word_problems":"בעיות מילוליות","algebra":"אלגברה"}
c=collections.Counter(); samples=collections.defaultdict(list)
for f in sorted(glob.glob('out/*.json')):
    if 'score' in f: continue
    m=json.load(open(f))
    for q in m['questions']:
        if not q['chapter'].startswith('quant'): q['topic']=None; continue
        if q['type'] in ('graph','table'): q['topic']=None; continue
        t=q.get('text','')
        top='algebra'
        for name,pat in RULES:
            if re.search(pat,t): top=name; break
        q['topic']=top; c[top]+=1; samples[top].append(t[:110])
    json.dump(m,open(f,'w'),ensure_ascii=False,indent=1)
print(c)
for k in ['algebra','inequalities','word_problems','ratio']:
    for s in samples[k][:6]: print(k,'|',s)
json.dump(LABEL,open('out/topic_labels.json','w'),ensure_ascii=False)
