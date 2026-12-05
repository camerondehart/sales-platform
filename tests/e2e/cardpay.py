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

# ---- member, members-only product: card through a gift card rounded up to $5
import math
def up5(t): return math.ceil(round(t*100)/500)*5
s,r=req("/api/checkout", {"items":[{"productId":"p_mem","quantity":1}],"shippingMethod":"pickup"}, cookie=CARA)
mem=r.get("orderId")
mt=order(mem)["total"] if mem else 0
check("members-only product: card offered through a gift card rounded up to $5", s==200 and mem and r.get("cardToken") and r.get("cardGift",{}).get("charge")==up5(mt) and abs(r["cardGift"]["leftover"]-round(up5(mt)-mt,2))<0.001, (r,mt))
s,r=req("/api/checkout", {"items":[{"productId":"p_pub","quantity":1},{"productId":"p_mem","quantity":1}],"shippingMethod":"pickup"}, cookie=CARA)
mixed=r.get("orderId")
check("mixed cart (public + members-only): card through a gift card too", s==200 and mixed and r.get("cardGift",{}).get("charge")==up5(order(mixed)["total"]), r)
def invoice_for(o): return [m for m in mail() if ("Ref "+o["id"][-6:].upper()) in m.get("subject","") and "/pay/"+o["paymentToken"] in m.get("html","")]
pm=invoice_for(order(pub))
check("invoice email offers Pay by card or Apple Pay first", pm and "/pay/"+po["paymentToken"]+"?pay=card" in pm[-1]["html"] and "by card or Apple Pay" in pm[-1]["html"] and "Venmo" in pm[-1]["html"], [m.get("subject") for m in mail()[-4:]])
mm=invoice_for(order(mem))
check("…members-only order: the email offers card too, for the rounded-up gift card", mm and "?pay=card" in mm[-1]["html"] and f"Pay ${up5(order(mem)['total']):.2f} by card" in mm[-1]["html"] and "gift card" in mm[-1]["html"], [m.get("subject") for m in mail()[-4:]])
s,r=req("/api/orders/mark-paid?token="+order(mem)["paymentToken"], cookie=None)
check("pay page for a members-only order: card through a gift card", s==200 and r["order"].get("card") is True and r["order"].get("cardGift",{}).get("charge")==up5(mt), r)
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

# ---- member order paid by card through a gift card (lib/cardGift.ts)
mo=order(mem); due=mo["total"]; charge=up5(due); left=round(charge-due,2)
_,w0=req("/api/gift-cards", cookie=CARA); base_bal=w0.get("balance",0)  # her bonus from the gift card she bought above
before=len(sessions())
s,r=req("/api/pay/card", {"token":mo["paymentToken"]}, cookie=None)
p=sessions()[-1]["params"] if len(sessions())>before else {}
check("member gift: card payment starts", s==200 and r.get("url","").startswith("https://checkout.stripe.com/") and r.get("cardGift",{}).get("charge")==charge, (s,r))
check("…Stripe is asked for the rounded-up gift card, not the order total", p.get("line_items[0][price_data][unit_amount]")==str(charge*100) and p.get("metadata[kind]")=="member_gift" and p.get("metadata[cover]")==str(round(due*100)) and p.get("metadata[orderId]")==mem and "gift card" in p.get("line_items[0][price_data][product_data][name]",""), p)
check("…no product names sent to Stripe", "Harmony" not in json.dumps(p) and "Members" not in json.dumps(p), p)
def gift_session(o, sid, amt, **kw):
    x={"id":sid,"object":"checkout.session","payment_status":"paid","amount_total":amt,"currency":"usd","payment_intent":"pi_"+sid,"client_reference_id":o["id"],"metadata":{"orderId":o["id"],"kind":"member_gift","cover":str(round(o["total"]*100))}}
    x.update(kw); return x
