import hmac, json, os, re, time, uuid
from decimal import Decimal
import boto3
from boto3.dynamodb.conditions import Attr
from botocore.exceptions import ClientError

table = boto3.resource("dynamodb").Table(os.environ["TABLE"])
ADMIN_KEY = os.environ.get("ADMIN_KEY", "")
STATUSES = {"OPEN", "CLAIMED", "DELIVERED"}
REQ = {"id": ""}

CORS = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "content-type,x-admin-key",
    "Access-Control-Allow-Methods": "GET,POST,PUT,DELETE,OPTIONS",
}

EV_SET = "events = list_append(if_not_exists(events, :empty), :ev)"


def _num(o):
    if isinstance(o, Decimal):
        return int(o) if o == int(o) else float(o)
    raise TypeError


def resp(code, body):
    return {"statusCode": code,
            "headers": {"Content-Type": "application/json", **CORS},
            "body": json.dumps(body, default=_num)}


def log(event, **kw):
    print(json.dumps({"event": event, "requestId": REQ["id"], **kw}, default=_num))


def now():
    return int(time.time())


def ev(text):
    return {"t": now(), "e": text}


def norm(s):
    return str(s or "").strip().lower()


# ---------- validation ----------

def clean_text(v, field, lo=2, hi=60):
    s = re.sub(r"\s+", " ", str(v or "")).strip()
    if not (lo <= len(s) <= hi):
        raise ValueError(f"{field} must be {lo} to {hi} characters")
    if len({c for c in s.lower() if c.isalnum()}) < 3:
        raise ValueError(f"{field} doesn't look right")
    return s


def vol(b):
    who = str(b.get("volunteer") or "").strip()[:40]
    if not who:
        raise ValueError("Enter your name first")
    return who


# ---------- shelter accounting ----------

def credit_shelter(rid, delta):
    """Add (or remove) delivered quantity on a shelter need, clamped to [0, qty]."""
    for _ in range(5):
        req = table.get_item(Key={"id": rid}).get("Item")
        if not req or req.get("type") != "REQUEST":
            return None
        cur = int(req.get("received", 0))
        new = max(0, min(int(req["qty"]), cur + delta))
        if new == cur:
            return req
        try:
            table.update_item(
                Key={"id": rid},
                UpdateExpression="SET received = :n",
                ConditionExpression="attribute_not_exists(received) OR received = :c",
                ExpressionAttributeValues={":n": new, ":c": cur},
            )
            log("shelter_credit", request=rid, delta=delta, received=new)
            return req
        except ClientError as e:
            if e.response["Error"]["Code"] != "ConditionalCheckFailedException":
                raise
    log("shelter_credit_failed", request=rid, delta=delta)
    return None


def check_destination(bundle, did):
    d = table.get_item(Key={"id": did}).get("Item")
    if not d or d.get("type") != "REQUEST":
        return None, resp(404, {"error": "That shelter need no longer exists"})
    if norm(d.get("item")) != norm(bundle.get("item")):
        return None, resp(400, {"error": "That shelter doesn't need this item"})
    if int(d.get("received", 0)) >= int(d["qty"]):
        return None, resp(409, {"error": f"{d['place']} has already received everything it asked for"})
    return d, None


# ---------- public ----------

def list_items(kind):
    items = table.scan(FilterExpression=Attr("type").eq(kind))["Items"]
    return sorted(items, key=lambda i: i["createdAt"], reverse=True)


def create(kind, b):
    place = clean_text(b.get("point") or b.get("shelter"), "Place")
    item = clean_text(b.get("item"), "Item", 2, 30)
    item = item[0].upper() + item[1:].lower()
    qty = int(b["qty"])
    if not 1 <= qty <= 1000:
        raise ValueError("Quantity must be between 1 and 1000")
    row = {"id": str(uuid.uuid4()), "type": kind, "createdAt": now(),
           "place": place, "item": item, "qty": qty}
    if kind == "BUNDLE":
        row["status"] = "OPEN"
        row["events"] = [ev(f"Added at {place}")]
    else:
        row["received"] = 0
    table.put_item(Item=row)
    log("created", kind=kind, id=row["id"], item=item, qty=qty)
    return row


