# Pay by card / Apple Pay / Google Pay through Stripe (lib/cardPay.ts).
# Only orders made up of public-shop products, and gift card purchases, can pay by card,
# signed in or not. Stripe's signed webhook marks the order Paid (once), with an
# Activity log entry. Runs after giftcards.py on the same server, against a pretend Stripe.
import json, urllib.request, os, time, hmac, hashlib
BASE="http://127.0.0.1:3470"; GW="http://127.0.0.1:4555"; D="/tmp/final/data/"
T=json.load(open("/tmp/harness/tokens.json")); T2=json.load(open("/tmp/harness/tokens18.json"))
ADMIN=f"gallery_admin={T['admin']}"; CARA=f"gallery_visitor={T2['cara']}"
SECRET="whsec_e2e_stripe"
res=[]
def check(n,c,d=""):
    c=bool(c); res.append(c); print(("PASS " if c else "FAIL ")+n+("" if c else f"  -> {str(d)[:700]}"))
def req(path, body=None, cookie=ADMIN, method=None, raw=False, headers=None, data=None):
    if data is None: data=json.dumps(body).encode() if body is not None else None
    r=urllib.request.Request(BASE+path, data=data, method=method or ("POST" if data is not None else "GET"))
    r.add_header("content-type","application/json")
    # Its own address, so giftcards.py (same server, just before) hasn't used up the per-address form limits.
    for k,v in {"x-forwarded-for":"10.77.0.5", **(headers or {})}.items(): r.add_header(k,v)
    if cookie: r.add_header("cookie", cookie)
    try:
        with urllib.request.urlopen(r, timeout=90) as resp:
            b=resp.read(); return resp.status, (b.decode() if raw else json.loads(b or b"{}"))
    except urllib.error.HTTPError as e:
        b=e.read()
        try: return e.code, (b.decode() if raw else json.loads(b or b"{}"))
        except Exception: return e.code, {}
def mail(): return json.loads(urllib.request.urlopen(GW+"/__mail").read())
def sessions(): return json.loads(urllib.request.urlopen(GW+"/__stripe").read())
def orders(): return json.load(open(D+"orders.json"))
def order(i): return [o for o in orders() if o["id"]==i][0]
def audit(): return [json.loads(l) for l in open(D+"audit.jsonl")] if os.path.exists(D+"audit.jsonl") else []
def cards(): return json.load(open(D+"gift-cards.json")) if os.path.exists(D+"gift-cards.json") else []
def hook(obj, typ="checkout.session.completed", secret=SECRET, ts=None):
    body=json.dumps({"id":"evt_"+obj.get("id",""),"type":typ,"data":{"object":obj}})
    t=str(int(ts or time.time()))
    sig=hmac.new(secret.encode(), f"{t}.{body}".encode(), hashlib.sha256).hexdigest()
    return req("/api/webhooks/stripe", data=body.encode(), cookie=None, headers={"stripe-signature":f"t={t},v1={sig}"})
def session_for(o, **kw):
    s={"id":"cs_test_"+o["id"][-6:],"object":"checkout.session","payment_status":"paid","amount_total":round(o["total"]*100),"currency":"usd","payment_intent":"pi_"+o["id"][-6:],"client_reference_id":o["id"],"metadata":{"orderId":o["id"]}}
    s.update(kw); return s
ADDR={"addressLine1":"1 Main St","city":"Chico","state":"CA","postalCode":"95926"}

req("/api/admin/flags", {"key":"gift_cards","on":True})
s,r=req("/api/admin/flags", {"key":"card_payments","on":True})
check("card switch can be switched on", s==200, (s,r))

# ---- member, public-shop product only: card offered
s,r=req("/api/checkout", {"items":[{"productId":"p_pub","quantity":2}],"shippingMethod":"ship","address":ADDR}, cookie=CARA)
pub=r.get("orderId")
check("member order of public products: card offered after checkout", s==200 and r.get("cardToken") and r.get("cardTotal")==order(pub)["total"], (s,r))
po=order(pub)
check("…and the order itself is a normal pending order", po["status"]=="pending" and not po.get("paidByCard"), po)
s,r=req("/api/orders/mark-paid?token="+po["paymentToken"], cookie=None)
check("pay page (signed out) offers card", s==200 and r["order"].get("card") is True, r)

