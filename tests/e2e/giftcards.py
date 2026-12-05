# Gift cards: buying a card makes a normal pending order;
# the card is delivered only when payment is CONFIRMED by staff (not by the
# customer's "I've paid"); the buyer's bonus ($5 per $50); the recipient's
# account and email; claim by code; balance comes off checkout automatically;
# cancelling returns balance / voids cards (partly spent ones are frozen); Redeem to my account
# $500 presets / $1000 custom and scheduled send;
# moves a card into account credit (switch account_credit); the switch hides it all.
import json, urllib.request, os, re
BASE="http://127.0.0.1:3470"; GW="http://127.0.0.1:4555"; D="/tmp/final/data/"
T=json.load(open("/tmp/harness/tokens.json")); T2=json.load(open("/tmp/harness/tokens18.json"))
ADMIN=f"gallery_admin={T['admin']}"; MIA=f"gallery_visitor={T['member']}"; ROB=f"gallery_visitor={T2['rob']}"; KIM=f"gallery_visitor={T2['kim']}"; CARA=f"gallery_visitor={T2['cara']}"
res=[]
def check(n,c,d=""):
    c=bool(c); res.append(c); print(("PASS " if c else "FAIL ")+n+("" if c else f"  -> {str(d)[:700]}"))
def req(path, body=None, cookie=ADMIN, method=None, raw=False):
    data=json.dumps(body).encode() if body is not None else None
    r=urllib.request.Request(BASE+path, data=data, method=method or ("POST" if data is not None else "GET"))
    r.add_header("content-type","application/json")
    if cookie: r.add_header("cookie", cookie)
    try:
        with urllib.request.urlopen(r, timeout=90) as resp:
            b=resp.read(); return resp.status, (b.decode() if raw else json.loads(b or b"{}"))
    except urllib.error.HTTPError as e:
        b=e.read()
        try: return e.code, (b.decode() if raw else json.loads(b or b"{}"))
        except Exception: return e.code, {}
def mail(): return json.loads(urllib.request.urlopen(GW+"/__mail").read())
def cards(): return json.load(open(D+"gift-cards.json")) if os.path.exists(D+"gift-cards.json") else []
def orders(): return json.load(open(D+"orders.json"))
def order(i): return [o for o in orders() if o["id"]==i][0]

# ---- page + API need an approved member
s,_=req("/api/gift-cards", cookie=None)
check("gift cards API: members only", s==401, s)
s,html=req("/gift-cards", cookie=MIA, raw=True)
check("gift cards page renders for a member, with the bonus line", s==200 and "Give a little Northwind" in html and "for yourself with every" in html, s)
s,html=req("/gallery", cookie=MIA, raw=True)
check("members' shop links to Gift cards", 'href="/gift-cards"' in html, s)
# ---- Products tab checkbox: gift card box in the shop grid
check("no gift card box in the shop until the Products tab box is ticked", "card-gift" not in html, s)
s,r=req("/api/admin/settings", {"partial":True,"giftCardTile":True})
check("gift card box setting saves", s==200 and r["settings"].get("giftCardTile") is True, (s,r))
s,html=req("/gallery", cookie=MIA, raw=True)
check("ticked: shop grid shows a Gift card box from $10 that opens the Gift cards page", 'card card-gift' in html and re.search(r"From (<!-- -->)?\$10", html) is not None and re.search(r'class="card-add[^"]*" href="/gift-cards"', html) is not None, s)
# Public shop too: same checkbox puts the box on /retail and the home page shop
for pg in ("/retail", "/"):
    s,html=req(pg, cookie=None, raw=True)
    check(f"ticked: public shop {pg} shows the Gift card box too", s==200 and 'card card-gift' in html and re.search(r'class="card-add[^"]*" href="/gift-cards"', html) is not None, s)
s,r=req("/api/admin/settings", {"partial":True,"giftCardTile":False})
s,html=req("/gallery", cookie=MIA, raw=True)
check("unticked: the box is gone again", s==200 and "card-gift" not in html, s)
s,html=req("/retail", cookie=None, raw=True)
check("unticked: public shop box gone too", s==200 and "card-gift" not in html, s)

# ---- validation
s,r=req("/api/gift-cards", {"action":"buy","amount":5,"occasion":"birthday","toName":"Rob","toEmail":"rob@example.com"}, cookie=MIA)
check("amount below $10 refused", s==400, (s,r))
s,r=req("/api/gift-cards", {"action":"buy","amount":50,"occasion":"birthday","toName":"Rob","toEmail":"not-an-email"}, cookie=MIA)
check("recipient email required", s==400, (s,r))

# ---- buy a $100 birthday card for Rob
before=len(mail())
s,r=req("/api/gift-cards", {"action":"buy","amount":100,"occasion":"birthday","toName":"Rob","toEmail":"Rob@Example.com","fromName":"Mia","note":"Happy birthday! <b>x</b>"}, cookie=MIA)
oid=r.get("orderId")
check("buy: order saved, bonus $10 for $100", s==200 and oid and r.get("bonus")==10 and r.get("total")==100, (s,r))
o=order(oid)
check("gift card order: pending, $100, flagged, nothing to ship", o["status"]=="pending" and o["total"]==100 and o.get("giftCardOrder") is True and o["shippingCost"]==0, o)
c=[c for c in cards() if c["orderId"]==oid]
check("card saved as awaiting payment", len(c)==1 and c[0]["state"]=="awaiting" and c[0]["toEmail"]=="rob@example.com" and c[0]["bonus"]==10 and re.match(r"^GIFT-[A-Z0-9]{4}-[A-Z0-9]{4}$", c[0]["code"]), c)
new=mail()[before:]
inv=[m for m in new if m["to"]=="mem@example.com"]
check("buyer gets the invoice (how to pay), not the card", len(inv)==1 and "how to pay" in inv[0]["subject"] and "Delivery (by email)" in inv[0]["html"] and "Local pickup" not in inv[0]["html"], [m["subject"] for m in new])
check("team is told it's a gift card", any(m["to"]=="team@example.com" and "gift card" in m["subject"].lower() for m in new), [m["subject"] for m in new])
check("recipient gets nothing before payment", not any(m["to"]=="rob@example.com" for m in new), new)
s,r=req("/api/gift-cards", cookie=ROB)
check("recipient's account: no card before payment", s==200 and r["balance"]==0 and r["cards"]==[], r)

# ---- customer's "I've paid" doesn't deliver
s,r=req("/api/orders/mark-paid", {"token":o["paymentToken"]}, cookie=None)
check("customer taps I've paid: order paid", s==200 and order(oid)["status"]=="paid", (s,r))
check("…but the card is still waiting", [c for c in cards() if c["orderId"]==oid][0]["state"]=="awaiting", cards())
team=[m for m in mail() if m["to"]=="team@example.com" and "marked paid" in m["subject"]]
check("team email says to confirm the payment to send the card", team and "gift card" in team[-1]["html"], [m["subject"] for m in mail()][-3:])