orders_before=len(orders()); before=len(mail())
s,r=hook(gift_session(mo, "cs_gift_one", charge*100))
o=order(mem)
gc=[c for c in cards() if c.get("cardSession")=="cs_gift_one"]
go=[x for x in orders() if x.get("giftCardOrder") and (x.get("paidByCard") or {}).get("sessionId")=="cs_gift_one"]
check("webhook: member order marked Paid, paid in full from the gift card", s==200 and r.get("paid") and o["status"]=="paid" and o["total"]==0 and abs(o.get("giftCardApplied",0)-due)<0.001 and o.get("giftHold") and o["paidByCard"]["giftCard"]==(gc[0]["code"] if gc else None) and abs(o["paidByCard"]["applied"]-due)<0.001 and o["paidByCard"]["amount"]==charge, (r,o))
check("…a gift card for the full charge, in the member's account, with the rest left on it", len(gc)==1 and gc[0]["state"]=="active" and gc[0]["ownerId"]=="u_cara" and gc[0]["amount"]==charge and abs(gc[0]["balance"]-left)<0.001 and gc[0]["kind"]=="gift", gc)
check("…no bonus credit for it", not [c for c in cards() if c.get("bonusOf")==(gc[0]["id"] if gc else "x")])
check("…the gift card sale is its own order: completed, paid by card, the full charge (that's the revenue)", len(go)==1 and go[0]["status"]=="completed" and go[0]["total"]==charge and go[0]["userId"]=="u_cara" and gc and gc[0]["orderId"]==go[0]["id"] and len(orders())==orders_before+1, go)
m=mail()[before:]
check("…customer gets a paid receipt that says what's left on the card", any(x["to"]=="cara@example.com" and "paid" in x["subject"] and "Paid by card." in x["html"] and "Send your payment" not in x["html"] and (left==0 or f"${left:.2f}" in x["html"]) for x in m), [x["subject"] for x in m])
check("…staff told it's paid by card through the gift card", any(x["to"]=="team@example.com" and "paid by card" in x["subject"] and (gc and gc[0]["code"] in x["html"]) for x in m), [x["subject"] for x in m])
check("…Activity log says paid by card through a gift card", any(e["action"]=="order.paid_by_card" and e.get("targetId")==mem and e["ok"] and "gift card" in e["note"] for e in audit()))
s,r=hook(gift_session(mo, "cs_gift_one", charge*100))
check("same event again: no second card or order", s==200 and r.get("duplicate") and len([c for c in cards() if c.get("cardSession")=="cs_gift_one"])==1 and len(orders())==orders_before+1, r)
s,r=req("/api/orders/mark-paid?token="+mo["paymentToken"], cookie=None)
check("pay page says paid by card, with what's left on the gift card", s==200 and r["order"].get("paidByCard") is True and "card" not in r["order"] and (left==0 or abs(r["order"].get("cardGiftLeft",0)-left)<0.001), r)
s,r=req("/api/account/orders", cookie=CARA)
mine=[x for x in r.get("orders",[]) if x["id"]==mem]
check("My Orders: the order shows the gift card inside it, and no separate gift card order", s==200 and mine and mine[0].get("cardGift") and abs(mine[0]["cardGift"]["applied"]-due)<0.001 and mine[0]["cardGift"]["charged"]==charge and abs(mine[0]["cardGift"]["left"]-left)<0.001 and not any(x.get("giftCardOrder") and ("#"+mem[-6:].upper()) in x["items"][0]["productName"] for x in r.get("orders",[])), mine)
s,r=req("/api/gift-cards", cookie=CARA)
check("member's gift card balance shows what's left", s==200 and abs(r.get("balance",0)-base_bal-left)<0.001, (r.get("balance"),base_bal,left))
req("/api/admin/orders", {"id":mem,"status":"cancelled"}, method="PATCH")
gc=[c for c in cards() if c.get("cardSession")=="cs_gift_one"]
check("cancelling the member order puts its part back on the gift card", gc and abs(gc[0]["balance"]-charge)<0.001, gc)

# ---- order cancelled before the card payment lands: the whole amount stays on the card
s,r=req("/api/checkout", {"items":[{"productId":"p_mem","quantity":1}],"shippingMethod":"ship","address":ADDR}, cookie=CARA)
k=r.get("orderId")
ko=order(k) if k else {}
kcharge=up5(ko.get("total",0)) if k and ko.get("total",0)>0 else 5
req("/api/admin/orders", {"id":k,"status":"cancelled"}, method="PATCH")
before=len(mail())
s,r=hook(gift_session(ko, "cs_gift_kept", kcharge*100))
kc=[c for c in cards() if c.get("cardSession")=="cs_gift_kept"]
check("paid after the order was cancelled: order stays cancelled, the whole amount is on the gift card", s==200 and r.get("kept") and order(k)["status"]=="cancelled" and kc and kc[0]["balance"]==kcharge and order(k).get("paidByCard",{}).get("applied")==0, (r,kc,order(k).get("status")))
check("…staff told", any("kept on a gift card" in x["subject"] and x["to"]=="team@example.com" for x in mail()[before:]), [x["subject"] for x in mail()[before:]])