def claim(bid, b):
    who = vol(b)
    bundle = table.get_item(Key={"id": bid}).get("Item")
    if not bundle or bundle.get("type") != "BUNDLE":
        return resp(404, {"error": "Bundle not found"})
    if bundle.get("status") != "OPEN":
        log("claim_conflict", bundle=bid, volunteer=who)
        return resp(409, {"error": "Already claimed by someone else"})

    expr = "SET #s = :c, claimedBy = :v, claimedAt = :t, " + EV_SET
    vals = {":c": "CLAIMED", ":o": "OPEN", ":v": who, ":t": now(), ":empty": []}
    note = f"Claimed by {who}"
    did = b.get("destinationId")
    if did:
        d, err = check_destination(bundle, did)
        if err:
            return err
        expr += ", destId = :di, destPlace = :dp, destQty = :dq"
        vals.update({":di": d["id"], ":dp": d["place"], ":dq": d["qty"]})
        note += f", delivering to {d['place']}"
    vals[":ev"] = [ev(note)]
    try:
        r = table.update_item(
            Key={"id": bid},
            UpdateExpression=expr,
            ConditionExpression="attribute_exists(id) AND #s = :o",
            ExpressionAttributeNames={"#s": "status"},
            ExpressionAttributeValues=vals,
            ReturnValues="ALL_NEW")
        log("claim_ok", bundle=bid, volunteer=who, destination=did)
        return resp(200, r["Attributes"])
    except ClientError as e:
        if e.response["Error"]["Code"] == "ConditionalCheckFailedException":
            log("claim_conflict", bundle=bid, volunteer=who)
            return resp(409, {"error": "Already claimed by someone else"})
        raise


def redirect(bid, b):
    who = vol(b)
    did = b.get("destinationId")
    if not did:
        return resp(400, {"error": "Pick a destination"})
    bundle = table.get_item(Key={"id": bid}).get("Item")
    if not bundle or bundle.get("type") != "BUNDLE":
        return resp(404, {"error": "Bundle not found"})
    d, err = check_destination(bundle, did)
    if err:
        return err
    old = bundle.get("destPlace")
    if bundle.get("destId") == did:
        note = f"Confirmed destination {d['place']}"
    else:
        note = f"Redirected from {old or 'no destination'} to {d['place']}"
    try:
        r = table.update_item(
            Key={"id": bid},
            UpdateExpression="SET destId = :di, destPlace = :dp, destQty = :dq, " + EV_SET,
            ConditionExpression="#s = :c AND claimedBy = :v",
            ExpressionAttributeNames={"#s": "status"},
            ExpressionAttributeValues={":di": d["id"], ":dp": d["place"], ":dq": d["qty"],
                                       ":c": "CLAIMED", ":v": who,
                                       ":empty": [], ":ev": [ev(note)]},
            ReturnValues="ALL_NEW")
        log("redirect_ok", bundle=bid, volunteer=who, destination=did)
        return resp(200, r["Attributes"])
    except ClientError as e:
        if e.response["Error"]["Code"] == "ConditionalCheckFailedException":
            return resp(409, {"error": "Only the volunteer who claimed it can change the destination"})
        raise


def deliver(bid, b):
    who = vol(b)
    bundle = table.get_item(Key={"id": bid}).get("Item")
    if not bundle or bundle.get("type") != "BUNDLE":
        return resp(404, {"error": "Bundle not found"})
    note = f"Delivered to {bundle['destPlace']}" if bundle.get("destPlace") else "Marked delivered"
    try:
        r = table.update_item(
            Key={"id": bid},
            UpdateExpression="SET #s = :d, deliveredAt = :t, " + EV_SET,
            ConditionExpression="#s = :c AND claimedBy = :v",
            ExpressionAttributeNames={"#s": "status"},
            ExpressionAttributeValues={":d": "DELIVERED", ":c": "CLAIMED", ":v": who,
                                       ":t": now(), ":empty": [], ":ev": [ev(note)]},
            ReturnValues="ALL_NEW")
    except ClientError as e:
        if e.response["Error"]["Code"] == "ConditionalCheckFailedException":
            return resp(409, {"error": "Only the volunteer who claimed it can mark it delivered"})
        raise
    item = r["Attributes"]
    if item.get("destId"):
        credit_shelter(item["destId"], int(item["qty"]))
    log("deliver_ok", bundle=bid, volunteer=who, destination=item.get("destId"))
    return resp(200, item)


# ---------- admin ----------

def is_admin(event):
    key = (event.get("headers") or {}).get("x-admin-key", "")
    return bool(ADMIN_KEY) and hmac.compare_digest(key.encode(), ADMIN_KEY.encode())


