import json, urllib.request, time, os
BASE="http://127.0.0.1:3470"; GW="http://127.0.0.1:4555"; D="/tmp/final/data/"
T=json.load(open("/tmp/harness/tokens.json")); ADMIN=f"gallery_admin={T['admin']}"; MEMBER=f"gallery_visitor={T['member']}"
res=[]
def check(n,c,d=""):
    res.append(bool(c)); print(("PASS " if c else "FAIL ")+n+("" if c else f"  -> {str(d)[:500]}"))
def req(path, body=None, cookie=ADMIN, method=None):
    data=json.dumps(body).encode() if body is not None else None
    r=urllib.request.Request(BASE+path, data=data, method=method or ("POST" if data is not None else "GET"))
    r.add_header("content-type","application/json")
    # Each request from its own address, so the per-visitor checkout limit (12 / 10 min) doesn't kick in.
    global _n; _n=globals().get("_n",0)+1; r.add_header("x-forwarded-for", f"10.77.{_n//250}.{_n%250+1}")
    if cookie: r.add_header("cookie", cookie)
    try:
        with urllib.request.urlopen(r, timeout=60) as resp: return resp.status, json.loads(resp.read() or b"{}")
    except urllib.error.HTTPError as e:
        try: return e.code, json.loads(e.read() or b"{}")
        except Exception: return e.code, {}
def mail():
    with urllib.request.urlopen(GW+"/__mail") as r: return json.loads(r.read())
def order(oid): return [o for o in json.load(open(D+"orders.json")) if o["id"]==oid][0]

prods=json.load(open(D+"products.json"))
prods+=[
 {"id":"c_sac","name":"Sacred Immunity Capsules","description":"x","price":"$30","image":"x","category":"Capsules","visibility":"both","createdAt":2},
 {"id":"c_rev","name":"Revive Capsules","description":"x","price":"$25","image":"x","category":"Capsules","visibility":"both","createdAt":2},
 {"id":"c_thr","name":"Thrive Capsules","description":"x","price":"$25","salePrice":"$20","image":"x","category":"Capsules","visibility":"both","createdAt":2},
 {"id":"c_har","name":"Harmony Capsules","description":"x","price":"$20","promo":{"type":"bogo","percent":50},"image":"x","category":"Capsules","visibility":"both","createdAt":2},
]
json.dump(prods, open(D+"products.json","w"))
FOUR=["c_sac","c_rev","c_thr","c_har"]
def buy(qty, code=None, points=None, extra=None):
    items=[{"productId":p,"quantity":q} for p,q in zip(FOUR,qty) if q>0]+(extra or [])
    b={"items":items,"shippingMethod":"pickup","paymentMethod":"invoice"}
    if code: b["discountCode"]=code
    if points: b["redeemPoints"]=points
    s,r=req("/api/checkout", b, cookie=MEMBER)
    return s, r, (order(r["orderId"]) if s==200 else None)

# --- admin: create (flag off)
s,r=req("/api/admin/bundles", {"name":"Immunity Foundations","type":"percent","value":20,"items":[{"productId":p,"qty":1} for p in FOUR]})
B4=r.get("bundle",{}).get("id")
check("admin: create the 4-capsule 20% bundle", s==200 and B4, (s,r))
for bad,why in [({"name":"x","type":"percent","value":20,"items":[{"productId":"c_sac","qty":1}]},"one item"),
                ({"name":"x","type":"percent","value":95,"items":[{"productId":"c_sac","qty":1},{"productId":"c_rev","qty":1}]},"95%"),
                ({"name":"x","type":"percent","value":20,"items":[{"productId":"nope","qty":1},{"productId":"c_rev","qty":1}]},"unknown product"),
                ({"name":"x","type":"price","value":0,"items":[{"productId":"c_sac","qty":1},{"productId":"c_rev","qty":1}]},"$0 set price"),
                ({"name":"x","type":"percent","value":10,"startsAt":2000,"endsAt":1000,"items":[{"productId":"c_sac","qty":1},{"productId":"c_rev","qty":1}]},"end before start")]:
    s,r=req("/api/admin/bundles", bad)
    check(f"admin: refuses a bad bundle ({why})", s==400, (s,r))