# ---- staff confirms (Completed) -> delivered + bonus + emails + completed
before=len(mail())
s,r=req("/api/admin/orders", {"id":oid,"status":"completed"}, method="PATCH")
check("staff completes: card delivered", s==200 and r.get("giftCardsDelivered")==2, (s,r))
cs=[c for c in cards() if c["orderId"]==oid]
gift=[c for c in cs if c["kind"]=="gift"][0]; bonus=[c for c in cs if c["kind"]=="bonus"]
check("card active, in Rob's account (matched by email)", gift["state"]=="active" and gift["ownerId"]=="u_rob" and gift["balance"]==100, gift)
check("buyer's $10 bonus credit in Mia's account", len(bonus)==1 and bonus[0]["amount"]==10 and bonus[0]["ownerId"]=="u_member" and bonus[0]["state"]=="active", bonus)
new=mail()[before:]
rm=[m for m in new if m["to"]=="rob@example.com"]
check("recipient emailed with the code and card link; note escaped", len(rm)==1 and gift["code"] in rm[0]["html"] and "/gift/"+gift["token"] in rm[0]["html"] and "&lt;b&gt;" in rm[0]["html"], [m["subject"] for m in new])
check("buyer told it's sent, with the bonus", any(m["to"]=="mem@example.com" and "on its way" in m["subject"] and "$10 bonus credit" in m["html"] for m in new), [m["subject"] for m in new])
s,r=req("/api/admin/orders", {"id":oid,"status":"completed"}, method="PATCH")
check("confirming again sends nothing twice", s==200 and not r.get("giftCardsDelivered") and len([c for c in cards() if c["orderId"]==oid])==2 and len([m for m in mail()[before:] if m["to"]=="rob@example.com"])==1, (s,r))

s,r=req("/api/gift-cards", cookie=ROB)
check("Rob's account shows the $100 card with note, no emails or token", r["balance"]==100 and len(r["cards"])==1 and r["cards"][0]["note"].startswith("Happy birthday") and "token" not in json.dumps(r) and "mem@example.com" not in json.dumps(r), r)
s,r=req("/api/gift-cards", cookie=MIA)
check("Mia: $10 bonus balance, and the card she sent shows Delivered", r["balance"]==10 and r["sent"][0]["state"]=="active", r)

s,html=req("/gift/"+gift["token"], cookie=None, raw=True)
check("card page opens from the email link", s==200 and gift["code"] in html and "gc-card" in html and "Request membership" in html, s)
check("card page has Copy code, and Sign in / Request membership with the email filled in", "Copy code" in html and "gift-copy-btn" in html and re.search(r'href="/\?next=/gallery&amp;email=[^"]+#join"', html) is not None and re.search(r'href="/\?next=/gallery&amp;email=[^"#]+"', html) is not None, None)
s,_=req("/gift/"+"0"*48, cookie=None, raw=True)
check("unknown card link: not found", s==404, s)

# ---- checkout: balance comes off automatically
s,r=req("/api/checkout", {"items":[{"productId":"p_mem","quantity":1}],"shippingMethod":"ship","address":{"addressLine1":"1 A St","city":"Springfield","state":"IL","postalCode":"62701"}}, cookie=ROB)
o2=order(r.get("orderId",""))
check("Rob's $40 + $10 shipping order: paid in full by gift card", s==200 and o2["giftCardApplied"]==50 and o2["total"]==0 and o2["status"]=="paid" and r.get("paidByGift") is True, (s,r))
g=[c for c in cards() if c["id"]==gift["id"]][0]
check("card balance now $50", g["balance"]==50, g)
s,r=req("/api/admin/orders", {"id":o2["id"],"status":"cancelled"}, method="PATCH")
g=[c for c in cards() if c["id"]==gift["id"]][0]
check("cancelling that order puts the $50 back", s==200 and g["balance"]==100, (s,r,g))
s,r=req("/api/admin/orders", {"id":o2["id"],"status":"paid"}, method="PATCH")
g=[c for c in cards() if c["id"]==gift["id"]][0]
check("setting it back from cancelled takes it again", s==200 and g["balance"]==50, (s,r,g))
s,r=req("/api/admin/orders", {"id":o2["id"],"status":"cancelled"}, method="PATCH")
check("…and cancelling again returns it again", [c for c in cards() if c["id"]==gift["id"]][0]["balance"]==100, cards())

s,r=req("/api/checkout", {"items":[{"productId":"p_mem","quantity":1}],"shippingMethod":"pickup"}, cookie=MIA)
o3=order(r.get("orderId",""))
check("Mia's $40 pickup: $10 bonus off, $30 to pay by invoice", s==200 and o3["giftCardApplied"]==10 and o3["total"]==30 and o3["status"]=="pending", (s,r))
b=[c for c in cards() if c["kind"]=="bonus"][0]
check("bonus spent", b["balance"]==0, b)

# ---- claim by code
s,r=req("/api/gift-cards", {"action":"buy","amount":25,"occasion":"just-because","toName":"Someone","toEmail":"elsewhere@example.com"}, cookie=MIA)
oid4=r["orderId"]
check("$25 card: no bonus (under $50)", r.get("bonus")==0, r)
c4=[c for c in cards() if c["orderId"]==oid4][0]
s,r=req("/api/gift-cards", {"action":"claim","code":c4["code"]}, cookie=KIM)
check("a card waiting for payment can't be claimed", s==400, (s,r))
req("/api/admin/orders", {"id":oid4,"status":"paid"}, method="PATCH")
c4=[c for c in cards() if c["orderId"]==oid4][0]
check("staff Paid also delivers; nobody holds it yet (email isn't a member)", c4["state"]=="active" and not c4.get("ownerId") and order(oid4)["status"]=="completed", (c4, order(oid4)["status"]))
check("no bonus card for a $25 card", len([c for c in cards() if c["orderId"]==oid4])==1, cards())
s,r=req("/api/gift-cards", {"action":"claim","code":c4["code"].lower().replace("-","")}, cookie=KIM)
check("Kim adds it by code (any case, no dashes)", s==200 and r["card"]["balance"]==25, (s,r))
s,r=req("/api/gift-cards", {"action":"claim","code":c4["code"]}, cookie=ROB)
check("someone else can't take a claimed card", s==400, (s,r))

# ---- cancelling an unspent gift card order voids the card and its bonus
s,r=req("/api/gift-cards", {"action":"buy","amount":50,"occasion":"holidays","toName":"Kim","toEmail":"kim@example.com"}, cookie=MIA)
oid5=r["orderId"]
req("/api/admin/orders", {"id":oid5,"status":"paid"}, method="PATCH")
cs=[c for c in cards() if c["orderId"]==oid5]
check("$50 card + $5 bonus delivered", sorted(c["amount"] for c in cs)==[5,50] and all(c["state"]=="active" for c in cs), cs)
s,r=req("/api/admin/orders", {"id":oid5,"status":"cancelled"}, method="PATCH")
cs=[c for c in cards() if c["orderId"]==oid5]
check("cancelled: card and bonus void", s==200 and all(c["state"]=="void" for c in cs), cs)
s,r=req("/api/gift-cards", cookie=KIM)
check("a void card doesn't count toward balance", r["balance"]==25, r)

# ---- staff panel + void
s,r=req("/api/admin/gift-cards", cookie=MIA)
check("staff list: staff only", s==401, s)
s,r=req("/api/admin/gift-cards")
check("staff list: every card, no tokens", s==200 and len(r["cards"])==len(cards()) and "token" not in json.dumps(r), s)
# ---- staff edit a card's balance
s,r=req("/api/admin/gift-cards", {"action":"balance","id":c4["id"],"balance":40,"reason":"Goodwill top-up"}, cookie=MIA)
check("edit balance: staff only", s==401, s)
s,r=req("/api/admin/gift-cards", {"action":"balance","id":c4["id"],"balance":-5})
check("edit balance: can't go below $0", s==409 and [c for c in cards() if c["id"]==c4["id"]][0]["balance"]==25, (s,r))
s,r=req("/api/admin/gift-cards", {"action":"balance","id":c4["id"],"balance":40,"reason":"Goodwill top-up"})
c4b=[c for c in cards() if c["id"]==c4["id"]][0]
check("edit balance: set to $40, kept on the card with the reason", s==200 and c4b["balance"]==40 and c4b["entries"][-1]["amount"]==15 and "Goodwill top-up" in c4b["entries"][-1]["note"], (s,r,c4b["entries"][-1:]))
s,r=req("/api/gift-cards", cookie=KIM)
check("edit balance: member's balance follows", r["balance"]==40, r)
aud=[json.loads(l) for l in open(D+"audit.jsonl")]
ab=[a for a in aud if a["action"]=="giftcard.balance"]
check("edit balance: Activity log has old, new and reason", ab and ab[-1].get("before",{}).get("balance")==25 and ab[-1].get("after",{}).get("balance")==40 and ab[-1].get("after",{}).get("reason")=="Goodwill top-up", ab[-1:])
req("/api/admin/gift-cards", {"action":"balance","id":c4["id"],"balance":0})
check("edit balance: down to $0 works", [c for c in cards() if c["id"]==c4["id"]][0]["balance"]==0)
req("/api/admin/gift-cards", {"action":"balance","id":c4["id"],"balance":25})
s,r=req("/api/admin/gift-cards", {"action":"void","id":c4["id"]})
check("staff can void a card", s==200 and [c for c in cards() if c["id"]==c4["id"]][0]["state"]=="void", (s,r))
s,r=req("/api/admin/gift-cards", {"action":"balance","id":c4["id"],"balance":10})
check("edit balance: not on a void card", s==409, (s,r))

