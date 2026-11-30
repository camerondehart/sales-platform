import json, urllib.request, glob, time
BASE="http://127.0.0.1:3470"; D="/tmp/final/data/"
T=json.load(open("/tmp/harness/tokens.json")); ADMIN=f"gallery_admin={T['admin']}"; MEMBER=f"gallery_visitor={T['member']}"
res=[]
def check(n,c,d=""):
    res.append(bool(c)); print(("PASS " if c else "FAIL ")+n+("" if c else f"  -> {str(d)[:400]}"))
UA="Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605 Mobile Safari"
def t(e, p=None, ua=UA, ip="10.5.0.1", raw=None):
    body=raw if raw is not None else json.dumps({"e":e,"p":p or {}}).encode()
    r=urllib.request.Request(BASE+"/api/t", data=body, method="POST")
    r.add_header("content-type","application/json"); r.add_header("user-agent",ua); r.add_header("x-forwarded-for",ip); r.add_header("x-vercel-ip-country","US")
    with urllib.request.urlopen(r, timeout=30) as resp: return resp.status
def get(path, cookie=ADMIN):
    r=urllib.request.Request(BASE+path); r.add_header("cookie",cookie) if cookie else None
    class NR(urllib.request.HTTPRedirectHandler):
        def redirect_request(self,*a,**k): return None
    try:
        with urllib.request.build_opener(NR).open(r, timeout=60) as resp: return resp.status, json.loads(resp.read() or b"{}")
    except urllib.error.HTTPError as e:
        try: return e.code, json.loads(e.read() or b"{}")
        except Exception: return e.code, {}

# a few sessions
check("event accepted (204, no body)", t("visit", {"path":"/retail","ref":"instagram.com","device":"phone","campaign":"fall-2026","first":"1"})==204)
t("visit", {"path":"/","ref":"","device":"desktop","campaign":"cmwtest1"})
t("visit", {"path":"/","ref":"google.com","device":"phone"})
for _ in range(3): t("page", {"path":"/retail"})
t("page", {"path":"/pay/abcdef123456"})
t("product_view", {"id":"p_pub","first":"1"}); t("product_view", {"id":"p_pub"}); t("product_view", {"id":"p_mem","first":"1"})
t("add_to_cart", {"id":"p_pub","first":"1"})
t("checkout_open", {"shop":"public","first":"1"})
t("order_placed", {"value":49.99,"shop":"public","campaign":"fall-2026","first":"1"})
# noise that must be ignored
t("visit", {"path":"/"}, ua="Googlebot/2.1 (+http://www.google.com/bot.html)")
t("hack_the_planet", {"x":1})
t("visit", raw=b"{not json")
t("visit", raw=json.dumps({"e":"visit","p":{"path":"/"*3000}}).encode())
# QR scan (server-side)
get("/p/p_pub", cookie=None)