# ---- member, members-only product: no card
s,r=req("/api/checkout", {"items":[{"productId":"p_mem","quantity":1}],"shippingMethod":"pickup"}, cookie=CARA)
mem=r.get("orderId")
check("members-only product: no card at checkout", s==200 and mem and "cardToken" not in r, r)
s,r=req("/api/checkout", {"items":[{"productId":"p_pub","quantity":1},{"productId":"p_mem","quantity":1}],"shippingMethod":"pickup"}, cookie=CARA)
mixed=r.get("orderId")
check("mixed cart (public + members-only): no card", s==200 and mixed and "cardToken" not in r, r)
s,r=req("/api/orders/mark-paid?token="+order(mem)["paymentToken"], cookie=None)
check("pay page for a members-only order: no card", s==200 and "card" not in r["order"], r)
before=len(sessions())
s,r=req("/api/pay/card", {"token":order(mixed)["paymentToken"]}, cookie=None)
check("can't start a card payment for a members-only order", s==400 and len(sessions())==before, (s,r))
s,r=req("/api/checkout", {"items":[{"productId":"p_pub","quantity":1}],"shippingMethod":"pickup","paymentMethod":"cash"}, cookie=CARA)
check("cash at pickup: no card", s==200 and "cardToken" not in r, r)

# ---- start the card payment
s,r=req("/api/pay/card", {"token":po["paymentToken"]}, cookie=None)
ss=sessions()
p=ss[-1]["params"] if ss else {}
check("pay by card returns Stripe's payment page", s==200 and r.get("url","").startswith("https://checkout.stripe.com/"), (s,r))
check("Stripe asked for exactly the order total in cents, USD", p.get("line_items[0][price_data][unit_amount]")==str(round(po["total"]*100)) and p.get("line_items[0][price_data][currency]")=="usd" and p.get("mode")=="payment", p)
check("session carries the order id and comes back to the pay page", p.get("metadata[orderId]")==pub and p.get("client_reference_id")==pub and p.get("success_url","").endswith("/pay/"+po["paymentToken"]+"?card=done") and p.get("cancel_url","").endswith("/pay/"+po["paymentToken"]), p)
check("no product names sent to Stripe", "Harmony" not in json.dumps(p), p)
s,r2=req("/api/pay/card", {"token":po["paymentToken"]}, cookie=None)
check("double tap gets the same payment page", s==200 and r2.get("url")==r.get("url") and len(sessions())==len(ss), (r,r2))
s,r=req("/api/pay/card", {"token":"nope"}, cookie=None)
check("unknown token refused", s==404, (s,r))

# ---- webhook security
s,r=hook(session_for(po), secret="whsec_wrong")
check("webhook: bad signature refused", s==400 and order(pub)["status"]=="pending", (s,r))
s,r=hook(session_for(po), ts=time.time()-600)
check("webhook: stale signature refused", s==400 and order(pub)["status"]=="pending", (s,r))
s,r=req("/api/webhooks/stripe", {"type":"checkout.session.completed","data":{"object":session_for(po)}}, cookie=None)
check("webhook: unsigned refused", s==400 and order(pub)["status"]=="pending", (s,r))
before=len(mail())
s,r=hook(session_for(po, id="cs_short", amount_total=100))
check("webhook: wrong amount doesn't mark it paid", s==200 and r.get("mismatch") and order(pub)["status"]=="pending", (s,r))
check("…staff are told", any(m["to"]=="team@example.com" and "doesn't match" in m["subject"] for m in mail()[before:]), [m["subject"] for m in mail()[before:]])
s,r=hook(session_for(po, id="cs_wait", payment_status="unpaid"))
check("webhook: payment still processing changes nothing", s==200 and r.get("waiting") and order(pub)["status"]=="pending", (s,r))
s,r=hook({"id":"x"}, typ="charge.refunded")
check("webhook: other events ignored", s==200 and r.get("ignored")=="charge.refunded", (s,r))

# ---- paid
before=len(mail())
s,r=hook(session_for(po))
o=order(pub)
check("webhook: order marked Paid by card", s==200 and r.get("paid") and o["status"]=="paid" and o.get("paidAt") and o["paidByCard"]["sessionId"]=="cs_test_"+pub[-6:] and o["paidByCard"]["paymentIntent"]=="pi_"+pub[-6:], (r,o))
a=[e for e in audit() if e["action"]=="order.paid_by_card" and e.get("targetId")==pub and e["ok"]]
check("Activity log says paid by card", len(a)==1 and "paid by card" in a[0]["note"] and a[0]["actor"]=="Stripe" and a[0]["targetType"]=="order", a)
check("staff told it's paid by card", any(m["to"]=="team@example.com" and "paid by card" in m["subject"] for m in mail()[before:]), [m["subject"] for m in mail()[before:]])
check("no points for just paying (they wait for Completed)", not o.get("loyaltyPointsEarned"), o)
s,r=hook(session_for(po))
a=[e for e in audit() if e["action"]=="order.paid_by_card" and e.get("targetId")==pub and e["ok"]]
check("same event again: nothing changes (idempotent)", s==200 and r.get("duplicate") and len(a)==1 and order(pub)["status"]=="paid", (r,a))
s,r=req("/api/orders/mark-paid?token="+po["paymentToken"], cookie=None)
check("pay page now says paid by card, no card button", s==200 and r["order"].get("paidByCard") is True and "card" not in r["order"] and r["order"]["status"]=="paid", r)
s,r=req("/api/pay/card", {"token":po["paymentToken"]}, cookie=None)
check("can't pay a paid order again", s==409, (s,r))