# ---- gift cards switch off: members-only orders can't pay by card
req("/api/admin/flags", {"key":"gift_cards","on":False})
s,r=req("/api/checkout", {"items":[{"productId":"p_mem","quantity":1}],"shippingMethod":"ship","address":ADDR}, cookie=CARA)
g_off=r.get("orderId")
check("gift cards off: members-only order gets no card", s==200 and g_off and "cardToken" not in r, r)
before=len(sessions())
s,r=req("/api/pay/card", {"token":order(g_off)["paymentToken"]}, cookie=None)
check("gift cards off: can't start a card payment for a members-only order", s==400 and len(sessions())==before, (s,r))
req("/api/admin/flags", {"key":"gift_cards","on":True})
# Staff void the cards made here, so Cara's later orders aren't paid from them.
for c in cards():
    if c.get("cardSession") in ("cs_gift_one","cs_gift_kept") and c["state"]=="active": req("/api/admin/gift-cards", {"action":"void","id":c["id"]})
s,r=req("/api/gift-cards", cookie=CARA)
check("staff can void the card: only her bonus is left", s==200 and abs(r.get("balance",0)-base_bal)<0.001, (r.get("balance"),base_bal))

# ---- pages
s,html=req("/terms", cookie=None, raw=True)
check("terms mention card payments through Stripe", "Stripe" in html and "Apple Pay" in html and "don&rsquo;t process card payments" not in html and "don’t process card payments" not in html, s)
check("signed out: terms never show the members' card line", "rounded up to the next whole $5" not in html and "December 5, 2026" in html, s)
s,mh=req("/terms", cookie=CARA, raw=True)
check("signed-in member: terms show the members' card line, dated Dec 5", s==200 and "rounded up to the next whole $5" in mh and "December 5, 2026" in mh, s)
s,html=req("/privacy", cookie=None, raw=True)
check("privacy lists Stripe", "card payment processor" in html, s)

# ---- Buy now by card straight from a shop product card or the cart (lib/shopCard.ts)
s,html=req("/retail", cookie=None, raw=True)
# Buy now lives in the product window and the cart, not on the grid cards.
check("shop grid cards have no Buy now strip (it's in the product window and cart)", s==200 and "card-buy" not in html and "Checkout · Venmo" not in html, s)
s,html=req("/gift-cards", cookie=None, raw=True)
check("gift card page has Buy now by card / Apple Pay", s==200 and "gift-buy-card" in html, s)
s,html=req("/gift-cards", cookie=CARA, raw=True)
check("…for members too", s==200 and "gift-buy-card" in html, s)
req("/api/admin/flags", {"key":"cash_pickup","on":True})
before=len(sessions()); orders_before=len(orders())
s,r=req("/api/retail/card", {"items":[{"productId":"p_pub","quantity":2}],"from":"card","back":"/retail"}, cookie=None)
ss=sessions(); p=ss[-1]["params"] if len(ss)>before else {}
check("Buy now goes straight to Stripe's payment page", s==200 and r.get("url","").startswith("https://checkout.stripe.com/") and len(ss)==before+1, (s,r))
check("…with no order made yet", len(orders())==orders_before, len(orders()))
check("…Stripe collects the address and offers Shipping $10 or free Local pickup", p.get("shipping_address_collection[allowed_countries][0]")=="US" and p.get("shipping_options[0][shipping_rate_data][fixed_amount][amount]")=="1000" and p.get("shipping_options[1][shipping_rate_data][fixed_amount][amount]")=="0", p)
check("…carries the cart, comes back to /paid, cancel goes back to the shop", p.get("metadata[kind]")=="shop" and p.get("metadata[cart]")=="p_pub:2" and "/paid?s={CHECKOUT_SESSION_ID}" in p.get("success_url","") and p.get("cancel_url","").endswith("/retail") and p.get("mode")=="payment", p)
check("…no product names sent to Stripe", "Harmony" not in json.dumps(p), p)
goods=int(p.get("line_items[0][price_data][unit_amount]","0"))
s,r=req("/api/retail/card", {"items":[{"productId":"p_mem","quantity":1}],"from":"card"}, cookie=None)
check("Buy now refuses a members-only product", s==400 and len(sessions())==before+1, (s,r))
s,r=req("/api/retail/card", {"items":[{"productId":"p_pub","quantity":1}],"from":"cart","back":"//evil.example"}, cookie=None)
p2=sessions()[-1]["params"]
check("cart: Pay now works, and an odd return address falls back to the shop", s==200 and p2.get("success_url","").endswith("&from=cart") and p2.get("cancel_url","").endswith("/retail"), (s,p2))