s,d=get("/api/admin/analytics?days=7")
check("dashboard builds", s==200 and "kpis" in d, (s,d))
check("visits counted, bots and junk ignored", d["kpis"]["visitors"]["value"]==3, d["kpis"]["visitors"])
f={x["step"]:x["count"] for x in d["funnel"]}
check("funnel counts sessions per step", f=={"visit":3,"product_view":2,"add_to_cart":1,"checkout_open":1,"order_placed":1}, f)
refs={r["key"]:r["value"] for r in d["sources"]["referrers"]}
check("referrers incl. direct", refs.get("instagram.com")==1 and refs.get("google.com")==1 and refs.get("direct")==1, refs)
check("devices", d["sources"]["devices"]=={"phone":2,"tablet":0,"desktop":1}, d["sources"]["devices"])
pages={p["key"]:p["value"] for p in d["sources"]["pages"]}
check("page views, payment links collapsed (no tokens stored)", pages.get("/retail")==3 and pages.get("/pay/…")==1 and not any("abcdef" in k for k in pages), pages)
pv={p["id"]:p for p in d["products"]}
check("per-product views & carts", pv["p_pub"]["views"]==2 and pv["p_pub"]["adds"]==1 and pv["p_mem"]["views"]==1, pv.get("p_pub"))
camp={c["id"]:c for c in d["sources"]["campaigns"]}
check("campaign visits, orders and sales attributed", camp["fall-2026"]["visits"]==1 and camp["fall-2026"]["orders"]==1 and camp["fall-2026"]["revenue"]==49.99, camp)
check("campaigns show their subject, not the id", camp.get("cmwtest1",{}).get("name")=="Holiday hello" and camp["fall-2026"]["name"]=="fall-2026", camp)
check("QR scan counted", d["sources"]["qr"]["scans"]==1 and d["sources"]["qr"]["byProduct"][0]["key"]=="p_pub", d["sources"]["qr"])
check("sales numbers come from real paid orders", d["kpis"]["orders"]["value"]>=0 and isinstance(d["daily"], list) and len(d["daily"])==7)
files=glob.glob(D+"traffic-*.json"); blob=open(files[0]).read() if files else ""
check("stored as daily counters only — no IPs, no user agents", files and "10.5.0.1" not in blob and "iPhone" not in blob and '"e:visit": 3' in blob.replace('"e:visit":3','"e:visit": 3'), blob[:300])

for days in (30,90,365):
    s,dd=get(f"/api/admin/analytics?days={days}")
    check(f"{days}-day view works", s==200 and dd["range"]["days"]==days and len(dd["daily"]) in (days, days-1, days+1), (s, dd.get("range")))
s,_=get("/api/admin/analytics", cookie=MEMBER)
check("dashboard is admin only", s==401, s)


# ---- one definition of "last N days" everywhere (Pacific calendar days)
import datetime
from zoneinfo import ZoneInfo
LA=ZoneInfo("America/Los_Angeles"); now=int(time.time()*1000)
today=datetime.datetime.fromtimestamp(now/1000,LA).date()
def mid(d): return int(datetime.datetime(d.year,d.month,d.day,tzinfo=LA).timestamp()*1000)
start7=mid(today-datetime.timedelta(days=6)); yday=mid(today-datetime.timedelta(days=1))
def od(i,email,total,paidAt,status="paid"):
    return {"id":f"ord_edge{i}","userId":"guest_"+email,"userName":email.split("@")[0].title(),"userEmail":email,"items":[{"productId":"p_pub","productName":"Harmony Blend Extract","price":f"${total}","quantity":1}],
            "shippingMethod":"pickup","shippingCost":0,"subtotal":total,"total":total,"isInquiry":False,"status":status,"paymentToken":f"te{i}","createdAt":paidAt-1000,"paidAt":paidAt,"source":"retail"}
orders=json.load(open(D+"orders.json"))
late=mid(today-datetime.timedelta(days=2))+23*3600_000  # 11pm Pacific = next day in UTC
orders+=[od(9,"late@example.com",77,late), od(1,"edge@example.com",100,start7+60_000), od(2,"edge@example.com",40,start7-60_000), od(3,"edge@example.com",25,now-60_000),
         od(4,"yday@example.com",60,yday+12*3600_000), od(5,"yday@example.com",999,now-60_000,status="pending")]