s,r=req("/api/admin/bundles", {"name":"x","type":"percent","value":20,"items":[]}, cookie=MEMBER)
check("admin: members can't create bundles", s==401)
s,r,o=buy([1,1,1,1])
check("switch off: bundle doesn't price the cart", s==200 and o["total"]==95 and "bundles" not in o, (s,r,o))
s,r=req("/api/bundles", cookie=MEMBER)
check("switch off: storefront gets no bundles", r=={"bundles":[]}, r)

# --- switch on
req("/api/admin/flags", {"key":"bundles_specific_products","on":True})
s,r=req("/api/bundles", cookie=MEMBER); s2,r2=req("/api/bundles", cookie=None)
check("storefront: members and the public shop see the bundle", len(r["bundles"])==1 and len(r2["bundles"])==1, (r,r2))
n=len(mail())
s,r,o=buy([1,1,1,1])
# No stacking: the bundle comes off REGULAR prices ($100 → $80), never on top of Thrive's sale.
check("the example: 4 capsules, 20% off the regular $100 → $80 (not on top of Thrive's sale)", s==200 and o["subtotal"]==95 and o["bundleSavings"]==15 and o["discount"]==15 and o["total"]==80, (s,r,o))
check("order records which bundle applied", o and o["bundles"]==[{"id":B4,"name":"Immunity Foundations","sets":1,"savings":15}], o and o.get("bundles"))
inv=[m for m in mail()[n:] if "Your invoice" in m.get("subject","")]
check("invoice shows the bundle line", inv and "Immunity Foundations bundle: <strong>−$15.00" in inv[0]["html"], inv and inv[0]["html"][inv[0]["html"].find("Subtotal"):][:500])
check("Thrive still shows its $20 sale price (the bundle line says what's saved beyond it)", o and o["items"][2]["price"]=="$20")
s,r,o=buy([1,1,1,0])
check("remove one product → no bundle, normal price", s==200 and o["total"]==75 and "bundles" not in o and not o.get("discount"), o)
s,r,o=buy([2,2,2,2])
check("two full sets → applied twice; BOGO doesn't stack on bundle items", s==200 and o["bundleSavings"]==30 and o["discount"]==30 and o["total"]==160 and o["bundles"][0]["sets"]==2, o)
s,r,o=buy([1,1,1,2])
check("a partial second set gets nothing extra", o["bundleSavings"]==15 and o["discount"]==15 and o["total"]==100, o)
s,r,o=buy([1,1,1,3])
check("leftover items keep their own promo (BOGO on the 2 extra Harmony)", o["discount"]==25 and o["total"]==110, o)

# --- cart-wide rule interplay
req("/api/admin/settings", {"partial":True,"bundleRuleEnabled":True,"bundleRuleMinItems":3,"bundleRulePercent":10})
s,r,o=buy([1,1,1,1])
check("bundle beats the 'buy 3, save 10%' rule for its items (never both)", o["discount"]==15 and o["total"]==80 and not o.get("ruleSavings"), o)
s,r,o=buy([1,1,1,1], extra=[{"productId":"p_pub","quantity":3}])
# p_pub is on sale ($29.99 → $24.99): 10% of its regular price ($3) loses to the $5 sale, so no rule on top.
check("no stacking: the rule doesn't come off sale items (3 × $24.99 keep their better sale)", o["bundleSavings"]==15 and abs(o["discount"]-15)<0.001 and abs(o["total"]-154.97)<0.001, o)
s,r,o=buy([0,0,0,0], extra=[{"productId":"p_pub","quantity":3}])
check("no stacking: sale items alone → sale price, no rule", not o.get("discount") and abs(o["total"]-74.97)<0.001, o)
s,r,o=buy([3,0,0,0])
check("the rule on full-price items: 3 × $30 → 10% off ($81)", abs(o["discount"]-9)<0.001 and abs(o["total"]-81)<0.001, o)
req("/api/admin/settings", {"partial":True,"bundleRuleEnabled":False})