def shop_session(sid, ship_cents, md, total=None, **kw):
    o={"id":sid,"object":"checkout.session","payment_status":"paid","currency":"usd","amount_subtotal":goods,"amount_total":(goods+ship_cents) if total is None else total,
       "payment_intent":"pi_"+sid,"metadata":md,"customer_details":{"email":"Bea@Example.com","name":"Bea Buyer","phone":"+15305550100"},
       "collected_information":{"shipping_details":{"name":"Bea Buyer","address":{"line1":"5 Oak St","line2":None,"city":"Chico","state":"CA","postal_code":"95926","country":"US"}}},
       "shipping_cost":{"amount_total":ship_cents}}
    o.update(kw); return o
md={k[9:-1]:v for k,v in p.items() if k.startswith("metadata[")}
s,r=req("/api/retail/card?s=cs_shop_one", cookie=None)
check("back from Stripe before the webhook: still waiting", s==200 and r.get("waiting"), (s,r))
before=len(mail())
s,r=hook(shop_session("cs_shop_one", 1000, md))
made=[o for o in orders() if (o.get("paidByCard") or {}).get("sessionId")=="cs_shop_one"]
o=made[0] if made else {}
check("webhook makes the order, marked Paid by card", s==200 and r.get("paid") and len(made)==1 and o["status"]=="paid" and o.get("paidAt") and o["paidByCard"]["amount"]==(goods+1000)/100, (r,o))
check("…with the items, the buyer and the address from Stripe", o.get("items",[{}])[0].get("productId")=="p_pub" and o["items"][0]["quantity"]==2 and o["userEmail"]=="bea@example.com" and o["userName"]=="Bea Buyer" and o["shippingMethod"]=="ship" and o["shippingCost"]==10 and o["shippingAddress"]["city"]=="Chico" and o["source"]=="retail" and o["total"]==(goods+1000)/100, o)
m=mail()[before:]
check("…customer gets a paid receipt (no Venmo steps)", any(x["to"]=="bea@example.com" and "paid" in x["subject"] and "Paid by card." in x["html"] and "Send your payment" not in x["html"] for x in m), [x["subject"] for x in m])
check("…staff told it's paid", any(x["to"]=="team@example.com" and "paid by card" in x["subject"] for x in m), [x["subject"] for x in m])
check("…Activity log says paid by card", any(e["action"]=="order.paid_by_card" and e.get("targetId")==o.get("id") and e["ok"] for e in audit()))
s,r=hook(shop_session("cs_shop_one", 1000, md))
check("same event again: no second order", s==200 and r.get("duplicate") and len([x for x in orders() if (x.get("paidByCard") or {}).get("sessionId")=="cs_shop_one"])==1, r)
s,r=req("/api/retail/card?s=cs_shop_one", cookie=None)
check("back from Stripe: finds the order's page", s==200 and r.get("token")==o.get("paymentToken"), (s,r))
s,r=req("/api/orders/mark-paid?token="+o["paymentToken"], cookie=None)
check("its page says paid by card", s==200 and r["order"].get("paidByCard") is True and r["order"]["status"]=="paid" and "card" not in r["order"], r)
s,html=req("/paid?s=cs_shop_one", cookie=None, raw=True)
check("/paid page loads", s==200 and "Thank you" in html, s)

s,r=hook(shop_session("cs_shop_pick", 0, md))
pk=[x for x in orders() if (x.get("paidByCard") or {}).get("sessionId")=="cs_shop_pick"]
check("Local pickup chosen at Stripe: pickup order, free", s==200 and pk and pk[0]["shippingMethod"]=="pickup" and pk[0]["shippingCost"]==0 and pk[0]["status"]=="paid", (r,pk))