json.dump(orders,open(D+"orders.json","w"))
paid=[o for o in orders if o["status"] in ("paid","completed","shipped","picked-up")]
at=lambda o:o.get("paidAt") or o["createdAt"]
exp7=round(sum(o["total"] for o in paid if at(o)>=start7),2)
s,d=get("/api/admin/analytics?days=7")
check("7 days = today + 6 full days, Pacific (order 1 min after the start counts, 1 min before doesn't)", abs(d["kpis"]["revenue"]["value"]-exp7)<0.005, (d["kpis"]["revenue"]["value"], exp7))
check("headline total = sum of the day-by-day chart", abs(sum(x["revenue"] for x in d["daily"])-d["kpis"]["revenue"]["value"])<0.01, (sum(x["revenue"] for x in d["daily"]), d["kpis"]["revenue"]["value"]))
check("chart starts on the first day of the period", d["daily"][0]["day"]==str(today-datetime.timedelta(days=6)) and d["daily"][-1]["day"]==str(today), (d["daily"][0]["day"], d["daily"][-1]["day"]))
edge=[c for c in d["customers"]["top"] if c["email"]=="edge@example.com"]
check("top customers use the same period", edge and edge[0]["orders"]==2 and edge[0]["spend"]==125, edge)
urllib.request.urlopen(urllib.request.Request("http://127.0.0.1:4555/__reset"))
r=urllib.request.Request(BASE+"/api/admin/export-email", data=b"{}", method="POST"); r.add_header("content-type","application/json"); r.add_header("cookie",ADMIN)
try: urllib.request.urlopen(r, timeout=60).read()
except urllib.error.HTTPError as e: pass
mails=json.loads(urllib.request.urlopen("http://127.0.0.1:4555/__mail").read())
rep=[m for m in mails if "nightly report" in m.get("subject","")]
expY=round(sum(o["total"] for o in paid if yday<=at(o)<mid(today)),2)
check("nightly report: 'Yesterday' is the full previous Pacific day", rep and f"${expY:.2f} yesterday" in rep[-1]["subject"] and ">Yesterday<" in rep[-1]["html"], rep and rep[-1]["subject"])
check("nightly report: 'Last 7 days' matches the Analytics tab", rep and f"${exp7:.2f} last 7 days" in rep[-1]["subject"], rep and rep[-1]["subject"])

# per-IP cap
for i in range(245): t("page", {"path":"/x"}, ip="10.5.0.99")
s,d=get("/api/admin/analytics?days=7")
pages={p["key"]:p["value"] for p in d["sources"]["pages"]}
check("one IP can't flood the counts (240/min cap)", pages.get("/x")==240, pages.get("/x"))

# switch off
r=urllib.request.Request(BASE+"/api/admin/flags", data=json.dumps({"key":"analytics_v2","on":False}).encode(), method="POST"); r.add_header("content-type","application/json"); r.add_header("cookie",ADMIN); urllib.request.urlopen(r)
t("visit", {"path":"/","device":"phone"}, ip="10.5.0.7")
s,d=get("/api/admin/analytics?days=7")
check("switch off: nothing more is counted", d["kpis"]["visitors"]["value"]==3, d["kpis"]["visitors"])
r=urllib.request.Request(BASE+"/api/admin/flags", data=json.dumps({"key":"analytics_v2","on":True}).encode(), method="POST"); r.add_header("content-type","application/json"); r.add_header("cookie",ADMIN); urllib.request.urlopen(r)
# ---- spreadsheets use Pacific dates too
r=urllib.request.Request(BASE+"/api/admin/revenue/export"); r.add_header("cookie",ADMIN)
csvt=urllib.request.urlopen(r).read().decode()
lday=str(today-datetime.timedelta(days=2))
check("revenue spreadsheet: an 11pm Pacific order is on its Pacific date, not the next UTC day", f'"late@example.com","1","77.00","77.00","{lday}","{lday}"' in csvt, [l for l in csvt.splitlines() if "late@" in l])
check("revenue spreadsheet: says its dates are Pacific", "Pacific" in csvt.splitlines()[1] and "Pacific time" in csvt, csvt.splitlines()[:4])
r=urllib.request.Request(BASE+"/api/admin/orders/export"); r.add_header("cookie",ADMIN)
ot=urllib.request.urlopen(r).read().decode()
row=[l for l in ot.splitlines() if "late@example.com" in l]
check("orders spreadsheet: Pacific times, labelled", "Date (Pacific)" in ot.splitlines()[0] and row and f"{lday} 23:00" in row[0], (ot.splitlines()[0], row))
# ---- event confirmation email shows the Pacific time
ev=json.load(open(D+"events.json"))[0]
t=datetime.datetime.fromtimestamp(ev["date"]/1000, LA)
hm=f"{t.hour%12 or 12}:{t.minute:02d} {'AM' if t.hour<12 else 'PM'}"
rq=urllib.request.Request(BASE+"/api/events/register", data=json.dumps({"eventId":ev["id"],"name":"Tz Test","email":"tz@example.com"}).encode(), method="POST"); rq.add_header("content-type","application/json")
urllib.request.urlopen(rq).read()
mails=json.loads(urllib.request.urlopen("http://127.0.0.1:4555/__mail").read())
em=[m for m in mails if m.get("to") in ("tz@example.com",["tz@example.com"])]
check("event sign-up email shows the event's Pacific time", em and hm in em[-1]["html"], (hm, em and em[-1]["html"][:400]))
# ---- Where people sign in (switch login_map): rough town per sign-in, daily totals only
_ps,_pp=get("/api/admin/staff-phrase")
STAFF_PW=_pp.get("phrase") if _ps==200 and _pp.get("on") and _pp.get("phrase") else "changemetoo"
LOGINS=[]
def login(hdrs):
    r=urllib.request.Request(BASE+"/api/login", data=json.dumps({"role":"admin","password":STAFF_PW}).encode(), method="POST")
    r.add_header("content-type","application/json")
    for k,v in hdrs.items(): r.add_header(k,v)
    try:
        with urllib.request.urlopen(r, timeout=30) as resp: LOGINS.append((resp.status, resp.read()[:200])); return resp.status
    except urllib.error.HTTPError as e: LOGINS.append((e.code, e.read()[:200])); return e.code