# ---- cancelling a gift card order after part of the card was spent: freeze the rest
s,r=req("/api/gift-cards", {"action":"buy","amount":100,"occasion":"birthday","toName":"Kim","toEmail":"kim@example.com"}, cookie=MIA)
oid7=r["orderId"]
req("/api/admin/orders", {"id":oid7,"status":"completed"}, method="PATCH")
s,r=req("/api/checkout", {"items":[{"productId":"p_mem","quantity":1}],"shippingMethod":"pickup"}, cookie=KIM)
check("Kim spends $40 of her new $100 card", s==200 and order(r["orderId"])["giftCardApplied"]==40, (s,r))
s,r=req("/api/admin/orders", {"id":oid7,"status":"cancelled"}, method="PATCH")
c7=[c for c in cards() if c["orderId"]==oid7 and c["kind"]=="gift"][0]
b7=[c for c in cards() if c["orderId"]==oid7 and c["kind"]=="bonus"][0]
check("partly spent card is voided, the $60 left frozen", c7["state"]=="void" and c7["balance"]==0 and c7.get("frozen")==60, c7)
check("its unspent bonus is voided too", b7["state"]=="void", b7)
check("staff told what was spent and what to refund", "$40" in r.get("warning","") and "refund $60" in r.get("warning",""), r)
s,r=req("/api/gift-cards", cookie=KIM)
check("frozen card doesn't count toward Kim's balance", s==200 and r["balance"]==0, r)
s,r=req("/api/checkout", {"items":[{"productId":"p_mem","quantity":1}],"shippingMethod":"pickup"}, cookie=KIM)
check("…and nothing comes off at checkout", s==200 and not order(r["orderId"]).get("giftCardApplied"), (s,r))
req("/api/admin/orders", {"id":oid7,"status":"completed"}, method="PATCH")
c7=[c for c in cards() if c["orderId"]==oid7 and c["kind"]=="gift"][0]
check("restoring the order brings back the $60", c7["state"]=="active" and c7["balance"]==60 and not c7.get("frozen"), c7)
req("/api/admin/orders", {"id":oid7,"status":"cancelled"}, method="PATCH")
s,r=req("/api/admin/settings", {"partial":True,"giftBonusPer":10,"giftBonusStep":100})
s,r=req("/api/admin/settings")
check("bonus rule saved from Settings", r["settings"].get("giftBonusPer")==10 and r["settings"].get("giftBonusStep")==100, r)
s,r=req("/api/gift-cards", {"action":"buy","amount":150,"occasion":"thank-you","toName":"A","toEmail":"a@example.com"}, cookie=MIA)
check("new rule used: $150 -> $10", r.get("bonus")==10, r)
req("/api/admin/settings", {"partial":True,"giftBonusPer":5,"giftBonusStep":50})
s,r=req("/api/gift-cards", {"action":"buy","amount":500,"occasion":"birthday","toName":"B","toEmail":"b@example.com"}, cookie=MIA)
check("bonus tops out at $20 per card ($500 card)", r.get("bonus")==20, r)

# ---- "Redeem to my account" -> account credit (switch account_credit)
def card(i): return [c for c in cards() if c["id"]==i][0]
def credit_of(uid): return ([c for c in cards() if c["kind"]=="credit" and c["ownerId"]==uid and c["state"]=="active"] or [None])[0]
s,r=req("/api/gift-cards", cookie=ROB)
check("credit: switch on, Rob can redeem, no credit yet", s==200 and r.get("canRedeem") is True and r.get("credit",{}).get("balance")==0 and r["balance"]==100, r)
s,html=req("/gift/"+gift["token"], cookie=ROB, raw=True)
check("credit: card page shows Redeem to my account for its member", s==200 and "Redeem $100 to my account" in html, s)
s,html=req("/gift/"+gift["token"], cookie=None, raw=True)
check("credit: no Redeem button when signed out", s==200 and "to my account</button>" not in html and "gift-open-redeem" not in html, s)
s,html=req("/gift/"+gift["token"], cookie=KIM, raw=True)
check("credit: no Redeem button for another member (card is Rob's)", s==200 and "gift-open-redeem" not in html, s)
s,r=req("/api/gift-cards", {"action":"redeem","id":gift["id"]}, cookie=KIM)
check("credit: another member can't redeem Rob's card by id", s==400 and card(gift["id"])["balance"]==100, (s,r))
s,r=req("/api/gift-cards", {"action":"redeem","token":gift["token"]}, cookie=KIM)
check("credit: …or with the card page link", s==400 and card(gift["id"])["balance"]==100, (s,r))
s,r=req("/api/gift-cards", {"action":"redeem","id":gift["id"]}, cookie=None)
check("credit: redeem needs a signed-in member", s==401, s)
s,r=req("/api/gift-cards", {"action":"redeem","id":gift["id"]}, cookie=ROB)
g=card(gift["id"]); cr=credit_of("u_rob")
check("credit: Rob redeems his $100 card", s==200 and r.get("amount")==100 and r.get("credit")==100, (s,r))
check("credit: card emptied and marked redeemed, with a ledger entry", g["balance"]==0 and g.get("redeemedAt") and g["state"]=="active" and g["entries"][-1]["ref"]=="redeem" and g["entries"][-1]["amount"]==-100, g)
check("credit: one account credit record for Rob, $100, with the redemption in its history", cr and cr["balance"]==100 and cr["ownerId"]=="u_rob" and cr["entries"][-1]["ref"]=="redeem:"+gift["id"] and gift["code"] in cr["entries"][-1]["note"], cr)
s,r=req("/api/gift-cards", cookie=ROB)
check("credit: Rob's account shows $100 credit, same total balance, card marked redeemed, credit not listed as a card", r["balance"]==100 and r["credit"]["balance"]==100 and len(r["credit"]["entries"])==1 and [c for c in r["cards"] if c["id"]==gift["id"]][0].get("redeemedAt") and not any(c["kind"]=="credit" for c in r["cards"]) and "token" not in json.dumps(r["credit"]), r)
s,r=req("/api/gift-cards", {"action":"redeem","id":gift["id"]}, cookie=ROB)
check("credit: redeeming twice does nothing", s==400 and credit_of("u_rob")["balance"]==100, (s,r))
s,r=req("/api/gift-cards", {"action":"claim","code":gift["code"]}, cookie=KIM)
check("credit: the redeemed card's code can't be added to another account", s==400, (s,r))
s,r=req("/api/gift-cards", {"action":"claim","code":cr["code"]}, cookie=KIM)
check("credit: an account credit record can't be claimed by code", s==400, (s,r))
s,_=req("/gift/"+cr["token"], cookie=None, raw=True)
check("credit: account credit has no card page", s==404, s)
s,html=req("/gift/"+gift["token"], cookie=ROB, raw=True)
check("credit: card page says it was redeemed, no code or button", s==200 and "redeemed to your account credit" in html and gift["code"] not in html and "gift-open-redeem" not in html, s)
aud=[json.loads(l) for l in open(D+"audit.jsonl")]
ar=[a for a in aud if a["action"]=="giftcard.redeem"]
check("credit: Activity log records the redemption", ar and ar[-1]["actor"]=="rob@example.com" and ar[-1]["actorType"]=="member" and ar[-1]["after"]["amount"]==100 and ar[-1]["targetId"]==gift["id"], ar[-1:])