# --- codes and points
s,r=req("/api/admin/discounts", {"code":"FALL10","type":"percentage","value":10})
check("setup: a discount code", s==200, (s,r))
s,r,o=buy([1,1,1,1], code="FALL10")
check("no stacking: a 10% code that loses to the bundle isn't used (order still goes through)", s==200 and not o.get("discountCode") and o["total"]==80 and o.get("bundles"), (s,r,o))
d=[x for x in json.load(open(D+"discounts.json")) if x["code"]=="FALL10"][0]
check("no stacking: a code that wasn't used isn't counted as used", d["uses"]==0, d)
s,r,o=buy([1,1,1,0], code="FALL10")
check("no stacking: the code takes 10% off the full-price items only; Thrive keeps its better sale ($69.50)", s==200 and o["discountCode"]=="FALL10" and o["discountAmount"]==5.5 and o["total"]==69.5, (s,r,o))
s,r=req("/api/admin/discounts", {"code":"BIG30","type":"percentage","value":30})
s,r,o=buy([1,1,1,1], code="BIG30")
check("no stacking: a 30% code beats the 20% bundle → 30% off regular ($70), no bundle", s==200 and o["discountCode"]=="BIG30" and o["total"]==70 and "bundles" not in o, (s,r,o))
s,r,o=buy([40,0,0,0], code="FALL10")
check("a percentage code takes at most $100 off (10% of $1,200 → $100)", s==200 and o["subtotal"]==1200 and o["discount"]==100 and o["total"]==1100, (s,r,o))
# A member's own limit (Edit member → Discount limit); blank = $100.
s,r=req("/api/discounts/validate", {"code":"FALL10","subtotal":1200}, cookie=MEMBER)
check("code preview: default limit flagged with $100", s==200 and r.get("amount")==100 and r.get("capped") is True and r.get("cap")==100, (s,r))
s,r=req("/api/admin/users/profile", {"id":"u_member","percentCap":250}, method="PATCH")
check("own limit: staff can set it", s==200 and r.get("user",{}).get("percentCap")==250, (s,r))
s,r=req("/api/admin/users/profile", {"id":"u_member","percentCap":-5}, method="PATCH")
check("own limit: a negative amount is refused", s==400, (s,r))
s,r=req("/api/admin/users/profile", {"id":"u_member","percentCap":1000}, method="PATCH", cookie=MEMBER)
check("own limit: staff only", s==401, s)
s,r=req("/api/discounts/validate", {"code":"FALL10","subtotal":1200}, cookie=MEMBER)
check("own limit: preview takes $120 (under $250), no note", s==200 and r.get("amount")==120 and "capped" not in r, (s,r))
s,r,o=buy([40,0,0,0], code="FALL10")
check("own limit: checkout takes $120 off $1,200", s==200 and o["discount"]==120 and o["total"]==1080, (s,r,o))
req("/api/admin/users/profile", {"id":"u_member","percentCap":50}, method="PATCH")
s,r=req("/api/discounts/validate", {"code":"FALL10","subtotal":1200}, cookie=MEMBER)
check("own lower limit: preview $50, flagged with $50", s==200 and r.get("amount")==50 and r.get("capped") is True and r.get("cap")==50, (s,r))
s,r,o=buy([40,0,0,0], code="FALL10")
check("own lower limit: checkout takes $50 off", s==200 and o["discount"]==50, (s,r,o))
s,r=req("/api/admin/users/profile", {"id":"u_member","percentCap":None}, method="PATCH")
check("own limit: blank clears it", s==200 and "percentCap" not in r.get("user",{}), (s,r))
s,r,o=buy([40,0,0,0], code="FALL10")
check("cleared: back to the $100 default", s==200 and o["discount"]==100, (s,r,o))
time.sleep(0.3)
aud=[json.loads(l) for l in open(D+"audit.jsonl")]
check("own limit: changes are in the Activity log", any(a["action"]=="member.profile_update" and (a.get("after") or {}).get("discountLimit")=="$250" for a in aud), [a.get("after") for a in aud[-4:]])
req("/api/admin/settings", {"partial":True,"loyaltyEnabled":True,"pointsPerDollarRedeemed":100,"minPointsToRedeem":100})
s,r,o=buy([1,1,1,1], points=100)
check("points are a discount too: refused when every item already has one", s==400 and "already discounted" in r.get("error",""), (s,r))
s,r,o=buy([1,0,1,0], points=100)
check("points pay for the full-price item ($30 Sacred) and not the sale one", s==200 and o["loyaltyPointsRedeemed"]==100 and o["total"]==49, (s,r,o))
req("/api/admin/settings", {"partial":True,"loyaltyEnabled":False})