before=len(mail())
s,r=hook(shop_session("cs_shop_short", 1000, md, total=goods))
mm=[x for x in orders() if (x.get("paidByCard") or {}).get("sessionId")=="cs_shop_short"]
check("amount doesn't match: order saved but left Pending, no reminders, staff told", s==200 and r.get("mismatch") and mm and mm[0]["status"]=="pending" and mm[0].get("remindersOff") and any("doesn't match" in x["subject"] for x in mail()[before:]), (r,mm))
s,r=req("/api/pay/card", {"token":mm[0]["paymentToken"]} if mm else {}, cookie=None)
check("…and it can't be paid by card a second time", s==409, (s,r))
req("/api/admin/flags", {"key":"cash_pickup","on":False})

# ---- the Concierge's Pay by card button (show_card_checkout)
_ip=[0]
def cchat(name, args=None, cookie=None, mode="site"):
    _ip[0]+=1
    return req("/api/assistant/chat", {"mode":mode,"messages":[{"role":"user","content":"TOOL:"+json.dumps({"name":name,"args":args or {}})}]}, cookie=cookie, headers={"x-forwarded-for":f"10.78.0.{_ip[0]}"})
s,r=cchat("show_card_checkout")
check("Concierge (visitor): Pay by card button for their public-shop cart", s==200 and r.get("cardPay")=={"kind":"cart","shop":"public"}, (s,r))
s,r=cchat("show_card_checkout", cookie=CARA)
check("Concierge (member): Pay by card opens members' checkout with card chosen", s==200 and r.get("cardPay")=={"kind":"cart","shop":"members"}, (s,r))
s,r=req("/api/checkout", {"items":[{"productId":"p_pub","quantity":1}],"shippingMethod":"ship","address":ADDR}, cookie=CARA)
cpo=order(r["orderId"])
cref=cpo["id"][-6:].upper()
s,r=cchat("show_card_checkout", {"reference":cref}, cookie=CARA)
cp=r.get("cardPay") or {}
check("Concierge (member): Pay by card for their own unpaid order", s==200 and cp.get("kind")=="order" and cp.get("token")==cpo["paymentToken"] and cp.get("total")==cpo["total"] and "gift" not in cp, (s,r))
s,r=req("/api/checkout", {"items":[{"productId":"p_mem","quantity":1}],"shippingMethod":"pickup"}, cookie=CARA)
cmo=order(r["orderId"])
s,r=cchat("show_card_checkout", {"reference":cmo["id"][-6:].upper()}, cookie=CARA)
cp=r.get("cardPay") or {}
check("…members-only order: through a gift card rounded up to $5", s==200 and cp.get("kind")=="order" and cp.get("gift",{}).get("charge")==up5(cmo["total"]), (s,r))
s,r=cchat("show_card_checkout", {"reference":cref,"email":"someone-else@example.com"})
check("Concierge (visitor): wrong email gets no button and no pay link", s==200 and "cardPay" not in r and cpo["paymentToken"] not in json.dumps(r), (s,r))
s,r=cchat("show_card_checkout", {"reference":cref,"email":cpo["userEmail"]})
check("Concierge (visitor): reference + the order's email shows the button", s==200 and (r.get("cardPay") or {}).get("token")==cpo["paymentToken"], (s,r))
req("/api/admin/flags", {"key":"gift_cards","on":False})
s,r=cchat("show_card_checkout", {"reference":cmo["id"][-6:].upper()}, cookie=CARA)
check("gift cards off: Concierge offers no card for a members-only order", s==200 and "cardPay" not in r and '"available":false' in r.get("reply",""), (s,r))
req("/api/admin/flags", {"key":"gift_cards","on":True})
# ---- refunds (lib/refunds.ts): to the card through Stripe, full or partial; off-site noted; cancel choice
# Their own address, so the checkouts here don't use up the per-address checkout limit for the rest of this file.
def creq(path, body, **kw): return req(path, body, headers={"x-forwarded-for":"10.77.0.9"}, **kw)
def refunds_sent(): return json.loads(urllib.request.urlopen(GW+"/__stripe_refunds").read())
def plan(i):
    s,r=req("/api/admin/orders/refund?orderId="+i); return r.get("plan") or {}