# spend it at checkout (payment, not a discount: products still earn points)
s,r=req("/api/checkout", {"items":[{"productId":"p_mem","quantity":1}],"shippingMethod":"pickup"}, cookie=ROB)
oc=order(r.get("orderId",""))
check("credit: $40 pickup paid in full from account credit", s==200 and oc["giftCardApplied"]==40 and oc.get("accountCreditApplied")==40 and oc["total"]==0 and oc["status"]=="paid", (s,r,oc))
cr=credit_of("u_rob")
check("credit: $60 left, the spend is in its history", cr["balance"]==60 and cr["entries"][-1]["amount"]==-40 and cr["entries"][-1]["ref"]==oc["giftHold"], cr["entries"][-2:])
s,r=req("/api/account/orders", cookie=ROB)
mine=[o for o in r.get("orders",[]) if o["id"]==oc["id"]]
check("credit: order history knows it was account credit", mine and mine[0]["accountCreditApplied"]==40 and mine[0]["giftCardApplied"]==40, mine)
s,r=req("/api/admin/orders", {"id":oc["id"],"status":"cancelled"}, method="PATCH")
check("credit: cancelling the order puts the $40 back on the credit", s==200 and credit_of("u_rob")["balance"]==100, (s,r,credit_of("u_rob")))

# redeem by the card page link (a card nobody holds yet), and the buyer's bonus from the wallet
s,r=req("/api/gift-cards", {"action":"buy","amount":50,"occasion":"thank-you","toName":"Pat","toEmail":"pat-not-member@example.com"}, cookie=MIA)
oidc=r["orderId"]
req("/api/admin/orders", {"id":oidc,"status":"paid"}, method="PATCH")
pc=[c for c in cards() if c["orderId"]==oidc and c["kind"]=="gift"][0]
pb=[c for c in cards() if c["orderId"]==oidc and c["kind"]=="bonus"][0]
s,r=req("/api/gift-cards", {"action":"redeem","id":pc["id"]}, cookie=KIM)
check("credit: by id, only a card already in your account", s==400 and card(pc["id"])["balance"]==50, (s,r))
s,r=req("/api/gift-cards", {"action":"redeem","token":pc["token"]}, cookie=KIM)
check("credit: Kim redeems an unclaimed card from its page link", s==200 and r.get("credit")==50 and card(pc["id"])["ownerId"]=="u_kim" and credit_of("u_kim")["balance"]==50, (s,r))
s,r=req("/api/gift-cards", {"action":"redeem","id":pb["id"]}, cookie=MIA)
check("credit: Mia redeems her $5 bonus from her wallet", s==200 and credit_of("u_member")["balance"]==5, (s,r))
s,r=req("/api/checkout", {"items":[{"productId":"p_mem","quantity":1}],"shippingMethod":"pickup"}, cookie=KIM)
check("credit: Kim spends $40 of the $50 credit", s==200 and order(r["orderId"])["giftCardApplied"]==40 and credit_of("u_kim")["balance"]==10, (s,r))
s,r=req("/api/admin/orders", {"id":oidc,"status":"cancelled"}, method="PATCH")
pc=card(pc["id"]); pb=card(pb["id"])
check("credit: cancelling the gift card order takes back the $10 still in Kim's credit, frozen on the card", s==200 and credit_of("u_kim")["balance"]==0 and pc["state"]=="void" and pc.get("frozen")==10, (s,r,pc))
check("credit: …and Mia's redeemed bonus", credit_of("u_member")["balance"]==0 and pb["state"]=="void" and pb.get("frozen")==5, pb)
check("credit: staff told the $40 already spent and what to refund", "$40" in r.get("warning","") and "refund $10" in r.get("warning",""), r)
check("credit: Kim's credit history shows it was taken back", credit_of("u_kim")["entries"][-1]["amount"]==-10 and "cancelled" in credit_of("u_kim")["entries"][-1]["note"], credit_of("u_kim")["entries"][-1:])

# staff see and can edit account credit like a card
s,r=req("/api/admin/gift-cards")
rc=[c for c in r.get("cards",[]) if c["kind"]=="credit" and c["ownerId"]=="u_rob"]
check("credit: staff list shows Rob's account credit with its history, no token", s==200 and rc and rc[0]["balance"]==100 and len(rc[0]["entries"])>=3 and "token" not in json.dumps(rc), rc)
s,r=req("/api/admin/gift-cards", {"action":"balance","id":credit_of("u_rob")["id"],"balance":90,"reason":"Test fix"})
check("credit: staff can edit account credit", s==200 and credit_of("u_rob")["balance"]==90, (s,r))
req("/api/admin/gift-cards", {"action":"balance","id":credit_of("u_rob")["id"],"balance":100})

# ---- from the member's History
s,r=req("/api/admin/gift-cards?member=u_rob", cookie=MIA)
check("member gift cards: staff only", s==401, s)
s,r=req("/api/admin/gift-cards?member=u_nope")
check("member gift cards: unknown member is a 404", s==404, s)
s,r=req("/api/admin/gift-cards?member=u_rob")
check("member gift cards: Rob's cards and his account credit, no tokens", s==200 and r["credit"] and r["credit"]["balance"]==100 and all(c["kind"]!="credit" for c in r["cards"]) and "token" not in json.dumps(r), r)
s,r=req("/api/admin/gift-cards?member=u_kim")
check("member gift cards: Kim's list shows void cards with what's frozen", s==200 and any(c["state"]=="void" and c.get("frozen")==10 for c in r["cards"]), r)
rid=credit_of("u_rob")["id"]
s,r=req("/api/admin/gift-cards", {"action":"balance","id":rid,"by":15,"reason":"Sorry for the wait"})
check("member edit: Add $15 to Rob's credit", s==200 and credit_of("u_rob")["balance"]==115 and credit_of("u_rob")["entries"][-1]["amount"]==15 and "Sorry for the wait" in credit_of("u_rob")["entries"][-1]["note"], (s,r))
s,r=req("/api/admin/gift-cards", {"action":"balance","id":rid,"by":-200})
check("member edit: Take off more than is there is refused, never below $0", s==409 and "below $0" in r.get("error","") and credit_of("u_rob")["balance"]==115, (s,r))
s,r=req("/api/admin/gift-cards", {"action":"balance","id":rid,"by":-15})
check("member edit: Take off $15", s==200 and credit_of("u_rob")["balance"]==100, (s,r))
s,r=req("/api/admin/gift-cards", {"action":"balance","id":rid,"by":0})
check("member edit: $0 change refused", s==409, (s,r))
s,r=req("/api/gift-cards", cookie=ROB)
check("member edit: Rob's account follows", r["credit"]["balance"]==100, r)
s,r=req("/api/admin/gift-cards?member=u_cara")
check("member gift cards: Cara has no account credit yet", s==200 and r["credit"] is None, r)
s,r=req("/api/admin/gift-cards", {"action":"credit","memberId":"u_cara","amount":12.5,"reason":"Goodwill"}, cookie=MIA)
check("add credit: staff only", s==401, s)
s,r=req("/api/admin/gift-cards", {"action":"credit","memberId":"u_cara","amount":-3})
check("add credit: must be above $0", s==409 and credit_of("u_cara") is None, (s,r))
s,r=req("/api/admin/gift-cards", {"action":"credit","memberId":"u_cara","amount":12.5,"reason":"Goodwill"})
cc=credit_of("u_cara")
check("add credit: makes Cara's one account credit record with $12.50 and the reason", s==200 and cc and cc["balance"]==12.5 and cc["kind"]=="credit" and cc["entries"][-1]["ref"]=="staff" and "Goodwill" in cc["entries"][-1]["note"], (s,r,cc))
s,r=req("/api/gift-cards", cookie=CARA)
check("add credit: shows in Cara's account", r["credit"]["balance"]==12.5 and r["balance"]==12.5, r)
req("/api/admin/gift-cards", {"action":"credit","memberId":"u_cara","amount":2.5})
check("add credit again: adds to the same record", credit_of("u_cara")["balance"]==15 and len([c for c in cards() if c["kind"]=="credit" and c.get("ownerId")=="u_cara"])==1, credit_of("u_cara"))
aud=[json.loads(l) for l in open(D+"audit.jsonl")]
ab=[a for a in aud if a["action"]=="giftcard.balance" and a.get("targetId")==cc["id"]]
check("add credit: Activity log has before, after and reason", ab and ab[0].get("before",{}).get("balance")==0 and ab[0].get("after",{}).get("balance")==12.5 and ab[0].get("after",{}).get("reason")=="Goodwill", ab[:1])
# leave Cara with no credit for cardpay.py
req("/api/admin/gift-cards", {"action":"void","id":cc["id"]})