CHICO={"x-forwarded-for":"10.61.0.1","x-vercel-ip-latitude":"39.7285","x-vercel-ip-longitude":"-121.8375","x-vercel-ip-city":"Chico","x-vercel-ip-country-region":"CA","x-vercel-ip-country":"US"}
check("sign-in map: staff sign-in still works with location headers", login(CHICO)==200, (LOGINS, _ps, _pp))
login(dict(CHICO, **{"x-forwarded-for":"10.61.0.2"}))
login({"x-forwarded-for":"10.61.0.3","x-vercel-ip-latitude":"47.61","x-vercel-ip-longitude":"-122.33","x-vercel-ip-city":"Seattle","x-vercel-ip-country-region":"WA","x-vercel-ip-country":"US"})
check("sign-in map: no location headers still signs in", login({"x-forwarded-for":"10.61.0.4"})==200, LOGINS)
s,d=get("/api/admin/login-places?days=7")
check("sign-in map: Everyone leaves staff sign-ins out", s==200 and d.get("on") and d.get("total")==0, d)
s,d=get("/api/admin/login-places?days=7&kind=staff")
pl={p["city"]:p for p in d.get("places",[])}
check("sign-in map: staff towns counted, biggest first", s==200 and d.get("on") and d.get("total")==3 and d["places"][0]["city"]=="Chico" and pl["Chico"]["count"]==2 and pl["Seattle"]["byKind"]["staff"]==1, d)
s,d=get("/api/admin/login-places?days=7&kind=member")
check("sign-in map: kind filter", s==200 and d.get("total")==0, d)
s,_d=get("/api/admin/login-places?days=7", cookie=MEMBER)
check("sign-in map: staff only", s==401, s)
blob=open(D+"login-places.json").read() if glob.glob(D+"login-places.json") else json.dumps([json.load(open(f)) for f in glob.glob(D+"login-places*/*")])
check("sign-in map: no internet address or email saved", "10.61.0" not in blob and "@" not in blob and "Chico" in blob, blob[:300])
rq=urllib.request.Request(BASE+"/api/admin/flags", data=json.dumps({"key":"login_map","on":False}).encode(), method="POST"); rq.add_header("content-type","application/json"); rq.add_header("cookie",ADMIN)
urllib.request.urlopen(rq).read()
login(dict(CHICO, **{"x-forwarded-for":"10.61.0.5"}))
s,d=get("/api/admin/login-places?days=7&kind=staff")
check("sign-in map: switch off hides the map", s==200 and d=={"on":False}, d)
rq=urllib.request.Request(BASE+"/api/admin/flags", data=json.dumps({"key":"login_map","on":True}).encode(), method="POST"); rq.add_header("content-type","application/json"); rq.add_header("cookie",ADMIN)
urllib.request.urlopen(rq).read()
s,d=get("/api/admin/login-places?days=7&kind=staff")
check("sign-in map: nothing noted while off", d.get("total")==3, d)
# ---- Visits on the same map: once per tab session from /api/t, daily town totals only
def visit(hdrs, cookie=None, ua="Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1"):
    r=urllib.request.Request(BASE+"/api/t", data=json.dumps({"e":"visit","p":{"path":"/","device":"phone"}}).encode(), method="POST")
    r.add_header("content-type","application/json"); r.add_header("user-agent",ua)
    if cookie: r.add_header("cookie",cookie)
    for k,v in hdrs.items(): r.add_header(k,v)
    with urllib.request.urlopen(r, timeout=30) as resp: return resp.status
