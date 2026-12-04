"""Reconcile a prospective ANT journal with the public trade tape. No order API access."""
import bisect
import collections
import json
import hashlib
import statistics
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path


def fetch_trades(lo, hi):
    params = urllib.parse.urlencode(dict(market="ANT-USD", **{"from": lo, "to": hi}, limit=500))
    for attempt in range(3):
        try:
            with urllib.request.urlopen("https://api.arcus.xyz/v1/trades?" + params, timeout=20) as r:
                rows = json.load(r)["trades"]
            break
        except OSError:
            if attempt == 2:
                raise
            time.sleep(1 + attempt)
    if len(rows) >= 500:
        if lo == hi:
            raise ValueError("Cannot resolve all trades at one timestamp")
        mid = (lo + hi) // 2
        return fetch_trades(lo, mid) + fetch_trades(mid + 1, hi)
    if any(not lo <= row["timestamp"] <= hi for row in rows):
        raise ValueError("Unexpected tape range")
    return rows


def profile(values):
    if not values:
        return None
    return dict(n=len(values), mean=statistics.mean(values), median=statistics.median(values),
                minimum=min(values), maximum=max(values))


def audit(journal):
    groups = collections.defaultdict(list)
    quotes = collections.defaultdict(list)
    with journal.open() as source:
        for line in source:
            event = json.loads(line)
            if event["type"] == "book":
                q = event["q"]
                quotes[q["venue"]].append(q)
            else:
                groups[event["type"]].append(event)
    start, = groups["start"]
    end, = groups["end"]
    tape = sorted(fetch_trades(start["time"] * 1000, end["end"] * 1000), key=lambda t:t["timestamp"])
    if len({t["tradeId"] for t in tape}) != len(tape):
        raise ValueError("Duplicate tape IDs")
    journal.with_suffix(".tape.json").write_text(json.dumps(tape))
    tape_by_id = {t["tradeId"]:t for t in tape}
    wallet = [x["f"] for x in groups["wallet"]]
    makers = [f for f in wallet if f["role"] == "MAKER" and f["tradeId"] in tape_by_id
              and tape_by_id[f["tradeId"]]["makerOrderId"] == f["orderId"]]
    arc = quotes["Arcus"]
    arc_times = [q["receivedAtMs"] for q in arc]
    def net_exit(side, entry, when):
        at = when + start["holdMs"] + start["exitDelayMs"]
        i = bisect.bisect_right(arc_times, at) - 1
        if i < 0 or at > end["end"]:
            return None
        q = arc[i]
        if not q["valid"] or at-q["receivedAtMs"]>200 or not 0<=at-q["eventUs"]/1000<=500:
            return None
        buy = side == "BUY"
        size,px=(q["bidSize"],q["bid"]) if buy else (q["askSize"],q["ask"])
        if size < 1:
            return None
        return (1 if buy else -1)*(px-entry)/entry*10000-start["maker"]-start["taker"]*px/entry
    def reconcile(clock_offset_ms):
        orders=[]
        for post in groups["post"]:
            side,px=post["side"],post["px"]
            volume=0
            result=dict(post, touched=False,filled=False,netBp=None)
            for trade in tape:
                if not post["arrival"]*1000<trade["timestamp"]+clock_offset_ms*1000<post["expiry"]*1000 or trade["side"]==side:
                    continue
                difference=(float(trade["price"])-px)*(1 if side=="BUY" else -1)
                if difference>0:
                    continue
                result["touched"]=True
                if difference==0:
                    volume+=float(trade["size"])
                    if post["ahead"] is None or volume<post["ahead"]+1:
                        continue
                result.update(filled=True,trade=trade["tradeId"],netBp=net_exit(side,px,trade["timestamp"]/1000+clock_offset_ms))
                break
            orders.append(result)
        return orders
    orders=reconcile(0)
    wallet_marks=[net_exit(f["side"],float(f["price"]),f["createdAt"]/1000) for f in makers]
    wallet_marks=[v for v in wallet_marks if v is not None]
    return dict(journalSha256=hashlib.sha256(journal.read_bytes()).hexdigest(),tapeSha256=hashlib.sha256(journal.with_suffix(".tape.json").read_bytes()).hexdigest(),start=start["time"],end=end["end"],makerBp=start["maker"],takerBp=start["taker"],
        packets={v:len(qs) for v,qs in quotes.items()},feedEvents=groups["feed"],pollErrors=len(groups["pollError"]),
        tapeTrades=len(tape),tapeWalletMakerFills=sum(t["makerAddress"].lower()==start["wallet"].lower() for t in tape),walletFills=len(wallet),walletMakerFills=sum(f["role"]=="MAKER" for f in wallet),
        matchedWalletMakerFills=len(makers),walletHypotheticalNetBp=profile(wallet_marks),
        signals=len(groups["signal"]),postOnlyRejected=len(groups["reject"]),posted=len(orders),
        touched=sum(o["touched"] for o in orders),qualifiedFills=sum(o["filled"] for o in orders),
        netBp=profile([o["netBp"] for o in orders if o["netBp"] is not None]),
        walletSameSideInWindow=sum(any(o["side"]==f["side"] and o["arrival"]*1000<f["createdAt"]<o["expiry"]*1000 for o in orders) for f in makers),
        decisionToVirtualPostMs=profile([o["arrival"]-o["decision"] for o in orders]),
        exchangeToReceiverMs={v:profile([q["receivedAtMs"]-q["eventUs"]/1000 for q in qs]) for v,qs in quotes.items()},
        clockSensitivity={str(ms):sum(o["filled"] for o in reconcile(ms)) for ms in [-50,0,50]},
        observedWalletEntryBp=profile([float(f["fee"])/float(f["size"])/float(f["price"])*10000 for f in makers]),
        orders=orders)


if __name__ == "__main__":
    journal = Path(sys.argv[1])
    result = audit(journal)
    journal.with_suffix(".result.json").write_text(json.dumps(result, indent=2))
    print(json.dumps({k:v for k,v in result.items() if k not in ("orders","feedEvents","exchangeToReceiverMs")},indent=2))