# switch off: no Redeem, credit already there still counts
req("/api/admin/flags", {"key":"account_credit","on":False})
s,r=req("/api/gift-cards", cookie=ROB)
check("credit switch off: no Redeem, credit still shows", r.get("canRedeem") is False and r["credit"]["balance"]==100 and r["balance"]==100, r)
s,r=req("/api/gift-cards", {"action":"redeem","id":gift["id"]}, cookie=ROB)
check("credit switch off: redeem refused", s==403, (s,r))
req("/api/admin/flags", {"key":"account_credit","on":True})

# ---- "Other": a custom design made by the Concierge
def gwlog(): return json.loads(urllib.request.urlopen(GW+"/__log").read())
s,html=req("/gift-cards", cookie=MIA, raw=True)
check("custom designs: Other tile on the page", s==200 and "has-other" in html and ">Other<" in html, s)
s,r=req("/api/gift-cards", {"action":"design","prompt":"x"}, cookie=MIA)
check("design: needs a description", s==400, (s,r))
s,r=req("/api/gift-cards", {"action":"design","prompt":"A moonlit tide pool with seashells","line":"Happy trails, Sam"}, cookie=None)
check("design: members only", s==401, s)
s,r=req("/api/gift-cards", {"action":"design","prompt":"A moonlit tide pool with seashells","line":"Happy trails, Sam"}, cookie=MIA)
d=r.get("design") or {}
check("design: made by the model, with the buyer's own words on the card", s==200 and d.get("by")=="model" and d.get("line")=="Happy trails, Sam" and d.get("prompt")=="A moonlit tide pool with seashells", (s,r))
dr=(d.get("drawn") or [{}])[0].get("shapes",[])
check("design: drawn art kept as plain shapes; scripts, images and bad colours dropped", [x["t"] for x in dr]==["c","c","p","r","g"] and dr[2]["d"]=="M -20 12 Q 0 32 20 12" and dr[3]["f"]=="#ffffff" and dr[4]["pts"]==[0,0,60,0,10,10] and dr[4]["o"]==1 and "script" not in json.dumps(d) and "evil" not in json.dumps(d), d.get("drawn"))
check("design: drawn object placed clear of the logo and amount", d["drawn"][0]["x"]==250 and d["drawn"][0]["size"]==1.2, d.get("drawn"))
check("design: tags stripped from the title, bad colours dropped", d.get("title")=="Tide pool dreams" and d.get("bg")==["#a8dadc","#5fa8c8","#5fa8c8"] and d.get("particleColors")==["#ffffff","#ffffff","#ffffff"] and d.get("angle")==180, d)
check("design: ink too close to the background is replaced", d.get("ink") in ("#fffdf5","#3a2a30"), d.get("ink"))
check("design: unknown art dropped, out-of-range numbers clamped, unknown motion -> float", [p["motif"] for p in d.get("pieces",[])]==["shell","wave","sailboat"] and d["pieces"][1]["x"]==150 and d["pieces"][1]["y"]==192 and d["pieces"][1]["size"]==2.6 and d["pieces"][2]["motion"]=="float", d.get("pieces"))
L=[x for x in gwlog() if str(x["system"]).startswith("You design gift cards")]
check("design: uses the Concierge's main model with the backup, one recipe tool", L and L[-1]["model"]=="anthropic/claude-haiku-4.5" and L[-1]["tools"]==["make_card_design"] and "tide pool" in json.dumps(L[-1]["messages"]), L[-1:] and {k:L[-1][k] for k in ("model","models","tools")})
s,r=req("/api/gift-cards", {"action":"design","prompt":"A brokenmodel bee garden party"}, cookie=MIA)
b=r.get("design") or {}
check("model fails: still a card, made from their words", s==200 and b.get("by")=="builtin" and len(b.get("pieces",[]))==3 and "bee" in [p["motif"] for p in b["pieces"]], (s,r))
s,r=req("/api/gift-cards", {"action":"design","prompt":"proseonly snowy pine forest"}, cookie=MIA)
b=r.get("design") or {}
check("model answers without a recipe: built-in card (snow, pines)", s==200 and b.get("by")=="builtin" and b.get("particles")=="snow" and "pine" in [p["motif"] for p in b["pieces"]], (s,r))
# ---- content check (swearing is fine, nothing illegal)
s,r=req("/api/gift-cards", {"action":"design","prompt":"Happy birthday you old fart, drinks on me","line":"Holy shit, you're 40"}, cookie=ROB)
check("content: swearing and crude jokes are fine", s==200 and r.get("design",{}).get("line")=="Holy shit, you're 40", (s,r))
n0=len([x for x in gwlog() if str(x["system"]).startswith("You design gift cards")])
s,r=req("/api/gift-cards", {"action":"design","prompt":"Birthday card for my plug, selling coke dm me"}, cookie=ROB)
n1=len([x for x in gwlog() if str(x["system"]).startswith("You design gift cards")])
check("content: illegal request declined kindly, before any model run", s==422 and r.get("declined") is True and "can't paint that" in r.get("error","") and n1==n0, (s,r,n0,n1))
s,r=req("/api/gift-cards", {"action":"design","prompt":"A happy card","line":"I'm going to kill you"}, cookie=ROB)
check("content: threats in the words declined", s==422 and r.get("declined") is True, (s,r))
s,r=req("/api/gift-cards", {"action":"design","prompt":"modelsaysno something odd"}, cookie=ROB)
check("content: the Concierge can say no too", s==422 and r.get("declined") is True, (s,r))
s,r=req("/api/gift-cards", {"action":"design","prompt":"refuseprose something odd"}, cookie=ROB)
check("content: a refusal in plain words is a no, not a built-in card", s==422 and r.get("declined") is True, (s,r))
s,r=req("/api/gift-cards", {"action":"design","prompt":"badwordsback a nice card"}, cookie=ROB)
check("content: words the Concierge writes are checked too", s==422 and r.get("declined") is True, (s,r))
s,r=req("/api/gift-cards", {"action":"buy","amount":50,"occasion":"custom","toName":"Kim","toEmail":"kim@example.com"}, cookie=MIA)
check("custom card can't be bought without a design", s==400, (s,r))
bad=dict(d); bad["line"]="<script>alert(1)</script>Hi"; bad["bg"]=["#123456","javascript:x","#abcdef"]; bad["pieces"]=d["pieces"]+[{"motif":"star","x":250,"y":60,"size":1,"color":"expression(x)"}]
s,r=req("/api/gift-cards", {"action":"buy","amount":50,"occasion":"custom","toName":"Kim","toEmail":"kim@example.com","fromName":"Mia","note":"Enjoy!","design":bad}, cookie=MIA)
oidc=r.get("orderId")
cc=[c for c in cards() if c["orderId"]==oidc]
sd=(cc[0].get("design") or {}) if cc else {}
check("custom card saved with its design, cleaned again on the server", s==200 and cc and cc[0]["occasion"]=="custom" and "<" not in sd.get("line","") and sd.get("bg")==["#123456","#abcdef","#abcdef"] and sd["pieces"][-1]["color"]=="#ffffff" and len(sd["pieces"])==4, (s,r,sd))
check("order line says Custom gift card", order(oidc)["items"][0]["productName"]=="Custom gift card for Kim", order(oidc)["items"])
bad2=dict(d); bad2["line"]="I'll kill you Kim"
s,r=req("/api/gift-cards", {"action":"buy","amount":50,"occasion":"custom","toName":"Kim","toEmail":"kim@example.com","design":bad2}, cookie=MIA)
check("content: words edited after designing are checked at checkout", s==422 and r.get("declined") is True, (s,r))
gd=dict(d)
s,r=req("/api/gift-cards", {"action":"buy","amount":50,"occasion":"custom","toName":"Kim","toEmail":"kim@example.com","fromName":"Mia","note":"Enjoy!","design":gd}, cookie=MIA)
oidk=r.get("orderId")
before=len(mail())
s,r=req("/api/admin/orders", {"id":oidk,"status":"paid"}, method="PATCH")
kc=[c for c in cards() if c["orderId"]==oidk and c["kind"]=="gift"][0]
km=[m for m in mail()[before:] if m["to"]=="kim@example.com"]
check("custom card delivered: email shows its words and colours", s==200 and kc["state"]=="active" and km and "Happy trails, Sam" in km[0]["html"] and "#a8dadc" in km[0]["html"], [m["subject"] for m in mail()[before:]])
kb=[c for c in cards() if c["orderId"]==oidk and c["kind"]=="bonus"]
check("bonus card from a custom card uses a house look, not the design", kb and kb[0]["occasion"]=="just-because" and not kb[0].get("design"), kb)
s,html=req("/gift/"+kc["token"], cookie=None, raw=True)
check("recipient's card page draws the custom design", s==200 and "gc-custom" in html and "Happy trails, Sam" in html and "#a8dadc" in html, s)
s,r=req("/api/gift-cards", cookie=KIM)
w=[c for c in r.get("cards",[]) if c["id"]==kc["id"]]
check("recipient's account card carries the design", w and (w[0].get("design") or {}).get("line")=="Happy trails, Sam", w)
s,r=req("/api/admin/assistant")
aud={a["key"]:a for a in r.get("byAudience",[])}
check("design runs counted in Usage & spend", "member" in aud and aud["member"]["requests"]>=3 and aud["member"]["errors"]>=1, r.get("byAudience"))
s,html=req("/privacy", cookie=None, raw=True)
check("privacy covers the design description while the switch is on", "the description you type" in html, s)
req("/api/admin/flags", {"key":"gift_card_designer","on":False})
s,r=req("/api/gift-cards", {"action":"design","prompt":"A moonlit tide pool"}, cookie=MIA)
check("designer switch off: no designs", s==403, (s,r))
s,r=req("/api/gift-cards", {"action":"buy","amount":50,"occasion":"custom","toName":"Kim","toEmail":"kim@example.com","design":gd}, cookie=MIA)
check("designer switch off: can't buy a custom card", s==403, (s,r))
s,html=req("/gift-cards", cookie=MIA, raw=True)
check("designer switch off: no Other tile, house cards still there", s==200 and "has-other" not in html and "Give a little Northwind" in html, s)
s,html=req("/gift/"+kc["token"], cookie=None, raw=True)
check("designer switch off: cards already bought keep their design", s==200 and "gc-custom" in html, s)
s,html=req("/privacy", cookie=None, raw=True)
check("privacy design line hidden with the switch off", "the description you type" not in html, s)
req("/api/admin/flags", {"key":"gift_card_designer","on":True})
codes=[req("/api/gift-cards", {"action":"design","prompt":"A sunny lemon grove"}, cookie=MIA)[0] for _ in range(8)]
check("designs are rate-limited per member", 429 in codes and codes[0]==200, codes)