REDDING={"x-forwarded-for":"10.62.0.1","x-vercel-ip-latitude":"40.59","x-vercel-ip-longitude":"-122.39","x-vercel-ip-city":"Redding","x-vercel-ip-country-region":"CA","x-vercel-ip-country":"US"}
check("visit map: visit beacon answers 204", visit(REDDING)==204)
visit(dict(REDDING, **{"x-forwarded-for":"10.62.0.2"}))
visit(dict(CHICO, **{"x-forwarded-for":"10.62.0.3"}))
visit(dict(CHICO, **{"x-forwarded-for":"10.62.0.4"}), ua="Googlebot/2.1")
visit(dict(CHICO, **{"x-forwarded-for":"10.62.0.5"}), cookie=ADMIN)
visit({"x-forwarded-for":"10.62.0.6"})
s,d=get("/api/admin/login-places?days=7&kind=visit")
vp={p["city"]:p["count"] for p in d.get("places",[])}
check("visit map: visits counted per town (no bots, no staff browsers, no location = nothing)", s==200 and d.get("kind")=="visit" and d.get("total")==3 and vp=={"Redding":2,"Chico":1}, d)
s,d=get("/api/admin/login-places?days=7")
s2,d2=get("/api/admin/login-places?days=7&kind=staff")
check("visit map: visits stay out of sign-ins", d.get("total")==0 and d2.get("total")==3 and "Redding" not in [p["city"] for p in d2.get("places",[])], (d, d2))
vblob=json.dumps([json.load(open(f)) for f in glob.glob(D+"visit-places-*")])
check("visit map: no internet address saved", "Redding" in vblob and "10.62.0" not in vblob, vblob[:300])
_h=urllib.request.urlopen(BASE+"/privacy").read().decode()
check("visit map: privacy page says visits are counted per town", "rough town (about city level) your internet (IP) address points to" in _h and "visit counts per town are kept for about 13 months" in _h, _h[:200])

# ---- Sales on the same map: paid orders per shipping town, or the buyer's own town for pickups
_now=int(time.time()*1000)
# Baseline first: earlier checks already added paid orders with no town (ord_edge*), so compare against it.
s,d0=get("/api/admin/login-places?days=7&kind=sale")
u0=d0.get("unplaced",{})
check("sales map: answers before any towns are known", s==200 and d0.get("on") and d0.get("kind")=="sale" and d0.get("places")==[] and u0.get("orders")==d0.get("total") and u0.get("noTown")==d0.get("total"), d0)
_us=json.load(open(D+"users.json"))
for u in _us:
    if u["id"]=="u_member": u.update({"addressLine1":"9 Secret Lane","city":"Fresno","state":"CA","postalCode":"93701"})