po=order(pub); ptotal=po["total"]
p0=plan(pub)
check("refund plan: card order, the whole charge can be refunded", p0.get("kind")=="card" and abs(p0.get("max",0)-ptotal)<0.001 and p0.get("refunded")==0, p0)
s,r=req("/api/admin/orders/refund", {"orderId":pub,"amount":1.25,"reason":"Damaged jar"}, cookie=None)
check("refund needs staff sign-in", s==401, (s,r))
nref=len(refunds_sent()); before=len(mail())
s,r=req("/api/admin/orders/refund", {"orderId":pub,"amount":1.25,"reason":"Damaged jar"})
rs=refunds_sent()[nref:]
check("partial refund to card: Stripe asked for that amount on the order's payment", s==200 and r.get("ok") and len(rs)==1 and rs[0]["params"].get("amount")=="125" and rs[0]["params"].get("payment_intent")=="pi_"+pub[-6:] and rs[0]["key"].startswith("fp_rf_"), (s,r,rs))
o=order(pub)
check("…kept on the order with Stripe's id, reason and who", len(o.get("refunds",[]))==1 and o["refunds"][0]["amount"]==1.25 and o["refunds"][0]["method"]=="card" and o["refunds"][0]["stripeId"].startswith("re_test_") and o["refunds"][0]["reason"]=="Damaged jar" and o["status"]=="paid", o.get("refunds"))
check("…customer emailed about the refund", any(m["to"]==o["userEmail"] and "refund of $1.25" in m["subject"] and "partial refund" in m["html"] for m in mail()[before:]), [m["subject"] for m in mail()[before:]])
a=[e for e in audit() if e["action"]=="order.refund" and e.get("targetId")==pub]
check("…Activity log entry", len(a)==1 and a[0]["ok"] and "Refunded $1.25" in (a[0].get("note") or "") and a[0]["actorType"]=="admin", a)
s,r=req("/api/admin/orders/refund", {"orderId":pub,"amount":round(ptotal,2)})
check("can't refund more than what's left of the charge", s==400 and "At most" in r.get("error","") and len(refunds_sent())==nref+1, (s,r))
s,r=req("/api/admin/orders/refund", {"orderId":pub,"amount":0})
check("…or nothing", s==400, (s,r))
rest=round(ptotal-1.25,2)
s,r=req("/api/admin/orders/refund", {"orderId":pub,"amount":rest})
check("refund the rest: the whole charge is now refunded", s==200 and r["plan"]["max"]==0 and abs(r["plan"]["refunded"]-ptotal)<0.001, (s,r))
check("…the last one is a full refund in the email", "partial refund" not in [m for m in mail() if "refund of $%.2f"%rest in m.get("subject","")][-1]["html"])
s,r=req("/api/admin/orders/refund", {"orderId":pub,"amount":0.5})
check("nothing left: refused", s==400, (s,r))

# Stripe refuses: nothing saved, the error is shown
s,r=creq("/api/retail/checkout", {"items":[{"productId":"p_pub","quantity":1}],"name":"Fay Fail","email":"fay@example.com","address":ADDR}, cookie=None)
fid=r.get("orderId")
hook(session_for(order(fid), id="cs_fail_"+fid[-6:], payment_intent="pi_fail_"+fid[-6:]))
s,r=req("/api/admin/orders/refund", {"orderId":fid,"amount":1})
check("Stripe refuses the refund: error shown, nothing recorded", s==400 and "Stripe didn't make the refund" in r.get("error","") and not order(fid).get("refunds"), (s,r))
fa=[e for e in audit() if e["action"]=="order.refund" and e.get("targetId")==fid]
check("…the failed try is in the Activity log too", fa and not fa[-1]["ok"], fa)

# Venmo / Zelle / cash: noted as refunded off-site only
s,r=creq("/api/checkout", {"items":[{"productId":"p_pub","quantity":1}],"shippingMethod":"ship","address":ADDR}, cookie=CARA)
vid=r.get("orderId")
pv=plan(vid)
check("unpaid order: nothing to refund", pv.get("kind")=="none" and pv.get("max")==0, pv)
req("/api/admin/orders", {"id":vid,"status":"paid"}, method="PATCH")
pv=plan(vid)
check("paid by Venmo/Zelle: refund can only be noted off-site", pv.get("kind")=="offsite" and abs(pv.get("max",0)-order(vid)["total"])<0.001, pv)
nref=len(refunds_sent())
s,r=req("/api/admin/orders/refund", {"orderId":vid,"amount":4,"reason":"Refunded on Venmo"})
check("…noted: no Stripe call, kept on the order", s==200 and len(refunds_sent())==nref and order(vid)["refunds"][0]["method"]=="offsite" and order(vid)["refunds"][0]["amount"]==4, (s,r))
check("…Activity log says off-site", any(e["action"]=="order.refund_offsite" and e.get("targetId")==vid and e["ok"] for e in audit()))