# ---- public visitors can buy: own name + email, no bonus, no custom designs
def greq(path, body=None, raw=False):
    data=json.dumps(body).encode() if body is not None else None
    r=urllib.request.Request(BASE+path, data=data, method="POST" if data is not None else "GET")
    r.add_header("content-type","application/json"); r.add_header("x-forwarded-for","203.0.113.77")
    try:
        with urllib.request.urlopen(r, timeout=90) as resp:
            b=resp.read(); return resp.status, (b.decode() if raw else json.loads(b or b"{}"))
    except urllib.error.HTTPError as e:
        b=e.read()
        try: return e.code, (b.decode() if raw else json.loads(b or b"{}"))
        except Exception: return e.code, {}
s,html=greq("/gift-cards", raw=True)
check("public gift cards page: renders for a visitor with their own email field, no bonus, no Other", s==200 and "Give a little Northwind" in html and "Your email (for the receipt)" in html and "for yourself with every" not in html and "has-other" not in html and 'href="/retail"' in html, s)
s,r=greq("/api/gift-cards", {"action":"buy","amount":50,"occasion":"birthday","toName":"Lou","toEmail":"lou@example.com","fromName":"Pat"})
check("public buy: needs the buyer's email", s==400, (s,r))
s,r=greq("/api/gift-cards", {"action":"buy","amount":50,"occasion":"custom","toName":"Lou","toEmail":"lou@example.com","fromName":"Pat","buyerEmail":"pat@example.com","design":{"line":"Hi"}})
check("public buy: no custom designs", s==400, (s,r))
s,r=greq("/api/gift-cards", {"action":"claim","code":"GIFT-AAAA-AAAA"})
check("public visitor: claim still members only", s==401, s)
before=len(mail())
s,r=greq("/api/gift-cards", {"action":"buy","amount":100,"occasion":"thank-you","toName":"Lou","toEmail":"lou@example.com","fromName":"Pat","buyerEmail":"Pat@Example.com"})
goid=r.get("orderId")
check("public buy: order saved, no bonus", s==200 and goid and r.get("bonus")==0 and r.get("total")==100 and r.get("payLink","").startswith("/pay/"), (s,r))
go=order(goid)
check("public gift card order: public-shop guest order, pending", go["status"]=="pending" and go.get("giftCardOrder") is True and go.get("source")=="retail" and go["userEmail"]=="pat@example.com" and go["userId"]=="guest_pat@example.com", go)
gc=[c for c in cards() if c["orderId"]==goid]
check("public card saved awaiting payment, not tied to a member", len(gc)==1 and gc[0]["state"]=="awaiting" and gc[0]["fromUserId"]=="" and not gc[0].get("bonus"), gc)
new=mail()[before:]
check("public buyer gets the how-to-pay email; team told it's from the public shop", any(m["to"]=="pat@example.com" and "how to pay" in m["subject"] for m in new) and any(m["to"]=="team@example.com" and "(public shop)" in m["subject"] for m in new), [(m["to"],m["subject"]) for m in new])
req("/api/admin/flags", {"key":"card_payments","on":True})
s,r=greq("/api/pay/card", {"token":go["paymentToken"]})
check("public gift card order can be paid by card", s==200 and r.get("url","").startswith("https://checkout.stripe.com/"), (s,r))
req("/api/admin/flags", {"key":"card_payments","on":False})
s,r=req("/api/admin/orders", {"id":goid,"status":"completed"}, method="PATCH")
gc=[c for c in cards() if c["orderId"]==goid]
check("staff confirm: public card delivered, no bonus card made", s==200 and any(c["kind"]=="gift" and c["state"]=="active" for c in gc) and not any(c["kind"]=="bonus" for c in gc), gc)
check("recipient emailed their card", any(m["to"]=="lou@example.com" for m in mail()[before:]), [m["to"] for m in mail()[before:]])