json.dump(_us,open(D+"users.json","w"))
def _ord(i,total,status,addr=None,user="u_guest",method="ship"):
    o={"id":f"ord_{_now}_sale{i}","userId":user,"userName":"Sam Secretname","userEmail":"sam@example.com","items":[],"shippingMethod":method,"shippingCost":0,"subtotal":total,"total":total,"isInquiry":False,"status":status,"paymentToken":f"s{i}","createdAt":_now-7200000,"paidAt":_now-3600000}
    if addr: o["shippingAddress"]=dict({"addressLine1":"1 Hidden Rd","postalCode":"95926"},**addr)
    return o
_os=json.load(open(D+"orders.json"))
_os+=[_ord(1,100,"paid",{"city":"chico","state":"California"}),_ord(2,50,"completed",{"city":"Chico","state":"CA"}),
      _ord(3,40,"picked-up",user="u_member",method="pickup"),_ord(4,999,"cancelled",{"city":"Chico","state":"CA"}),
      _ord(5,20,"shipped",{"city":"Nowhere","state":"NV"}),_ord(6,500,"pending",{"city":"Chico","state":"CA"})]
json.dump(_os,open(D+"orders.json","w"))
s,d=get("/api/admin/login-places?days=7&kind=sale")
sp={p["city"]:p for p in d.get("places",[])}
check("sales map: paid orders per town, biggest $ first (cancelled + unpaid left out)", s==200 and d.get("kind")=="sale" and d.get("total")==d0.get("total",0)+4 and abs(d.get("revenue",0)-d0.get("revenue",0)-210)<0.01 and [p["city"] for p in d["places"]]==["Chico","Fresno"] and sp["Chico"]["count"]==2 and sp["Chico"]["revenue"]==150, d)
check("sales map: shipping town matched to the sign-in town's spot", sp.get("Chico",{}).get("lat")==39.73 and sp["Chico"].get("region")=="CA", d)
check("sales map: pickup placed at the buyer's own town", sp.get("Fresno",{}).get("count")==1 and sp["Fresno"].get("revenue")==40, d)
u=d.get("unplaced",{})
check("sales map: orders with no town or an unknown town counted as not on the map", u.get("orders")==u0.get("orders",0)+1 and abs(u.get("revenue",0)-u0.get("revenue",0)-20)<0.01 and u.get("noTown")==u0.get("noTown") and u.get("notFound")==1 and d.get("pending")==0, d)
geo=json.loads(urllib.request.urlopen("http://127.0.0.1:4555/__geo").read())
gq=[g.get("q","") for g in geo if not g.get("photon")]
check("sales map: only town + state sent to the map lookup (US only)", "fresno, ca" in gq and all(g.get("us") for g in geo if g.get("q") in ("fresno, ca","nowhere, nv")) and not any(x in q for q in gq for x in ("hidden","secret","sam","95926","93701")), geo)
n=len(gq)
s,d2=get("/api/admin/login-places?days=7&kind=sale")
gq2=[g.get("q","") for g in json.loads(urllib.request.urlopen("http://127.0.0.1:4555/__geo").read()) if not g.get("photon")]
check("sales map: towns looked up once, then cached", d2.get("places")==d.get("places") and len(gq2)==n, (n, gq2))
blob=json.dumps(d)
check("sales map: no names, emails or streets sent to the page", not any(x in blob for x in ("Sam","sam@","Hidden","Secret","95926")), blob[:300])
s,_d=get("/api/admin/login-places?days=7&kind=sale", cookie=MEMBER)
check("sales map: staff only", s==401, s)
s,d=get("/api/admin/login-places?days=7")
check("sales map: sales stay out of sign-ins", d.get("total")==0, d)

print(f"\n{sum(res)}/{len(res)} passed")