# Member order paid by card through a gift card
def mem_paid(sid):
    s,r=creq("/api/checkout", {"items":[{"productId":"p_mem","quantity":1}],"shippingMethod":"ship","address":ADDR}, cookie=CARA)
    i=r.get("orderId"); o=order(i)
    check("(set-up) member order "+sid+" still has something to pay by card", o["total"]>0, o.get("giftCardApplied"))
    ch=up5(o["total"])
    hook(gift_session(o, sid, ch*100))
    return i, ch, round(ch-o["total"],2), o["total"]
# cancel -> refund to card
k2, ch2, left2, due2 = mem_paid("cs_ref_back")
p2=plan(k2)
check("paid member order: refund plan covers what's left on the card plus what was spent on the order", p2.get("kind")=="card" and abs(p2.get("unspent",0)-left2)<0.001 and abs(p2.get("spentOnOrder",0)-due2)<0.001 and abs(p2.get("max",0)-ch2)<0.001, p2)
nref=len(refunds_sent()); before=len(mail())
s,r=req("/api/admin/orders", {"id":k2,"status":"cancelled","money":"refund"}, method="PATCH")
c2=[c for c in cards() if c.get("cardSession")=="cs_ref_back"]
rs=refunds_sent()[nref:]
check("cancel choice 'refund to card': the whole charge goes back through Stripe", s==200 and r.get("refunded")==ch2 and len(rs)==1 and rs[0]["params"]["amount"]==str(ch2*100) and rs[0]["params"]["payment_intent"]=="pi_cs_ref_back", (r,rs))
check("…and the gift card is emptied and voided (never both)", c2 and c2[0]["balance"]==0 and c2[0]["state"]=="void" and c2[0].get("voidReason")=="refunded", c2)
check("…order cancelled, staff told in plain words", order(k2)["status"]=="cancelled" and "refunded $%.2f to their card"%ch2 in r.get("refundNote",""), r)
g2=[x for x in orders() if x.get("giftCardOrder") and (x.get("paidByCard") or {}).get("sessionId")=="cs_ref_back"][0]
check("…refund kept on the gift card order (where the charge is), marked as from the cancel", g2.get("refunds") and g2["refunds"][0]["onCancel"] and g2["refunds"][0]["forOrder"]==k2, g2.get("refunds"))
check("…member emailed", any(m["to"]=="cara@example.com" and "refund of $%.2f"%ch2 in m["subject"] for m in mail()[before:]), [m["subject"] for m in mail()[before:]])
check("…Activity log has the refund", any(e["action"]=="order.refund" and e.get("targetId")==k2 and e["ok"] and (e.get("after") or {}).get("onCancel") for e in audit()))

# cancel -> keep on the gift card (as before)
k1, ch1, left1, due1 = mem_paid("cs_ref_keep")
nref=len(refunds_sent())
s,r=req("/api/admin/orders", {"id":k1,"status":"cancelled","money":"credit"}, method="PATCH")
c1=[c for c in cards() if c.get("cardSession")=="cs_ref_keep"]
check("cancel choice 'keep on gift card': order cancelled, its part back on the card, no refund", s==200 and order(k1)["status"]=="cancelled" and c1 and abs(c1[0]["balance"]-ch1)<0.001 and c1[0]["state"]=="active" and len(refunds_sent())==nref and "refundNote" not in r, (r,c1))
st=[e for e in audit() if e["action"]=="order.status_change" and e.get("targetId")==k1]
check("…Activity log records the choice", st and st[-1].get("after",{}).get("money")=="credit", st[-1:] if st else st)
# member options: the gift card order (hidden in lists) pairs back to the member order
g1=[x for x in orders() if x.get("giftCardOrder") and (x.get("paidByCard") or {}).get("sessionId")=="cs_ref_keep"][0]
pg=plan(g1["id"])
check("refund plan from the gift card order: whole card unspent, can refund it all", pg.get("kind")=="card" and pg.get("memberId")==k1 and abs(pg.get("unspent",0)-ch1)<0.001 and abs(pg.get("max",0)-ch1)<0.001, pg)