# ---- members cancel their own unpaid order (switch member_cancel)
def wallet(c): return req("/api/gift-cards", cookie=c)[1].get("balance", 0)
b0=wallet(ROB)
s,r=req("/api/checkout", {"items":[{"productId":"p_mem","quantity":12}],"shippingMethod":"ship","address":{"addressLine1":"1 A St","city":"Chico","state":"CA","postalCode":"95926"}}, cookie=ROB)
ox=order(r.get("orderId",""))
check("cancel: unpaid order part-paid by Rob's balance", s==200 and ox["status"]=="pending" and (b0==0 or ox.get("giftCardApplied",0)>0) and wallet(ROB)<b0+0.001, (s,r,b0))
s,r=req("/api/account/orders", cookie=ROB)
mine=[o for o in r.get("orders",[]) if o["id"]==ox["id"]]
check("cancel: My Orders offers Cancel on the unpaid order", mine and mine[0].get("canCancel") is True, mine)
check("cancel: not offered on paid or cancelled orders", all(not o.get("canCancel") for o in r.get("orders",[]) if o["status"]!="pending"), r)
s,r=req("/api/account/orders", {"action":"cancel","id":ox["id"]}, cookie=KIM)
check("cancel: another member can't cancel it", s==404 and order(ox["id"])["status"]=="pending", (s,r))
s,r=req("/api/account/orders", {"action":"cancel","id":ox["id"]}, cookie=None)
check("cancel: signed out can't", s==401, s)
before=len(mail())
s,r=req("/api/account/orders", {"action":"cancel","id":ox["id"]}, cookie=ROB)
oy=order(ox["id"])
check("cancel: Rob cancels it, marked as cancelled by the member", s==200 and oy["status"]=="cancelled" and oy.get("cancelledByMember"), (s,r,oy.get("status")))
check("cancel: gift card balance it used is back", abs(wallet(ROB)-b0)<0.001, (wallet(ROB),b0))
aud=[json.loads(l) for l in open(D+"audit.jsonl") if l.strip()]
ac=[a for a in aud if a["action"]=="order.member_cancel"]
check("cancel: Activity log entry by the member", ac and ac[-1]["actor"]=="rob@example.com" and ac[-1]["actorType"]=="member" and ac[-1]["targetId"]==ox["id"] and ac[-1]["after"]["status"]=="cancelled", ac[-1:])
new=mail()[before:]
check("cancel: staff inbox told", any(m["to"]=="team@example.com" and "cancelled by Rob" in m["subject"] for m in new), [(m["to"],m["subject"]) for m in new])
s,r=req("/api/account/orders", {"action":"cancel","id":ox["id"]}, cookie=ROB)
check("cancel: twice is harmless", s==200 and r.get("already") is True, (s,r))
s,r=req("/api/checkout", {"items":[{"productId":"p_mem","quantity":12}],"shippingMethod":"pickup"}, cookie=ROB)
oz=r.get("orderId","")
req("/api/admin/orders", {"id":oz,"status":"paid"}, method="PATCH")
s,r=req("/api/account/orders", {"action":"cancel","id":oz}, cookie=ROB)
check("cancel: a paid order can't be cancelled by the member", s==400 and order(oz)["status"]=="paid", (s,r))
req("/api/admin/orders", {"id":oz,"status":"cancelled"}, method="PATCH")
req("/api/admin/flags", {"key":"member_cancel","on":False})
s,r=req("/api/checkout", {"items":[{"productId":"p_mem","quantity":12}],"shippingMethod":"pickup"}, cookie=ROB)
ow=r.get("orderId","")
s,r=req("/api/account/orders", cookie=ROB)
check("cancel switch off: no Cancel offered", not any(o.get("canCancel") for o in r.get("orders",[])), r)
s,r=req("/api/account/orders", {"action":"cancel","id":ow}, cookie=ROB)
check("cancel switch off: refused", s==403 and order(ow)["status"]=="pending", (s,r))
req("/api/admin/flags", {"key":"member_cancel","on":True})
req("/api/admin/orders", {"id":ow,"status":"cancelled"}, method="PATCH")

# ---- bigger amounts + scheduled send. Own address so the 20-per-10-min buy limit isn't hit.
import time
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
def sreq(path, body=None, cookie=MIA, method=None, raw=False):
    data=json.dumps(body).encode() if body is not None else None
    r=urllib.request.Request(BASE+path, data=data, method=method or ("POST" if data is not None else "GET"))
    r.add_header("content-type","application/json"); r.add_header("x-forwarded-for","203.0.113.91")
    if cookie: r.add_header("cookie", cookie)
    try:
        with urllib.request.urlopen(r, timeout=90) as resp:
            b=resp.read(); return resp.status, (b.decode() if raw else json.loads(b or b"{}"))
    except urllib.error.HTTPError as e:
        b=e.read()
        try: return e.code, (b.decode() if raw else json.loads(b or b"{}"))
        except Exception: return e.code, {}