# --- best bundle wins
s,r=req("/api/admin/bundles", {"name":"Immunity Duo","type":"price","value":40,"items":[{"productId":"c_sac","qty":1},{"productId":"c_rev","qty":1}]})
DUO=r["bundle"]["id"]
s,r,o=buy([1,1,1,1])
check("overlap: the best saving wins (here a tie at $80, the older bundle is kept)", [b["id"] for b in o["bundles"]]==[B4] and o["total"]==80, o["bundles"])
s,r,o=buy([1,1,1,0])
check("set-price bundle: Sacred + Revive for $40 (saves $15)", o["bundles"]==[{"id":DUO,"name":"Immunity Duo","sets":1,"savings":15}] and o["total"]==60, o)
s,r,o=buy([2,2,1,1])
check("best first, then the next best on what's left", sorted((b["id"],b["sets"]) for b in o["bundles"])==sorted([(B4,1),(DUO,1)]) and o["bundleSavings"]==30 and o["total"]==120, o)
req("/api/admin/bundles", {"id":DUO,"active":False}, method="PATCH")
s,r,o=buy([1,1,1,0])
check("paused bundle doesn't apply", "bundles" not in o and o["total"]==75, o)
now=int(time.time()*1000)
s,r=req("/api/admin/bundles", {"id":DUO,"name":"Immunity Duo","type":"price","value":40,"active":True,"startsAt":now+86400000,"items":[{"productId":"c_sac","qty":1},{"productId":"c_rev","qty":1}]}, method="PATCH")
s2,r2,o=buy([1,1,1,0])
check("scheduled bundle waits for its start date", s==200 and "bundles" not in o, (s,r,o))
req("/api/admin/bundles", {"id":DUO,"name":"Immunity Duo","type":"price","value":40,"active":True,"endsAt":now-1000,"items":[{"productId":"c_sac","qty":1},{"productId":"c_rev","qty":1}]}, method="PATCH")
s2,r2,o=buy([1,1,1,0])
check("ended bundle stops", "bundles" not in o, o)
s,r=req("/api/admin/bundles", {"name":"Too dear","type":"price","value":999,"items":[{"productId":"c_sac","qty":1},{"productId":"c_rev","qty":1}]})
s2,r2,o=buy([1,1,0,0])
check("a set price above the normal price never charges more", s==200 and "bundles" not in o and o["total"]==55, o)
req(f"/api/admin/bundles?id={r['bundle']['id']}", method="DELETE")

# --- member-only products stay private
s,r=req("/api/admin/bundles", {"name":"Members Pair","type":"percent","value":15,"items":[{"productId":"p_mem","qty":1},{"productId":"c_sac","qty":1}]})
MP=r["bundle"]["id"]
s1,r1=req("/api/bundles", cookie=MEMBER); s2,r2=req("/api/bundles", cookie=None)
check("bundles with member-only products are hidden from the public shop", any(b["id"]==MP for b in r1["bundles"]) and not any(b["id"]==MP for b in r2["bundles"]), (r1,r2))

# --- public shop
s,r=req("/api/retail/checkout", {"items":[{"productId":p,"quantity":1} for p in FOUR],"name":"Pat Buyer","email":"pat2@example.com","address":{"addressLine1":"1 Main","city":"Portland","state":"AZ","postalCode":"86001"}}, cookie=None)
o=order(r["orderId"]) if s==200 else None
check("public shop: bundle applies too ($80 + $10 shipping)", o and o["bundleSavings"]==15 and o["total"]==90, (s,r,o))

# --- reporting + audit
s,r=req("/api/admin/bundles")
b4=[b for b in r["bundles"] if b["id"]==B4][0]
check("reporting: orders, savings and sales per bundle", b4["stats"]["orders"]>=8 and b4["stats"]["savings"]>=15*8 and b4["preview"]=={"cost":100,"savings":20}, b4["stats"])
aud=[json.loads(l) for l in open(D+"audit.jsonl")]
check("activity log: bundle changes recorded", {"bundle.create","bundle.update","bundle.delete"} <= {a["action"] for a in aud})
s,r=req(f"/api/admin/bundles?id={MP}", method="DELETE")
s2,r2=req(f"/api/admin/bundles?id={MP}", method="DELETE")
check("delete (once)", s==200 and s2==404)
req("/api/admin/flags", {"key":"bundles_specific_products","on":False})
s,r,o=buy([1,1,1,1])
check("switch off again → back to normal pricing instantly", o["total"]==95 and "bundles" not in o, o)
print(f"\n{sum(res)}/{len(res)} passed")