# partly spent card: only the unspent part can be refunded
s,r=creq("/api/checkout", {"items":[{"productId":"p_pub","quantity":1}],"shippingMethod":"pickup"}, cookie=CARA)
sp=r.get("orderId"); used=order(sp).get("giftCardApplied",0) if sp else 0
c1=[c for c in cards() if c.get("cardSession")=="cs_ref_keep"]
p3=plan(k1)
check("card partly spent on another order: only what's still unspent can be refunded", used>0 and abs(p3.get("max",0)-c1[0]["balance"])<0.001 and p3["max"]<ch1, (used,p3,c1[0]["balance"] if c1 else None))
s,r=req("/api/admin/orders/refund", {"orderId":k1,"amount":round(p3["max"]+0.01,2)})
check("…more than that is refused", s==400, (s,r))
s,r=req("/api/admin/orders/refund", {"orderId":k1,"amount":p3["max"]})
c1=[c for c in cards() if c.get("cardSession")=="cs_ref_keep"]
check("…refunding it takes it off the card first", s==200 and c1[0]["balance"]==0 and any(e["ref"].startswith("refund:") for e in c1[0]["entries"]), (r,c1))
# Stripe fails on a gift card refund: the card gets its balance back
k4, ch4, left4, due4 = mem_paid("cs_ref_fail")
# (no admin edit for paymentIntent: use the orders file directly)
fl=orders()
for o in fl:
    if o.get("giftCardOrder") and (o.get("paidByCard") or {}).get("sessionId")=="cs_ref_fail": o["paidByCard"]["paymentIntent"]="pi_fail_gift"
json.dump(fl, open(D+"orders.json","w"))
s,r=req("/api/admin/orders", {"id":k4,"status":"cancelled","money":"refund"}, method="PATCH")
c4=[c for c in cards() if c.get("cardSession")=="cs_ref_fail"]
check("refund on cancel fails at Stripe: order cancelled, money stays on the gift card, staff told", s==200 and order(k4)["status"]=="cancelled" and c4 and abs(c4[0]["balance"]-ch4)<0.001 and c4[0]["state"]=="active" and "didn't go through" in r.get("refundNote",""), (r,c4))
# clean up: void the cards made here so nothing else spends them
for c in cards():
    if c.get("cardSession") in ("cs_ref_keep","cs_ref_back","cs_ref_fail") and c["state"]=="active": req("/api/admin/gift-cards", {"action":"void","id":c["id"]})
s,html=req("/admin", raw=True)
check("admin page still loads", s==200, s)

# ---- switch off: no card anywhere
req("/api/admin/flags", {"key":"card_payments","on":False})
s,r=cchat("show_card_checkout")
check("switch off: Concierge shows no Pay by card (visitor cart)", s==200 and "cardPay" not in r, (s,r))
s,r=cchat("show_card_checkout", {"reference":cref}, cookie=CARA)
check("switch off: Concierge shows no Pay by card (member order)", s==200 and "cardPay" not in r, (s,r))
s,r=req("/api/checkout", {"items":[{"productId":"p_pub","quantity":1}],"shippingMethod":"ship","address":ADDR}, cookie=CARA)
oid=r.get("orderId")
check("switch off: no card at checkout", s==200 and "cardToken" not in r, r)
s,r=req("/api/orders/mark-paid?token="+order(oid)["paymentToken"], cookie=None)
check("switch off: no card on the pay page", s==200 and "card" not in r["order"], r)
s,r=req("/api/pay/card", {"token":order(oid)["paymentToken"]}, cookie=None)
check("switch off: card payment refused", s==400, (s,r))
s,r=req("/api/retail/card", {"items":[{"productId":"p_pub","quantity":1}],"from":"card"}, cookie=None)
check("switch off: Buy now by card refused", s==400, (s,r))
s,html=req("/retail", cookie=None, raw=True)
check("switch off: no Buy now on shop cards", s==200 and "card-buy" not in html, s)
s,html=req("/gift-cards", cookie=None, raw=True)
check("switch off: no Buy now on the gift card page", s==200 and "gift-buy-card" not in html, s)
s,html=req("/terms", cookie=None, raw=True)
check("switch off: terms say no card payments", "process card payments on this site" in html, s)
s,html=req("/privacy", cookie=None, raw=True)
check("switch off: privacy doesn't list Stripe", "card payment processor" not in html, s)
s,r=hook(session_for(order(oid)))
check("switch off: a payment already made still marks the order paid", s==200 and order(oid)["status"]=="paid", (r,order(oid)["status"]))
req("/api/admin/flags", {"key":"card_payments","on":True})

print(f"{sum(res)}/{len(res)} passed")