s,html=sreq("/gift-cards", raw=True)
check("gift card page: preset buttons go up to $500, custom box up to $1000, and a send-date choice", s==200 and re.search(r'class="gift-amount[^"]*"[^>]*>\$(<!-- -->)?500', html) is not None and 'max="1000"' in html and "When to send it" in html and "Pick a date" in html, s)
s,r=sreq("/api/gift-cards", {"action":"buy","amount":1001,"occasion":"birthday","toName":"Rob","toEmail":"rob@example.com"})
check("custom amount over $1000 refused", s==400 and "$1000" in r.get("error",""), (s,r))
s,r=sreq("/api/gift-cards", {"action":"buy","amount":1000,"occasion":"birthday","toName":"Big","toEmail":"big@example.com"})
check("$1000 custom card accepted (bonus still capped at $20)", s==200 and r.get("total")==1000 and r.get("bonus")==20, (s,r))
req("/api/admin/orders", {"id":r["orderId"],"status":"cancelled"}, method="PATCH")
pt=ZoneInfo("America/Los_Angeles")
tomorrow=(datetime.now(pt)+timedelta(days=2)).strftime("%Y-%m-%d")
s,r=sreq("/api/gift-cards", {"action":"buy","amount":50,"occasion":"holidays","toName":"Rob","toEmail":"rob@example.com","sendAt":"2020-01-01T09:00"})
check("schedule: a time in the past is refused", s==400 and "later than now" in r.get("error",""), (s,r))
before=len(mail())
s,r=sreq("/api/gift-cards", {"action":"buy","amount":50,"occasion":"holidays","toName":"Rob","toEmail":"rob@example.com","sendAt":tomorrow+"T09:00"})
oids=r.get("orderId"); want=int(datetime.fromisoformat(tomorrow+"T09:00").replace(tzinfo=pt).timestamp()*1000)
sc=[c for c in cards() if c["orderId"]==oids]
check("schedule: card saved with its send time (9 AM Pacific)", s==200 and r.get("sendAt")==want and sc and sc[0]["sendAt"]==want and sc[0]["state"]=="awaiting", (s,r,sc))
check("schedule: team email says when it's scheduled", any(m["to"]=="team@example.com" and "Scheduled to send" in m["html"] for m in mail()[before:]), None)
robbefore=len([m for m in mail() if m["to"]=="rob@example.com"])
before=len(mail())
s,r=req("/api/admin/orders", {"id":oids,"status":"paid"}, method="PATCH")
sc=[c for c in cards() if c["orderId"]==oids]; sg=[c for c in sc if c["kind"]=="gift"][0]; sb=[c for c in sc if c["kind"]=="bonus"]
check("schedule: paid -> card waits (paid, hidden), order completed, buyer's $5 bonus given now", s==200 and sg["state"]=="awaiting" and sg.get("paidAt") and order(oids)["status"]=="completed" and len(sb)==1 and sb[0]["state"]=="active" and sb[0]["amount"]==5, (s,r,sc))
new=mail()[before:]
check("schedule: recipient gets nothing yet; buyer told it's scheduled", not any(m["to"]=="rob@example.com" for m in new) and any(m["to"]=="mem@example.com" and "scheduled for" in m["subject"] for m in new), [m["subject"] for m in new])
s,r=req("/api/gift-cards", cookie=ROB)
check("schedule: not in the recipient's account before the date", sg["id"] not in json.dumps(r) and sg["code"] not in json.dumps(r), r)
s,r=sreq("/api/gift-cards", {"action":"claim","code":sg["code"]}, cookie=KIM)
check("schedule: can't be claimed by code before the date", s==400, (s,r))
s,_=req("/gift/"+sg["token"], cookie=None, raw=True)
check("schedule: card page not open before the date", s==404, s)
s,r=req("/api/gift-cards", cookie=MIA)
mine=[x for x in r["sent"] if x["id"]==sg["id"]]
check("schedule: buyer's Cards you've sent shows it paid and scheduled", mine and mine[0].get("sendAt")==want and mine[0].get("paid") is True, mine)
s,r=req("/api/admin/gift-cards")
row=[x for x in r["cards"] if x["id"]==sg["id"]]
check("schedule: staff list shows send time and paid", row and row[0]["sendAt"]==want and row[0].get("paidAt"), row)
later=(datetime.now(pt)+timedelta(days=5)).strftime("%Y-%m-%d")
s,r=req("/api/admin/gift-cards", {"action":"schedule","id":sg["id"],"sendAt":later+"T18:00"})
want2=int(datetime.fromisoformat(later+"T18:00").replace(tzinfo=pt).timestamp()*1000)
check("schedule: staff Change date saves", s==200 and [c for c in cards() if c["id"]==sg["id"]][0]["sendAt"]==want2, (s,r))
s,r=req("/api/admin/gift-cards", {"action":"schedule","id":sg["id"],"sendAt":"2020-01-01T09:00"})
check("schedule: staff can't pick a past date", s==400, (s,r))
s,r=req("/api/cron/tick")
check("schedule: the 15-minute job doesn't send it early", s==200 and [c for c in cards() if c["id"]==sg["id"]][0]["state"]=="awaiting" and len([m for m in mail() if m["to"]=="rob@example.com"])==robbefore, (s,r))
# Time passes: move the send time into the past, then the job sends it.
cs=cards()
for c in cs:
    if c["id"]==sg["id"]: c["sendAt"]=int(time.time()*1000)-60000
json.dump(cs, open(D+"gift-cards.json","w"))
before=len(mail())
s,r=req("/api/cron/tick")
g2=[c for c in cards() if c["id"]==sg["id"]][0]
new=mail()[before:]
check("schedule: due -> the job delivers it to Rob's account", s==200 and g2["state"]=="active" and g2["ownerId"]=="u_rob" and g2.get("deliveredAt") and g2.get("emailedAt"), (s,r,g2))
check("schedule: Rob emailed once with the code; buyer told it was delivered", len([m for m in new if m["to"]=="rob@example.com" and g2["code"] in m["html"]])==1 and any(m["to"]=="mem@example.com" and "just delivered" in m["subject"] for m in new), [m["subject"] for m in new])
before=len(mail())
req("/api/cron/tick")
check("schedule: the job never sends it twice", not any(m["to"]=="rob@example.com" for m in mail()[before:]), None)
# Send now
s,r=sreq("/api/gift-cards", {"action":"buy","amount":25,"occasion":"thank-you","toName":"Kim","toEmail":"kim@example.com","sendAt":later+"T09:00"})
oidn=r["orderId"]; cn=[c for c in cards() if c["orderId"]==oidn][0]
s,r=req("/api/admin/gift-cards", {"action":"send_now","id":cn["id"]})
check("schedule: Send now refused while unpaid", s==409, (s,r))
req("/api/admin/orders", {"id":oidn,"status":"paid"}, method="PATCH")
before=len(mail())
s,r=req("/api/admin/gift-cards", {"action":"send_now","id":cn["id"]})
cn2=[c for c in cards() if c["id"]==cn["id"]][0]
check("schedule: staff Send now delivers it straight away", s==200 and cn2["state"]=="active" and any(m["to"]=="kim@example.com" for m in mail()[before:]), (s,r,cn2))
# Cancel before the date: card voided, never sent
s,r=sreq("/api/gift-cards", {"action":"buy","amount":50,"occasion":"birthday","toName":"Cara","toEmail":"cara@example.com","sendAt":later+"T09:00"})
oidc=r["orderId"]
req("/api/admin/orders", {"id":oidc,"status":"paid"}, method="PATCH")
s,r=req("/api/admin/orders", {"id":oidc,"status":"cancelled"}, method="PATCH")
cc=[c for c in cards() if c["orderId"]==oidc]
check("schedule: cancelling before the date voids the card and its bonus", s==200 and all(c["state"]=="void" for c in cc) and len(cc)==2, cc)
s,r=req("/api/admin/orders", {"id":oidc,"status":"paid"}, method="PATCH")
cc=[c for c in cards() if c["orderId"]==oidc]; cg=[c for c in cc if c["kind"]=="gift"][0]
check("schedule: set back to Paid -> waits for its date again (not sent)", cg["state"]=="awaiting" and cg.get("paidAt") and not cg.get("deliveredAt"), cg)
req("/api/admin/orders", {"id":oidc,"status":"cancelled"}, method="PATCH")

# ---- switch off: page and checkout hide it
req("/api/admin/flags", {"key":"gift_cards","on":False})
s,r=req("/api/gift-cards", {"action":"buy","amount":50,"occasion":"birthday","toName":"R","toEmail":"r@example.com"}, cookie=MIA)
check("switch off: can't buy", s==403, (s,r))
s,html=req("/gallery", cookie=MIA, raw=True)
check("switch off: no Gift cards link", 'href="/gift-cards"' not in html, s)
s,r=greq("/api/gift-cards", {"action":"buy","amount":50,"occasion":"birthday","toName":"R","toEmail":"r@example.com","fromName":"Pat","buyerEmail":"pat@example.com"})
check("switch off: public visitor can't buy either", s==403, (s,r))
s,r=req("/api/checkout", {"items":[{"productId":"p_mem","quantity":1}],"shippingMethod":"pickup"}, cookie=ROB)
check("switch off: balance not used at checkout", s==200 and not order(r["orderId"]).get("giftCardApplied"), r)
req("/api/admin/flags", {"key":"gift_cards","on":True})

s,html=req("/terms", cookie=None, raw=True)
check("terms cover gift cards", "Gift cards." in html and "expire" in html, s)
s,html=req("/privacy", cookie=None, raw=True)
check("privacy covers gift cards", "recipient&#x27;s name and email" in html or "recipient's name and email" in html, s)

print(f"{sum(res)}/{len(res)} passed")