# ---- public shop (no account)
s,r=req("/api/retail/checkout", {"items":[{"productId":"p_pub","quantity":1}],"name":"Gus Guest","email":"gus@example.com","address":ADDR}, cookie=None)
rid=r.get("orderId")
check("public shop: card offered after checkout", s==200 and r.get("cardToken") and r.get("cardTotal")==order(rid)["total"], (s,r))
s,r=req("/api/pay/card", {"token":r.get("cardToken")}, cookie=None)
check("public shop: card payment starts signed out", s==200 and r.get("url") and sessions()[-1]["params"].get("customer_email")=="gus@example.com", (s,r))
s,r=hook(session_for(order(rid)))
check("public shop order paid by card", s==200 and order(rid)["status"]=="paid", (s,r))

# ---- a card payment on an order already cancelled: recorded, status kept, staff told
s,r=req("/api/checkout", {"items":[{"productId":"p_pub","quantity":1}],"shippingMethod":"pickup"}, cookie=CARA)
cid=r.get("orderId"); co=order(cid)
req("/api/admin/orders", {"id":cid,"status":"cancelled"}, method="PATCH")
before=len(mail())
s,r=hook(session_for(co))
check("paid by card after cancelling: stays cancelled, payment recorded", s==200 and order(cid)["status"]=="cancelled" and order(cid).get("paidByCard"), (r,order(cid)))
check("…staff told to refund in Stripe", any("already cancelled" in m["subject"] and "Refund" in m["html"] for m in mail()[before:]), [m["subject"] for m in mail()[before:]])

# ---- gift cards can be bought by card, and are sent once Stripe confirms
s,r=req("/api/gift-cards", {"action":"buy","amount":50,"occasion":"thank-you","toName":"Rob","toEmail":"rob@example.com"}, cookie=CARA)
gid=r.get("orderId")
check("gift card bought by a member", s==200 and gid, (s,r))
s,g=req("/api/orders/mark-paid?token="+order(gid)["paymentToken"], cookie=None)
check("gift card purchase: card offered", s==200 and g["order"].get("card") is True, g)
s,r=req("/api/pay/card", {"token":order(gid)["paymentToken"]}, cookie=None)
check("gift card: card payment starts", s==200 and r.get("url"), (s,r))
s,r=hook(session_for(order(gid)))
gc=[c for c in cards() if c["orderId"]==gid and c["kind"]=="gift"]
check("gift card paid by card: card delivered, order completed", s==200 and gc and gc[0]["state"]=="active" and order(gid)["status"]=="completed", (r,gc,order(gid)["status"]))

# ---- pages
s,html=req("/terms", cookie=None, raw=True)
check("terms mention card payments through Stripe", "Stripe" in html and "Apple Pay" in html and "don&rsquo;t process card payments" not in html and "don’t process card payments" not in html, s)
s,html=req("/privacy", cookie=None, raw=True)
check("privacy lists Stripe", "card payment processor" in html, s)

# ---- switch off: no card anywhere
req("/api/admin/flags", {"key":"card_payments","on":False})
s,r=req("/api/checkout", {"items":[{"productId":"p_pub","quantity":1}],"shippingMethod":"ship","address":ADDR}, cookie=CARA)
oid=r.get("orderId")
check("switch off: no card at checkout", s==200 and "cardToken" not in r, r)
s,r=req("/api/orders/mark-paid?token="+order(oid)["paymentToken"], cookie=None)
check("switch off: no card on the pay page", s==200 and "card" not in r["order"], r)
s,r=req("/api/pay/card", {"token":order(oid)["paymentToken"]}, cookie=None)
check("switch off: card payment refused", s==400, (s,r))
s,html=req("/terms", cookie=None, raw=True)
check("switch off: terms say no card payments", "process card payments on this site" in html, s)
s,html=req("/privacy", cookie=None, raw=True)
check("switch off: privacy doesn't list Stripe", "card payment processor" not in html, s)
s,r=hook(session_for(order(oid)))
check("switch off: a payment already made still marks the order paid", s==200 and order(oid)["status"]=="paid", (r,order(oid)["status"]))
req("/api/admin/flags", {"key":"card_payments","on":True})

print(f"{sum(res)}/{len(res)} passed")