def admin_update(iid, b):
    cur = table.get_item(Key={"id": iid}).get("Item")
    if not cur:
        return resp(404, {"error": "Item not found"})
    sets, removes, names, vals = [], [], {}, {}
    for f in ("place", "item"):
        if f in b:
            v = str(b[f]).strip()
            if not v:
                return resp(400, {"error": f"{f} can't be empty"})
            sets.append(f"#{f} = :{f}")
            names[f"#{f}"] = f
            vals[f":{f}"] = v
    if "qty" in b:
        q = int(b["qty"])
        if q < 1:
            return resp(400, {"error": "Quantity must be at least 1"})
        sets.append("#qty = :qty")
        names["#qty"] = "qty"
        vals[":qty"] = q
    if "status" in b:
        st = b["status"]
        if cur["type"] != "BUNDLE" or st not in STATUSES:
            return resp(400, {"error": "Invalid status"})
        sets.append("#s = :s")
        names["#s"] = "status"
        vals[":s"] = st
        if st == "OPEN":
            removes += ["claimedBy", "claimedAt", "destId", "destPlace", "destQty", "deliveredAt"]
            text = "Released by admin"
        elif st == "CLAIMED":
            who = str(b.get("claimedBy") or cur.get("claimedBy") or "").strip()
            if not who:
                return resp(400, {"error": "Enter the volunteer's name for a claimed bundle"})
            sets += ["claimedBy = :who", "claimedAt = :now"]
            vals[":who"] = who
            vals[":now"] = now()
            removes.append("deliveredAt")
            text = f"Claimed by {who} (set by admin)"
        else:
            sets.append("deliveredAt = :now")
            vals[":now"] = now()
            text = "Marked delivered by admin"
        sets.append(EV_SET)
        vals[":empty"] = []
        vals[":ev"] = [ev(text)]
    if not sets and not removes:
        return resp(400, {"error": "Nothing to update"})
    expr = ""
    if sets:
        expr += "SET " + ", ".join(sets)
    if removes:
        expr += " REMOVE " + ", ".join(removes)
    kw = {"Key": {"id": iid}, "UpdateExpression": expr, "ReturnValues": "ALL_NEW"}
    if names:
        kw["ExpressionAttributeNames"] = names
    if vals:
        kw["ExpressionAttributeValues"] = vals
    updated = table.update_item(**kw)["Attributes"]

    if "status" in b and cur["type"] == "BUNDLE" and cur.get("destId"):
        was, st = cur.get("status"), b["status"]
        if was != "DELIVERED" and st == "DELIVERED":
            credit_shelter(cur["destId"], int(updated["qty"]))
        elif was == "DELIVERED" and st != "DELIVERED":
            credit_shelter(cur["destId"], -int(cur["qty"]))
    log("admin_update", item=iid, fields=sorted(b.keys()))
    return resp(200, updated)


def admin_delete(iid):
    try:
        table.delete_item(Key={"id": iid}, ConditionExpression="attribute_exists(id)")
        log("admin_delete", item=iid)
        return resp(200, {"deleted": 1})
    except ClientError as e:
        if e.response["Error"]["Code"] == "ConditionalCheckFailedException":
            return resp(404, {"error": "Item not found"})
        raise


def admin_clear(scope):
    filters = {"delivered": Attr("status").eq("DELIVERED"),
               "requests": Attr("type").eq("REQUEST"),
               "all": None}
    if scope not in filters:
        return resp(400, {"error": "Unknown scope"})
    kw = {"ProjectionExpression": "id"}
    if filters[scope] is not None:
        kw["FilterExpression"] = filters[scope]
    n = 0
    while True:
        page = table.scan(**kw)
        with table.batch_writer() as w:
            for it in page["Items"]:
                w.delete_item(Key={"id": it["id"]})
                n += 1
        if "LastEvaluatedKey" not in page:
            break
        kw["ExclusiveStartKey"] = page["LastEvaluatedKey"]
    log("admin_clear", scope=scope, deleted=n)
    return resp(200, {"deleted": n})


# ---------- router ----------

def handler(event, ctx):
    REQ["id"] = getattr(ctx, "aws_request_id", "")
    m = event["requestContext"]["http"]["method"]
    if m == "OPTIONS":
        return {"statusCode": 204, "headers": CORS, "body": ""}

    parts = [p for p in event["rawPath"].split("/") if p]
    try:
        body = json.loads(event.get("body") or "{}")
    except ValueError:
        return resp(400, {"error": "Invalid JSON"})

    try:
        if parts and parts[0] == "admin":
            if not is_admin(event):
                log("admin_denied", path=event["rawPath"])
                return resp(401, {"error": "Wrong or missing admin key"})
            if parts == ["admin", "check"] and m == "GET":
                return resp(200, {"ok": True})
            if len(parts) == 3 and parts[1] == "items" and m == "PUT":
                return admin_update(parts[2], body)
            if len(parts) == 3 and parts[1] == "items" and m == "DELETE":
                return admin_delete(parts[2])
            if parts == ["admin", "clear"] and m == "POST":
                return admin_clear(body.get("scope"))
            return resp(404, {"error": "Not found"})

        if parts == ["bundles"] and m == "GET":
            return resp(200, list_items("BUNDLE"))
        if parts == ["bundles"] and m == "POST":
            return resp(201, create("BUNDLE", body))
        if parts == ["requests"] and m == "GET":
            return resp(200, list_items("REQUEST"))
        if parts == ["requests"] and m == "POST":
            return resp(201, create("REQUEST", body))
        if len(parts) == 3 and parts[0] == "bundles" and m == "POST":
            if parts[2] == "claim":
                return claim(parts[1], body)
            if parts[2] == "redirect":
                return redirect(parts[1], body)
            if parts[2] == "deliver":
                return deliver(parts[1], body)
        return resp(404, {"error": "Not found"})
    except (KeyError, ValueError, TypeError) as e:
        return resp(400, {"error": f"Bad request: {e}"})
    except Exception as e:
        log("error", error=str(e), path=event.get("rawPath"))
        return resp(500, {"error": "Something went wrong", "requestId": REQ["id"]})